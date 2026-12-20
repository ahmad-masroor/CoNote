import { posix } from 'node:path';
import type { ZipImportReport } from '@conote/contracts';
import { AppError } from '../../middleware/errorHandler.js';
import { saveAttachment } from '../pages/attachments.service.js';
import { createPage, MAX_PAGE_TREE_DEPTH } from '../pages/pages.service.js';
import { WORKSPACE_PERMISSIONS } from '../permissions/permissions.constants.js';
import { assertWorkspaceAccess } from '../permissions/permissions.service.js';
import { persistImportedDrafts } from './imports.service.js';
import { parseMarkdownToBlocks, type ParsedBlockDraft } from './parsers/markdown.parser.js';
import { sanitizeImportedText } from './parsers/sanitize.js';
import { readZip, type ZipEntry } from './parsers/zip.js';

export const MAX_ZIP_PAGES = 100;
const IMAGE_LINE = /^\s*!\[([^\]]*)\]\((?!https?:)([^)]+)\)\s*$/;
const IMAGE_FILE = /\.(png|jpe?g|gif|webp)$/i;

/** Notion appends a 32 character ID to every exported file and folder name. */
const cleanName = (name: string) => name.replace(/ [0-9a-f]{32}$/i, '').trim();
const pageKey = (path: string) => path.replace(/\.(md|markdown)$/i, '').split('/').map(cleanName).join('/');

type Segment = { text: string } | { image: string; alt: string };

/** Splits out local image lines, leaving fenced code untouched. */
function segments(markdown: string): Segment[] {
  const out: Segment[] = [];
  let text: string[] = [];
  let fenced = false;
  for (const line of markdown.split(/\r?\n/)) {
    if (line.trimStart().startsWith('```')) fenced = !fenced;
    const image = !fenced && IMAGE_LINE.exec(line);
    if (!image) { text.push(line); continue; }
    out.push({ text: text.join('\n') }, { alt: image[1], image: image[2] });
    text = [];
  }
  out.push({ text: text.join('\n') });
  return out;
}

export async function importZipIntoWorkspace(
  workspaceId: string,
  userId: string,
  data: Buffer
): Promise<ZipImportReport> {
  const { workspace } = await assertWorkspaceAccess(workspaceId, userId, WORKSPACE_PERMISSIONS.EDIT_CONTENT);
  if (workspace.isArchived) throw new AppError('Cannot import into an archived workspace', 400, 'WORKSPACE_ARCHIVED');

  const archive = readZip(data);
  const report: ZipImportReport = { pages: [], attachments: 0, skipped: [...archive.skipped] };
  const documents = archive.entries.filter(entry => /\.(md|markdown)$/i.test(entry.path));
  const files = new Map(archive.entries.map(entry => [entry.path, entry]));
  const used = new Set<string>();
  if (!documents.length) throw new AppError('The archive has no Markdown pages', 400, 'INVALID_IMPORT_FORMAT');

  // Parents sort before children, and a folder without its own page gets one.
  const planned = new Map<string, ZipEntry | null>();
  for (const entry of documents) {
    const parts = pageKey(entry.path).split('/');
    for (let depth = 1; depth < parts.length; depth++) {
      const folder = parts.slice(0, depth).join('/');
      if (!planned.has(folder)) planned.set(folder, null);
    }
    const key = parts.join('/');
    if (planned.get(key)) report.skipped.push({ path: entry.path, reason: 'Another page has the same name' });
    else planned.set(key, entry);
  }

  const ids = new Map<string, { id: string; depth: number }>();
  const order = [...planned].sort(([a], [b]) => a.split('/').length - b.split('/').length || a.localeCompare(b));
  for (const [key, entry] of order) {
    const path = entry?.path ?? `${key}/`;
    if (report.pages.length >= MAX_ZIP_PAGES) {
      report.skipped.push({ path, reason: `Only ${MAX_ZIP_PAGES} pages are imported at once` });
      continue;
    }
    const parent = ids.get(posix.dirname(key));
    const tooDeep = parent && parent.depth >= MAX_PAGE_TREE_DEPTH;
    const title = sanitizeImportedText(posix.basename(key), 200) || 'Untitled';
    try {
      const page = await createPage(workspaceId, userId, { title, parentPageId: tooDeep ? null : parent?.id ?? null });
      ids.set(key, { id: page.id, depth: tooDeep || !parent ? 1 : parent.depth + 1 });
      report.pages.push({ id: page.id, title: page.title, path });
      if (entry) await fillPage(page.id, entry);
    } catch (error) {
      report.skipped.push({ path, reason: error instanceof AppError ? error.message : 'Could not be imported' });
    }
  }

  for (const entry of archive.entries) {
    if (documents.includes(entry) || used.has(entry.path)) continue;
    report.skipped.push({
      path: entry.path,
      reason: IMAGE_FILE.test(entry.path) ? 'Image is not referenced by an imported page' : 'Unsupported file type'
    });
  }
  return report;

  async function fillPage(pageId: string, entry: ZipEntry): Promise<void> {
    const drafts: ParsedBlockDraft[] = [];
    for (const segment of segments(entry.read().toString('utf8'))) {
      if ('text' in segment) {
        if (segment.text.trim()) drafts.push(...parseMarkdownToBlocks(segment.text));
        continue;
      }
      let target = segment.image;
      try { target = decodeURIComponent(target); } catch { /* Keep the raw path. */ }
      const file = files.get(posix.join(posix.dirname(entry.path), target));
      const alt = sanitizeImportedText(segment.alt, 500);
      try {
        if (!file || !IMAGE_FILE.test(file.path)) throw new AppError('Image not found in the archive', 400, 'FILE_NOT_FOUND');
        const attachment = await saveAttachment(pageId, userId, file.read());
        if (!attachment.mime.startsWith('image/')) throw new AppError('Not an image', 415, 'UNSUPPORTED_FILE');
        used.add(file.path);
        report.attachments++;
        drafts.push({ type: 'image', content: alt, properties: { assetId: attachment.id, alt } });
      } catch (error) {
        report.skipped.push({
          path: `${entry.path} → ${segment.image}`,
          reason: error instanceof AppError ? error.message : 'Image could not be read'
        });
      }
    }
    if (drafts.length) {
      await persistImportedDrafts({ pageId, userId, sourceType: 'markdown', fileName: posix.basename(entry.path), drafts });
    }
  }
}
