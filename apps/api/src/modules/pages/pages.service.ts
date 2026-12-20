import mongoose from 'mongoose';
import type {
  CreatePageRequest,
  Page,
  PageTreeNode,
  PaginationMeta,
  ReorderPageRequest,
  UpdatePageRequest,
  WorkspaceRole
} from '@conote/contracts';
import { withOptionalTransaction } from '../../db/transaction.js';
import { DatabaseModel, DatabaseRowModel } from '../databases/databases.model.js';
import { AppError } from '../../middleware/errorHandler.js';
import { WORKSPACE_PERMISSIONS } from '../permissions/permissions.constants.js';
import { assertWorkspaceAccess } from '../permissions/permissions.service.js';
import { getRealtimeBroadcaster } from '../realtime/realtime.broadcaster.js';
import { WorkspaceModel, type WorkspaceLean } from '../workspaces/workspaces.model.js';
import { PageModel, toPageDto, type PageLean } from './pages.model.js';
import type { ListPagesQuery } from './pages.schema.js';

export const MAX_PAGE_TREE_DEPTH = 8;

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

function comparePages(a: PageLean, b: PageLean): number {
  if (a.orderIndex !== b.orderIndex) {
    return a.orderIndex - b.orderIndex;
  }
  const aTime = new Date(a.createdAt).getTime();
  const bTime = new Date(b.createdAt).getTime();
  return aTime - bTime;
}

export function buildPageTree(pages: PageLean[]): PageTreeNode[] {
  const sorted = [...pages].sort(comparePages);
  const nodeMap = new Map<string, PageTreeNode>();

  for (const page of sorted) {
    nodeMap.set(String(page._id), {
      ...toPageDto(page),
      children: []
    });
  }

  const roots: PageTreeNode[] = [];
  for (const page of sorted) {
    const id = String(page._id);
    const node = nodeMap.get(id)!;
    const parentId = page.parentPageId ? String(page.parentPageId) : null;

    if (parentId && parentId !== id && nodeMap.has(parentId)) {
      nodeMap.get(parentId)!.children.push(node);
    } else {
      roots.push(node);
    }
  }

  return roots;
}

function getDepthFromRoot(pageMap: Map<string, PageLean>, targetPageId: string): number {
  let depth = 0;
  let currentId: string | null = targetPageId;
  const visited = new Set<string>();

  while (currentId) {
    if (visited.has(currentId)) {
      throw new AppError('Page hierarchy cycle detected', 400, 'PAGE_CYCLE_DETECTED');
    }
    visited.add(currentId);

    const current = pageMap.get(currentId);
    if (!current) break;
    depth += 1;
    currentId = current.parentPageId ? String(current.parentPageId) : null;
  }

  return depth;
}

function isAncestorInChain(
  pageMap: Map<string, PageLean>,
  potentialAncestorId: string,
  startPageId: string
): boolean {
  let currentId: string | null = startPageId;
  const visited = new Set<string>();

  while (currentId) {
    if (currentId === potentialAncestorId) return true;
    if (visited.has(currentId)) return false;
    visited.add(currentId);

    const current = pageMap.get(currentId);
    if (!current) return false;
    currentId = current.parentPageId ? String(current.parentPageId) : null;
  }

  return false;
}

function collectSubtreeIds(pages: PageLean[], rootPageId: string): string[] {
  const childrenByParent = new Map<string, string[]>();
  for (const page of pages) {
    if (!page.parentPageId) continue;
    const parentId = String(page.parentPageId);
    const list = childrenByParent.get(parentId) ?? [];
    list.push(String(page._id));
    childrenByParent.set(parentId, list);
  }

  const result: string[] = [];
  const queue: string[] = [rootPageId];
  const visited = new Set<string>();

  while (queue.length > 0) {
    const currentId = queue.shift()!;
    if (visited.has(currentId)) continue;
    visited.add(currentId);
    result.push(currentId);

    const children = childrenByParent.get(currentId);
    if (children) {
      for (const childId of children) {
        if (!visited.has(childId)) queue.push(childId);
      }
    }
  }

  return result;
}

