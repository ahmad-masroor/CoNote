import type { BoardCard, BoardLayout, BoardResponse } from '@conote/contracts';
import { MAX_BOARD_CARDS } from '@conote/contracts';
import { Types } from 'mongoose';
import { BlockModel } from '../blocks/blocks.model.js';
import { PageModel, type PageLean } from '../pages/pages.model.js';
import { getRowPageIds } from '../pages/pages.service.js';
import { assertWorkspaceAccess } from '../permissions/permissions.service.js';
import { UserModel, type UserLean } from '../users/users.model.js';
import { BoardLayoutModel } from './board.model.js';

const SNIPPET_BLOCKS = 3;
const SNIPPET_CHARS = 150;
const TEXT_TYPES = ['paragraph', 'bullet_list', 'numbered_list', 'checklist', 'quote', 'callout', 'toggle'];

type BlockSummary = { _id: Types.ObjectId; count: number; editedAt: Date; editedBy: Types.ObjectId; texts: string[] };

function snippetOf(texts: string[]): string {
  const joined = texts.map(text => text.replace(/\s+/g, ' ').trim()).filter(Boolean).join(' · ');
  return joined.length > SNIPPET_CHARS ? `${joined.slice(0, SNIPPET_CHARS - 1).trimEnd()}…` : joined;
}

/**
 * One card per live page, newest first. Pages owned by database rows are left
 * out; they open from their database. Edit time, editor, size and a text
 * preview come from a single grouped pass over the pages' blocks.
 */
export async function getBoard(workspaceId: string, userId: string): Promise<BoardResponse> {
  await assertWorkspaceAccess(workspaceId, userId);
  const rowPages = await getRowPageIds(workspaceId);
  const filter = { workspaceId, isDeleted: false, _id: { $nin: rowPages } };
  const pages = await PageModel.find(filter)
    .sort({ updatedAt: -1 })
    .limit(MAX_BOARD_CARDS + 1)
    .select('title icon parentPageId createdBy createdAt updatedAt')
    .lean<PageLean[]>();
  const truncated = pages.length > MAX_BOARD_CARDS;
  const shown = pages.slice(0, MAX_BOARD_CARDS);
  const ids = shown.map(page => page._id);

  const summaries = ids.length ? await BlockModel.aggregate<BlockSummary>([
    { $match: { workspaceId: new Types.ObjectId(workspaceId), pageId: { $in: ids }, isDeleted: false } },
    { $group: {
      _id: '$pageId',
      count: { $sum: 1 },
      editedAt: { $max: '$updatedAt' },
      editedBy: { $top: { sortBy: { updatedAt: -1 }, output: '$updatedBy' } },
      texts: { $topN: { n: SNIPPET_BLOCKS, sortBy: { orderKey: 1 }, output: { $cond: [{ $in: ['$type', TEXT_TYPES] }, '$content', ''] } } }
    } }
  ]) : [];
  const byPage = new Map(summaries.map(summary => [String(summary._id), summary]));

  const titles = new Map(pages.map(page => [String(page._id), page.title]));
  const people = [...shown.map(page => String(page.createdBy)), ...summaries.map(summary => String(summary.editedBy))];
  const users = await UserModel.find({ _id: { $in: [...new Set(people)] } }).select('fullName').lean<UserLean[]>();
  const names = new Map(users.map(user => [String(user._id), user.fullName]));
  const person = (id?: unknown) => (id && names.has(String(id)) ? { id: String(id), name: names.get(String(id))! } : null);

  const cards: BoardCard[] = shown.map(page => {
    const summary = byPage.get(String(page._id));
    const editedAt = summary?.editedAt && summary.editedAt > page.updatedAt ? summary.editedAt : page.updatedAt;
    return {
      id: String(page._id),
      title: page.title || 'Untitled',
      icon: page.icon ?? null,
      snippet: snippetOf(summary?.texts ?? []),
      parentTitle: page.parentPageId ? (titles.get(String(page.parentPageId)) ?? null) : null,
      blockCount: summary?.count ?? 0,
      createdAt: new Date(page.createdAt).toISOString(),
      updatedAt: new Date(editedAt).toISOString(),
      creator: person(page.createdBy),
      lastEditor: person(summary?.editedBy)
    };
  });
  cards.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  return { cards, truncated };
}

export async function getBoardLayout(workspaceId: string, userId: string): Promise<BoardLayout> {
  await assertWorkspaceAccess(workspaceId, userId);
  const saved = await BoardLayoutModel.findOne({ userId, workspaceId }).lean();
  return { sections: saved?.sections ?? [] };
}

export async function saveBoardLayout(workspaceId: string, userId: string, layout: BoardLayout): Promise<BoardLayout> {
  await assertWorkspaceAccess(workspaceId, userId);
  const saved = await BoardLayoutModel.findOneAndUpdate(
    { userId, workspaceId },
    { $set: { sections: layout.sections } },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  ).lean();
  return { sections: saved?.sections ?? [] };
}
