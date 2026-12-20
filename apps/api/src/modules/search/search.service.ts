import type { PaginationMeta, SearchResultItem, WorkspaceSearchRequest } from '@conote/contracts';
import { BlockModel, type BlockLean } from '../blocks/blocks.model.js';
import { PageModel, type PageLean } from '../pages/pages.model.js';
import { WORKSPACE_PERMISSIONS } from '../permissions/permissions.constants.js';
import { assertWorkspaceAccess } from '../permissions/permissions.service.js';

function escapeRegExp(input: string): string {
  return input.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function buildSnippet(text: string, query: string, maxLength = 160): string {
  const trimmed = text.trim();
  if (trimmed.length <= maxLength) return trimmed;

  const idx = trimmed.toLowerCase().indexOf(query.toLowerCase());
  if (idx === -1) {
    return `${trimmed.slice(0, maxLength - 3)}...`;
  }

  const start = Math.max(0, idx - 40);
  const end = Math.min(trimmed.length, start + maxLength);
  const prefix = start > 0 ? '...' : '';
  const suffix = end < trimmed.length ? '...' : '';
  return `${prefix}${trimmed.slice(start, end)}${suffix}`;
}

function buildPaginationMeta(page: number, limit: number, total: number): PaginationMeta {
  const totalPages = total === 0 ? 0 : Math.ceil(total / limit);
  return {
    page,
    limit,
    total,
    totalPages,
    hasMore: page < totalPages
  };
}

export async function searchWorkspace(
  workspaceId: string,
  userId: string,
  query: WorkspaceSearchRequest
): Promise<{ query: string; items: SearchResultItem[]; meta: PaginationMeta }> {
  await assertWorkspaceAccess(workspaceId, userId, WORKSPACE_PERMISSIONS.VIEW_WORKSPACE);

  const activePages = await PageModel.find({ workspaceId, isDeleted: false })
    .lean<PageLean[]>()
    .exec();

  const pageMap = new Map<string, PageLean>();
  for (const page of activePages) {
    pageMap.set(String(page._id), page);
  }

  const regex = new RegExp(escapeRegExp(query.q), 'i');
  const results: SearchResultItem[] = [];

  if (query.type === 'all' || query.type === 'pages') {
    for (const page of activePages) {
      if (regex.test(page.title)) {
        results.push({
          kind: 'page',
          workspaceId,
          pageId: String(page._id),
          pageTitle: page.title,
          snippet: buildSnippet(page.title, query.q),
          updatedAt: page.updatedAt instanceof Date ? page.updatedAt.toISOString() : page.updatedAt
        });
      }
    }
  }

  if ((query.type === 'all' || query.type === 'blocks') && activePages.length > 0) {
    const activePageIds = activePages.map((p) => p._id);
    const matchingBlocks = await BlockModel.find({
      workspaceId,
      isDeleted: false,
      pageId: { $in: activePageIds },
      $or: [
        ...['content', 'properties.children','properties.alt','properties.fileName','properties.url'].map(key => ({ [key]: regex })),
        { 'properties.grid': { $elemMatch: { $elemMatch: { $regex: regex } } } },
        { 'properties.columns': { $elemMatch: { $elemMatch: { $regex: regex } } } }
      ]
    })
      .sort({ updatedAt: -1 })
      .limit(200)
      .lean<BlockLean[]>()
      .exec();

    for (const block of matchingBlocks) {
      const parentPage = pageMap.get(String(block.pageId));
      results.push({
        kind: 'block',
        workspaceId,
        pageId: String(block.pageId),
        pageTitle: parentPage?.title ?? 'Untitled',
        blockId: String(block._id),
        blockType: block.type,
        snippet: buildSnippet([block.content, block.properties?.alt, block.properties?.fileName,
          block.properties?.url, block.properties?.children, block.properties?.grid, block.properties?.columns]
          .flat(2).filter(Boolean).join(' '), query.q),
        updatedAt:
          block.updatedAt instanceof Date ? block.updatedAt.toISOString() : block.updatedAt
      });
    }
  }

  results.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

  const total = results.length;
  const skip = (query.page - 1) * query.limit;
  const paged = results.slice(skip, skip + query.limit);

  return {
    query: query.q,
    items: paged,
    meta: buildPaginationMeta(query.page, query.limit, total)
  };
}