function getSubtreeHeight(pages: PageLean[], rootPageId: string): number {
  const childrenByParent = new Map<string, string[]>();
  for (const page of pages) {
    if (!page.parentPageId) continue;
    const parentId = String(page.parentPageId);
    const list = childrenByParent.get(parentId) ?? [];
    list.push(String(page._id));
    childrenByParent.set(parentId, list);
  }

  const visited = new Set<string>([rootPageId]);
  let maxHeight = 1;
  const queue: Array<{ id: string; depth: number }> = [{ id: rootPageId, depth: 1 }];

  while (queue.length > 0) {
    const item = queue.shift()!;
    if (item.depth > maxHeight) maxHeight = item.depth;

    const children = childrenByParent.get(item.id);
    if (children) {
      for (const childId of children) {
        if (!visited.has(childId)) {
          visited.add(childId);
          queue.push({ id: childId, depth: item.depth + 1 });
        }
      }
    }
  }

  return maxHeight;
}

async function resolveNextOrderIndex(
  workspaceId: string,
  parentPageId: string | null
): Promise<number> {
  const lastSibling = await PageModel.findOne({
    workspaceId,
    parentPageId,
    isDeleted: false
  })
    .sort({ orderIndex: -1 })
    .lean<PageLean>()
    .exec();

  return lastSibling ? lastSibling.orderIndex + 1 : 0;
}

async function loadWorkspacePageMap(workspaceId: string): Promise<Map<string, PageLean>> {
  const pages = await PageModel.find({ workspaceId, isDeleted: false }).lean<PageLean[]>().exec();
  const map = new Map<string, PageLean>();
  for (const p of pages) {
    map.set(String(p._id), p);
  }
  return map;
}

export async function createPage(
  workspaceId: string,
  userId: string,
  input: CreatePageRequest
): Promise<Page> {
  const workspace = await WorkspaceModel.findById(workspaceId).lean<WorkspaceLean>().exec();
  if (!workspace) {
    throw new AppError('Workspace not found', 404, 'WORKSPACE_NOT_FOUND');
  }
  if (workspace.isArchived) {
    throw new AppError('Cannot create pages in an archived workspace', 400, 'WORKSPACE_ARCHIVED');
  }

  const parentPageId = input.parentPageId ?? null;
  if (parentPageId !== null) {
    const pageMap = await loadWorkspacePageMap(workspaceId);
    const parentPage = pageMap.get(parentPageId);

    if (!parentPage) {
      throw new AppError('Parent page not found in this workspace', 404, 'PARENT_PAGE_NOT_FOUND');
    }

    const parentDepth = getDepthFromRoot(pageMap, parentPageId);
    if (parentDepth + 1 > MAX_PAGE_TREE_DEPTH) {
      throw new AppError(
        `Maximum page nesting depth (${MAX_PAGE_TREE_DEPTH}) exceeded`,
        400,
        'MAX_PAGE_DEPTH_EXCEEDED'
      );
    }
  }

  const orderIndex =
    input.orderIndex !== undefined
      ? input.orderIndex
      : await resolveNextOrderIndex(workspaceId, parentPageId);

  const created = await PageModel.create({
    workspaceId,
    parentPageId,
    title: input.title?.trim() || 'Untitled',
    icon: input.icon ?? null,
    coverUrl: input.coverUrl ?? null,
    orderIndex,
    isDeleted: false,
    deletedAt: null,
    createdBy: userId
  });

  const page = toPageDto(created.toObject() as PageLean);
  getRealtimeBroadcaster().emitWorkspaceEvent(workspaceId, 'server:page_created', {
    workspaceId,
    page
  });
  return page;
}

