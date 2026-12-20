import type { ActivityItem, ActivityType, PageLastEdit } from '@conote/contracts';
import { BlockModel } from '../blocks/blocks.model.js';
import { CommentModel } from '../comments/comments.model.js';
import { ImportRecordModel } from '../imports/imports.model.js';
import { PageModel, type PageLean } from '../pages/pages.model.js';
import { getRowPageIds } from '../pages/pages.service.js';
import { WORKSPACE_PERMISSIONS } from '../permissions/permissions.constants.js';
import { assertPageAccess, assertWorkspaceAccess } from '../permissions/permissions.service.js';
import { UserModel, type UserLean } from '../users/users.model.js';

type Event = { id: string; type: ActivityType; actorId: string; pageId: string; at: Date };
const RECENT_BLOCKS = 500;

async function userNames(ids: string[]): Promise<Map<string, string>> {
  const users = await UserModel.find({ _id: { $in: [...new Set(ids)] } }).select('fullName').lean<UserLean[]>();
  return new Map(users.map(user => [String(user._id), user.fullName]));
}

/**
 * Activity is derived from existing records, so it needs no write path of its
 * own. Every workspace member can view every live page, and deleted pages are
 * left out.
 */
export async function listWorkspaceActivity(workspaceId: string, userId: string, limit: number): Promise<ActivityItem[]> {
  await assertWorkspaceAccess(workspaceId, userId);
  const pages = await PageModel.find({ workspaceId, isDeleted: false }).select('title createdBy createdAt').lean<PageLean[]>();
  const titles = new Map(pages.map(page => [String(page._id), page.title]));
  const pageIds = pages.map(page => page._id);
  const latest = { workspaceId, pageId: { $in: pageIds } };
  const [blocks, comments, imports] = await Promise.all([
    BlockModel.find(latest).sort({ updatedAt: -1 }).limit(RECENT_BLOCKS).select('pageId updatedBy updatedAt').lean<any[]>(),
    CommentModel.find(latest).sort({ createdAt: -1 }).limit(limit).select('pageId authorId createdAt').lean<any[]>(),
    ImportRecordModel.find(latest).sort({ createdAt: -1 }).limit(limit).select('pageId importedBy createdAt').lean<any[]>()
  ]);

  // Creating a database row makes a page; listing each of those would bury everything else.
  const rowPages = new Set((await getRowPageIds(workspaceId)).map(String));
  const events: Event[] = pages.filter(page => !rowPages.has(String(page._id))).map(page => ({
    id: `created:${page._id}`, type: 'page_created', actorId: String(page.createdBy),
    pageId: String(page._id), at: new Date(page.createdAt)
  }));
  const edited = new Set<string>();
  for (const block of blocks) {
    // One entry per page and person, at their latest edit.
    const key = `edited:${block.pageId}:${block.updatedBy}`;
    if (edited.has(key)) continue;
    edited.add(key);
    events.push({ id: key, type: 'page_edited', actorId: String(block.updatedBy), pageId: String(block.pageId), at: block.updatedAt });
  }
  for (const comment of comments) {
    events.push({ id: `comment:${comment._id}`, type: 'comment', actorId: String(comment.authorId), pageId: String(comment.pageId), at: comment.createdAt });
  }
  for (const record of imports) {
    events.push({ id: `import:${record._id}`, type: 'import', actorId: String(record.importedBy), pageId: String(record.pageId), at: record.createdAt });
  }

  const newest = events.sort((a, b) => b.at.getTime() - a.at.getTime()).slice(0, limit);
  const names = await userNames(newest.map(event => event.actorId));
  return newest.map(event => ({
    ...event,
    actorName: names.get(event.actorId) ?? 'Former member',
    pageTitle: titles.get(event.pageId) ?? 'Untitled',
    at: event.at.toISOString()
  }));
}

export async function getPageLastEdit(pageId: string, userId: string): Promise<PageLastEdit> {
  const { page } = await assertPageAccess(pageId, userId, WORKSPACE_PERMISSIONS.VIEW_WORKSPACE);
  const block = await BlockModel.findOne({ pageId: page._id, workspaceId: page.workspaceId })
    .sort({ updatedAt: -1 })
    .select('updatedBy updatedAt')
    .lean<any>();
  const editor = String(block?.updatedBy ?? page.createdBy);
  const names = await userNames([editor]);
  return {
    userId: editor,
    fullName: names.get(editor) ?? 'Former member',
    at: new Date(block?.updatedAt ?? page.createdAt).toISOString()
  };
}