export async function listWorkspacePages(
  workspaceId: string,
  query: ListPagesQuery
): Promise<{ items: Page[]; meta: PaginationMeta }> {
  const filter: Record<string, unknown> = { workspaceId };

  if (!query.includeDeleted) {
    filter.isDeleted = false;
  }

  if (query.parentPageId !== undefined) {
    filter.parentPageId = query.parentPageId === 'null' ? null : query.parentPageId;
  }

  const skip = (query.page - 1) * query.limit;
  const [total, pages] = await Promise.all([
    PageModel.countDocuments(filter).exec(),
    PageModel.find(filter)
      .sort({ orderIndex: 1, createdAt: 1 })
      .skip(skip)
      .limit(query.limit)
      .lean<PageLean[]>()
      .exec()
  ]);

  return {
    items: pages.map(toPageDto),
    meta: buildPaginationMeta(query.page, query.limit, total)
  };
}

/** Pages owned by database rows. They open from their database, so lists of pages leave them out. */
export async function getRowPageIds(workspaceId: string): Promise<mongoose.Types.ObjectId[]> {
  const databaseIds = (await DatabaseModel.find({ workspaceId }).distinct('_id').exec()) as mongoose.Types.ObjectId[];
  return databaseIds.length
    ? await DatabaseRowModel.find({ databaseId: { $in: databaseIds }, isDeleted: false, pageId: { $ne: null } })
        .distinct('pageId')
        .exec() as mongoose.Types.ObjectId[]
    : [];
}

export async function getWorkspacePageTree(workspaceId: string): Promise<PageTreeNode[]> {
  const rowPages = await getRowPageIds(workspaceId);
  const pages = await PageModel.find({ workspaceId, isDeleted: false, _id: { $nin: rowPages } })
    .sort({ orderIndex: 1, createdAt: 1 })
    .lean<PageLean[]>()
    .exec();

  return buildPageTree(pages);
}

export async function getPageByIdForUser(
  pageId: string,
  userId: string,
  includeDeleted = false
): Promise<{ page: Page; role: WorkspaceRole }> {
  if (!mongoose.Types.ObjectId.isValid(pageId)) {
    throw new AppError('Invalid page ID format', 400, 'VALIDATION_ERROR');
  }

  const page = await PageModel.findById(pageId).lean<PageLean>().exec();
  if (!page) {
    throw new AppError('Page not found', 404, 'PAGE_NOT_FOUND');
  }

  const { membership } = await assertWorkspaceAccess(
    String(page.workspaceId),
    userId,
    WORKSPACE_PERMISSIONS.VIEW_WORKSPACE
  );

  if (page.isDeleted && !includeDeleted) {
    throw new AppError('Page not found', 404, 'PAGE_NOT_FOUND');
  }

  return {
    page: toPageDto(page),
    role: membership.role
  };
}

export async function updatePageForUser(
  pageId: string,
  userId: string,
  input: UpdatePageRequest
): Promise<Page> {
  if (!mongoose.Types.ObjectId.isValid(pageId)) {
    throw new AppError('Invalid page ID format', 400, 'VALIDATION_ERROR');
  }

  const existing = await PageModel.findById(pageId).lean<PageLean>().exec();
  if (!existing) {
    throw new AppError('Page not found', 404, 'PAGE_NOT_FOUND');
  }

  const workspaceId = String(existing.workspaceId);
  const { workspace } = await assertWorkspaceAccess(
    workspaceId,
    userId,
    WORKSPACE_PERMISSIONS.EDIT_CONTENT
  );

  if (workspace.isArchived) {
    throw new AppError('Cannot edit pages in an archived workspace', 400, 'WORKSPACE_ARCHIVED');
  }

  if (existing.isDeleted) {
    throw new AppError('Cannot update a deleted page; restore it first', 400, 'PAGE_DELETED');
  }

  const updateFields: Partial<{
    title: string;
    icon: string | null;
    coverUrl: string | null;
  }> = {};

  if (input.title !== undefined) updateFields.title = input.title.trim();
  if (input.icon !== undefined) updateFields.icon = input.icon;
  if (input.coverUrl !== undefined) updateFields.coverUrl = input.coverUrl;

  const save = async (session: mongoose.ClientSession | null) => {
    const updated = await PageModel.findByIdAndUpdate(
      pageId,
      { $set: updateFields },
      { returnDocument: 'after', runValidators: true, session }
    ).lean<PageLean>().exec();

    if (!updated) throw new AppError('Page not found', 404, 'PAGE_NOT_FOUND');
    const page = toPageDto(updated);
    if (input.title === undefined || page.title === existing.title) return { page, linked: [] };

    const rows = await DatabaseRowModel.distinct('databaseId', { pageId, isDeleted: false }).session(session);
    const linked = rows.length
      ? await DatabaseModel.distinct('_id', { _id: { $in: rows }, workspaceId }).session(session)
      : [];
    if (linked.length) await DatabaseRowModel.updateMany(
      { pageId, databaseId: { $in: linked }, isDeleted: false },
      { $set: { 'properties.title': page.title, updatedBy: userId }, $inc: { version: 1 } }
    ).session(session);
    return { page, linked };
  };
  const { page, linked } = input.title === undefined ? await save(null) : await withOptionalTransaction(save);
  for (const databaseId of linked) {
    getRealtimeBroadcaster().emitWorkspaceEvent(workspaceId, 'server:database_updated', {
      workspaceId, databaseId: String(databaseId)
    });
  }
  getRealtimeBroadcaster().emitWorkspaceEvent(workspaceId, 'server:page_updated', {
    workspaceId,
    page
  });
  return page;
}

export async function reorderPageForUser(
  pageId: string,
  userId: string,
  input: ReorderPageRequest
): Promise<Page> {
  if (!mongoose.Types.ObjectId.isValid(pageId)) {
    throw new AppError('Invalid page ID format', 400, 'VALIDATION_ERROR');
  }

  const existing = await PageModel.findById(pageId).lean<PageLean>().exec();
  if (!existing) throw new AppError('Page not found', 404, 'PAGE_NOT_FOUND');

  const workspaceId = String(existing.workspaceId);
  const { workspace } = await assertWorkspaceAccess(
    workspaceId,
    userId,
    WORKSPACE_PERMISSIONS.EDIT_CONTENT
  );
  if (workspace.isArchived) {
    throw new AppError('Cannot reorder pages in an archived workspace', 400, 'WORKSPACE_ARCHIVED');
  }
  if (existing.isDeleted) {
    throw new AppError('Cannot reorder a deleted page; restore it first', 400, 'PAGE_DELETED');
  }

  const result = await withOptionalTransaction(async (session) => {
    if (!session || !session.inTransaction()) {
      throw new AppError(
        'Page reordering requires MongoDB transaction support',
        503,
        'TRANSACTIONS_REQUIRED'
      );
    }

    const revision = await WorkspaceModel.updateOne(
      { _id: workspaceId, isArchived: false },
      { $inc: { pageTreeRevision: 1 } },
      { session }
    ).exec();
    if (revision.matchedCount !== 1) {
      throw new AppError('Workspace not found', 404, 'WORKSPACE_NOT_FOUND');
    }

    const pages = await PageModel.find({ workspaceId, isDeleted: false })
      .session(session)
      .lean<PageLean[]>()
      .exec();
    const pageMap = new Map(pages.map((page) => [String(page._id), page]));
    const moving = pageMap.get(pageId);
    if (!moving) throw new AppError('Page not found', 404, 'PAGE_NOT_FOUND');

    if (input.parentPageId !== null) {
      if (!pageMap.has(input.parentPageId)) {
        throw new AppError('Parent page not found in this workspace', 404, 'PARENT_PAGE_NOT_FOUND');
      }
      if (isAncestorInChain(pageMap, pageId, input.parentPageId)) {
        throw new AppError(
          'Cannot move a page inside one of its own descendants',
          400,
          'PAGE_CYCLE_DETECTED'
        );
      }
      const targetParentDepth = getDepthFromRoot(pageMap, input.parentPageId);
      const subtreeHeight = getSubtreeHeight(pages, pageId);
      if (targetParentDepth + subtreeHeight > MAX_PAGE_TREE_DEPTH) {
        throw new AppError(
          `Maximum page nesting depth (${MAX_PAGE_TREE_DEPTH}) exceeded`,
          400,
          'MAX_PAGE_DEPTH_EXCEEDED'
        );
      }
    }

    const oldParentId = moving.parentPageId ? String(moving.parentPageId) : null;
    const oldSiblings = pages
      .filter((page) =>
        page.parentPageId ? String(page.parentPageId) === oldParentId : oldParentId === null
      )
      .sort(comparePages);
    const oldIndex = oldSiblings.findIndex((page) => String(page._id) === pageId);
    if (oldIndex < 0) throw new AppError('Page not found', 404, 'PAGE_NOT_FOUND');
    oldSiblings.splice(oldIndex, 1);

    const destinationParentId = input.parentPageId;
    const destinationSiblings = oldParentId === destinationParentId
      ? oldSiblings
      : pages
          .filter((page) => page.parentPageId
            ? String(page.parentPageId) === destinationParentId
            : destinationParentId === null)
          .sort(comparePages);

    if (input.orderIndex > destinationSiblings.length) {
      throw new AppError('orderIndex must be within the destination sibling range', 400, 'INVALID_ORDER_INDEX');
    }
    destinationSiblings.splice(input.orderIndex, 0, moving);

    const finalGroups = oldParentId === destinationParentId
      ? [[destinationParentId, destinationSiblings] as const]
      : [[oldParentId, oldSiblings] as const, [destinationParentId, destinationSiblings] as const];

    for (const [parentId, siblings] of finalGroups) {
      for (const [index, sibling] of siblings.entries()) {
        if (
          String(sibling._id) === pageId &&
          String(sibling.parentPageId ?? '') === String(parentId ?? '') &&
          sibling.orderIndex === index
        ) {
          continue;
        }
        await PageModel.updateOne(
          { _id: sibling._id, workspaceId, isDeleted: false },
          { $set: { parentPageId: parentId, orderIndex: index } },
          { session }
        ).exec();
      }
    }

    const updated = await PageModel.findById(pageId).session(session).lean<PageLean>().exec();
    if (!updated) throw new AppError('Page not found', 404, 'PAGE_NOT_FOUND');
    return toPageDto(updated);
  });

  getRealtimeBroadcaster().emitWorkspaceEvent(workspaceId, 'server:page_updated', {
    workspaceId,
    page: result
  });
  return result;
}

export async function softDeletePageForUser(
  pageId: string,
  userId: string
): Promise<{ page: Page; deletedCount: number }> {
  if (!mongoose.Types.ObjectId.isValid(pageId)) {
    throw new AppError('Invalid page ID format', 400, 'VALIDATION_ERROR');
  }

  const existing = await PageModel.findById(pageId).lean<PageLean>().exec();
  if (!existing) {
    throw new AppError('Page not found', 404, 'PAGE_NOT_FOUND');
  }

  const workspaceId = String(existing.workspaceId);
  const { workspace } = await assertWorkspaceAccess(
    workspaceId,
    userId,
    WORKSPACE_PERMISSIONS.EDIT_CONTENT
  );

  if (workspace.isArchived) {
    throw new AppError('Cannot delete pages in an archived workspace', 400, 'WORKSPACE_ARCHIVED');
  }

  if (existing.isDeleted) {
    return {
      page: toPageDto(existing),
      deletedCount: 0
    };
  }

  const activePages = await PageModel.find({ workspaceId, isDeleted: false })
    .lean<PageLean[]>()
    .exec();
  const idsToDelete = collectSubtreeIds(activePages, pageId);
  const now = new Date();

  await PageModel.updateMany(
    { _id: { $in: idsToDelete }, workspaceId },
    { $set: { isDeleted: true, deletedAt: now } }
  ).exec();

  const deletedPage = await PageModel.findById(pageId).lean<PageLean>().exec();
  if (!deletedPage) {
    throw new AppError('Page not found', 404, 'PAGE_NOT_FOUND');
  }

  const page = toPageDto(deletedPage);
  const broadcaster = getRealtimeBroadcaster();
  broadcaster.emitWorkspaceEvent(workspaceId, 'server:page_deleted', {
    workspaceId,
    pageId,
    deletedIds: idsToDelete,
    deletedCount: idsToDelete.length
  });
  for (const deletedId of idsToDelete) {
    await broadcaster.evictPage(deletedId, workspaceId, 'PAGE_DELETED');
  }

  return {
    page,
    deletedCount: idsToDelete.length
  };
}

export async function restorePageForUser(
  pageId: string,
  userId: string
): Promise<{ page: Page; restoredCount: number }> {
  if (!mongoose.Types.ObjectId.isValid(pageId)) {
    throw new AppError('Invalid page ID format', 400, 'VALIDATION_ERROR');
  }

  const existing = await PageModel.findById(pageId).lean<PageLean>().exec();
  if (!existing) {
    throw new AppError('Page not found', 404, 'PAGE_NOT_FOUND');
  }

  const workspaceId = String(existing.workspaceId);
  const { workspace } = await assertWorkspaceAccess(
    workspaceId,
    userId,
    WORKSPACE_PERMISSIONS.EDIT_CONTENT
  );

  if (workspace.isArchived) {
    throw new AppError('Cannot restore pages in an archived workspace', 400, 'WORKSPACE_ARCHIVED');
  }

  if (!existing.isDeleted) {
    throw new AppError('Page is not in trash', 400, 'PAGE_NOT_DELETED');
  }

  const deletedBatchTime = existing.deletedAt ? new Date(existing.deletedAt).getTime() : null;
  const deletedPages = await PageModel.find({ workspaceId, isDeleted: true })
    .lean<PageLean[]>()
    .exec();

  const matchingBatchPages =
    deletedBatchTime !== null
      ? deletedPages.filter(
          (p) => p.deletedAt && new Date(p.deletedAt).getTime() === deletedBatchTime
        )
      : [existing];

  const idsToRestore = collectSubtreeIds(matchingBatchPages, pageId);
  const restoredIdSet = new Set(idsToRestore);
  const subtreePages = matchingBatchPages.filter((p) => restoredIdSet.has(String(p._id)));
  const subtreeHeight = getSubtreeHeight(subtreePages, pageId);

  if (subtreeHeight > MAX_PAGE_TREE_DEPTH) {
    throw new AppError(
      `Maximum page nesting depth (${MAX_PAGE_TREE_DEPTH}) exceeded`,
      400,
      'MAX_PAGE_DEPTH_EXCEEDED'
    );
  }

  // If the original parent is missing/deleted, or restoring the full subtree under it would
  // exceed MAX_PAGE_TREE_DEPTH, detach the restored subtree root to top-level so trashed
  // pages remain recoverable without violating the depth cap.
  let nextParentId: string | null = existing.parentPageId ? String(existing.parentPageId) : null;
  if (nextParentId !== null) {
    const activeMap = await loadWorkspacePageMap(workspaceId);
    const parent = activeMap.get(nextParentId);
    if (!parent || getDepthFromRoot(activeMap, nextParentId) + subtreeHeight > MAX_PAGE_TREE_DEPTH) {
      nextParentId = null;
    }
  }

  await PageModel.findByIdAndUpdate(pageId, {
    $set: {
      isDeleted: false,
      deletedAt: null,
      parentPageId: nextParentId
    }
  }).exec();

  const descendantIds = idsToRestore.filter((id) => id !== pageId);
  if (descendantIds.length > 0) {
    await PageModel.updateMany(
      { _id: { $in: descendantIds }, workspaceId },
      { $set: { isDeleted: false, deletedAt: null } }
    ).exec();
  }

  const restored = await PageModel.findById(pageId).lean<PageLean>().exec();
  if (!restored) {
    throw new AppError('Page not found', 404, 'PAGE_NOT_FOUND');
  }

  const page = toPageDto(restored);
  getRealtimeBroadcaster().emitWorkspaceEvent(workspaceId, 'server:page_restored', {
    workspaceId,
    page,
    restoredCount: idsToRestore.length
  });

  return {
    page,
    restoredCount: idsToRestore.length
  };
}
