import { randomUUID } from 'node:crypto';
import type {
  DuplicatePageRequest,
  DuplicatePageResponse,
  DuplicateSharedPageRequest,
  Page
} from '@conote/contracts';
import { MAX_DUPLICATE_BLOCKS, MAX_DUPLICATE_PAGES } from '@conote/contracts';
import { AppError } from '../../middleware/errorHandler.js';
import { BlockModel, type BlockLean } from '../blocks/blocks.model.js';
import { WORKSPACE_PERMISSIONS } from '../permissions/permissions.constants.js';
import { assertPageAccess, assertWorkspaceAccess } from '../permissions/permissions.service.js';
import { getRealtimeBroadcaster } from '../realtime/realtime.broadcaster.js';
import { ShareLinkModel, type ShareLinkLean } from '../sharing/sharing.model.js';
import { PageModel, toPageDto, type PageLean } from './pages.model.js';
import { MAX_PAGE_TREE_DEPTH } from './pages.service.js';

function copyTitle(title: string): string {
  return `${title} (copy)`.slice(0, 200);
}

function buildChildrenMap(pages: PageLean[]): Map<string, PageLean[]> {
  const map = new Map<string, PageLean[]>();
  for (const page of pages) {
    const parentId = page.parentPageId ? String(page.parentPageId) : null;
    if (!parentId) continue;
    const list = map.get(parentId) ?? [];
    list.push(page);
    map.set(parentId, list);
  }
  for (const list of map.values()) {
    list.sort((a, b) => a.orderIndex - b.orderIndex || a.createdAt.toString().localeCompare(b.createdAt.toString()));
  }
  return map;
}

function collectSubtree(
  pageMap: Map<string, PageLean>,
  childrenMap: Map<string, PageLean[]>,
  rootId: string,
  includeChildren: boolean
): PageLean[] {
  const root = pageMap.get(rootId);
  if (!root) return [];
  const ordered: PageLean[] = [];
  const queue: PageLean[] = [root];
  while (queue.length > 0) {
    const current = queue.shift()!;
    ordered.push(current);
    if (!includeChildren) continue;
    const children = childrenMap.get(String(current._id)) ?? [];
    queue.push(...children);
  }
  return ordered;
}

function getDepthInMap(pageMap: Map<string, PageLean>, pageId: string): number {
  let depth = 0;
  let currentId: string | null = pageId;
  const seen = new Set<string>();
  while (currentId) {
    if (seen.has(currentId)) break;
    seen.add(currentId);
    const page = pageMap.get(currentId);
    if (!page) break;
    depth += 1;
    currentId = page.parentPageId ? String(page.parentPageId) : null;
  }
  return depth;
}

function getSubtreeHeight(childrenMap: Map<string, PageLean[]>, rootId: string): number {
  let maxHeight = 1;
  const queue: Array<{ id: string; depth: number }> = [{ id: rootId, depth: 1 }];
  const seen = new Set<string>([rootId]);
  while (queue.length > 0) {
    const current = queue.shift()!;
    maxHeight = Math.max(maxHeight, current.depth);
    for (const child of childrenMap.get(current.id) ?? []) {
      const childId = String(child._id);
      if (seen.has(childId)) continue;
      seen.add(childId);
      queue.push({ id: childId, depth: current.depth + 1 });
    }
  }
  return maxHeight;
}

async function loadActiveBlockMap(pageIds: string[]): Promise<Map<string, BlockLean[]>> {
  if (pageIds.length === 0) return new Map();
  const blocks = await BlockModel.find({
    pageId: { $in: pageIds },
    isDeleted: false
  })
    .sort({ orderKey: 1, _id: 1 })
    .lean<BlockLean[]>()
    .exec();
  const map = new Map<string, BlockLean[]>();
  for (const block of blocks) {
    const pageId = String(block.pageId);
    const list = map.get(pageId) ?? [];
    list.push(block);
    map.set(pageId, list);
  }
  return map;
}

async function insertCopiedBlocks(
  sourceBlocks: BlockLean[],
  targetPageId: string,
  workspaceId: string,
  userId: string
): Promise<number> {
  if (sourceBlocks.length === 0) return 0;
  await BlockModel.insertMany(
    sourceBlocks.map((block) => ({
      _id: randomUUID(),
      pageId: targetPageId,
      workspaceId,
      type: block.type,
      content: block.content,
      properties: block.properties ?? {},
      orderKey: block.orderKey,
      version: 1,
      isDeleted: false,
      deletedAt: null,
      createdBy: userId,
      updatedBy: userId
    }))
  );
  return sourceBlocks.length;
}

export async function duplicatePageForUser(
  pageId: string,
  userId: string,
  input: DuplicatePageRequest
): Promise<DuplicatePageResponse> {
  const { page: source, workspace } = await assertPageAccess(
    pageId,
    userId,
    WORKSPACE_PERMISSIONS.EDIT_CONTENT,
    { requireActiveWorkspace: true, deletedPageBehavior: 'bad_request' }
  );
  const workspaceId = String(workspace._id);

  const activePages = await PageModel.find({ workspaceId, isDeleted: false })
    .lean<PageLean[]>()
    .exec();
  const pageMap = new Map(activePages.map((page) => [String(page._id), page]));
  const childrenMap = buildChildrenMap(activePages);
  const sourceRootId = String(source._id);
  const sourceSubtree = collectSubtree(pageMap, childrenMap, sourceRootId, input.includeChildren);
  if (sourceSubtree.length === 0) {
    throw new AppError('Page not found', 404, 'PAGE_NOT_FOUND');
  }
  if (sourceSubtree.length > MAX_DUPLICATE_PAGES) {
    throw new AppError(
      `Cannot duplicate more than ${MAX_DUPLICATE_PAGES} pages at once`,
      400,
      'DUPLICATE_LIMIT_EXCEEDED'
    );
  }

  const destinationParentId =
    input.parentPageId !== undefined
      ? input.parentPageId
      : source.parentPageId
        ? String(source.parentPageId)
        : null;

  if (destinationParentId !== null) {
    const destinationParent = pageMap.get(destinationParentId);
    if (!destinationParent) {
      throw new AppError('Parent page not found in this workspace', 404, 'PARENT_PAGE_NOT_FOUND');
    }
    const subtreeHeight = input.includeChildren
      ? getSubtreeHeight(childrenMap, sourceRootId)
      : 1;
    if (
      getDepthInMap(pageMap, destinationParentId) + subtreeHeight >
      MAX_PAGE_TREE_DEPTH
    ) {
      throw new AppError(
        `Maximum page nesting depth (${MAX_PAGE_TREE_DEPTH}) exceeded`,
        400,
        'MAX_PAGE_DEPTH_EXCEEDED'
      );
    }
  } else if (input.includeChildren && getSubtreeHeight(childrenMap, sourceRootId) > MAX_PAGE_TREE_DEPTH) {
    throw new AppError(
      `Maximum page nesting depth (${MAX_PAGE_TREE_DEPTH}) exceeded`,
      400,
      'MAX_PAGE_DEPTH_EXCEEDED'
    );
  }

  const sourcePageIds = sourceSubtree.map((page) => String(page._id));
  const blockMap = await loadActiveBlockMap(sourcePageIds);
  const totalBlocks = sourcePageIds.reduce((sum, id) => sum + (blockMap.get(id)?.length ?? 0), 0);
  if (totalBlocks > MAX_DUPLICATE_BLOCKS) {
    throw new AppError(
      `Cannot duplicate more than ${MAX_DUPLICATE_BLOCKS} blocks at once`,
      400,
      'DUPLICATE_LIMIT_EXCEEDED'
    );
  }

  const siblings = activePages.filter((page) => {
    const parentId = page.parentPageId ? String(page.parentPageId) : null;
    return parentId === destinationParentId;
  });
  const nextOrderIndex =
    siblings.reduce((max, page) => Math.max(max, page.orderIndex), -1) + 1;

  const idMap = new Map<string, string>();
  let rootPage: Page | null = null;
  let pagesCreated = 0;

  for (const sourcePage of sourceSubtree) {
    const oldId = String(sourcePage._id);
    const parentId =
      oldId === sourceRootId ? destinationParentId : idMap.get(String(sourcePage.parentPageId)) ?? null;
    const created = await PageModel.create({
      workspaceId,
      parentPageId: parentId,
      title: oldId === sourceRootId && input.title ? input.title.trim() : oldId === sourceRootId ? copyTitle(sourcePage.title) : sourcePage.title,
      icon: sourcePage.icon,
      coverUrl: sourcePage.coverUrl,
      orderIndex: oldId === sourceRootId ? nextOrderIndex : sourcePage.orderIndex,
      isDeleted: false,
      deletedAt: null,
      createdBy: userId
    });
    const dto = toPageDto(created.toObject() as PageLean);
    idMap.set(oldId, dto.id);
    pagesCreated += 1;
    if (oldId === sourceRootId) rootPage = dto;
    getRealtimeBroadcaster().emitWorkspaceEvent(workspaceId, 'server:page_created', {
      workspaceId,
      page: dto
    });
  }

  let blocksCreated = 0;
  for (const sourcePage of sourceSubtree) {
    const newPageId = idMap.get(String(sourcePage._id));
    if (!newPageId) continue;
    blocksCreated += await insertCopiedBlocks(
      blockMap.get(String(sourcePage._id)) ?? [],
      newPageId,
      workspaceId,
      userId
    );
  }

  if (!rootPage) {
    throw new AppError('Failed to duplicate page', 500, 'INTERNAL_ERROR');
  }
  return { page: rootPage, pagesCreated, blocksCreated };
}

export async function duplicateSharedPageForUser(
  token: string,
  userId: string,
  input: DuplicateSharedPageRequest
): Promise<DuplicatePageResponse> {
  const share = await ShareLinkModel.findOne({ token }).lean<ShareLinkLean>().exec();
  if (!share) {
    throw new AppError('Share link not found', 404, 'SHARE_LINK_NOT_FOUND');
  }
  if (share.expiresAt && new Date(share.expiresAt).getTime() <= Date.now()) {
    throw new AppError('Share link has expired', 410, 'SHARE_LINK_EXPIRED');
  }
  if (!share.isPublic) {
    await assertWorkspaceAccess(
      String(share.workspaceId),
      userId,
      WORKSPACE_PERMISSIONS.VIEW_WORKSPACE
    );
  }

  const sourcePage = await PageModel.findOne({
    _id: share.pageId,
    workspaceId: share.workspaceId,
    isDeleted: false
  })
    .lean<PageLean>()
    .exec();
  if (!sourcePage) {
    throw new AppError('Shared page not found or deleted', 404, 'PAGE_NOT_FOUND');
  }

  const { workspace: targetWorkspace } = await assertWorkspaceAccess(
    input.workspaceId,
    userId,
    WORKSPACE_PERMISSIONS.EDIT_CONTENT
  );
  if (targetWorkspace.isArchived) {
    throw new AppError('Cannot duplicate into an archived workspace', 400, 'WORKSPACE_ARCHIVED');
  }
  const targetWorkspaceId = String(targetWorkspace._id);

  const sourceBlocks = await BlockModel.find({
    pageId: sourcePage._id,
    workspaceId: sourcePage.workspaceId,
    isDeleted: false
  })
    .sort({ orderKey: 1, _id: 1 })
    .lean<BlockLean[]>()
    .exec();
  if (sourceBlocks.length > MAX_DUPLICATE_BLOCKS) {
    throw new AppError(
      `Cannot duplicate more than ${MAX_DUPLICATE_BLOCKS} blocks at once`,
      400,
      'DUPLICATE_LIMIT_EXCEEDED'
    );
  }

  const lastRoot = await PageModel.findOne({
    workspaceId: targetWorkspaceId,
    parentPageId: null,
    isDeleted: false
  })
    .sort({ orderIndex: -1 })
    .lean<PageLean>()
    .exec();
  const created = await PageModel.create({
    workspaceId: targetWorkspaceId,
    parentPageId: null,
    title: copyTitle(sourcePage.title),
    icon: sourcePage.icon,
    coverUrl: sourcePage.coverUrl,
    orderIndex: (lastRoot?.orderIndex ?? -1) + 1,
    isDeleted: false,
    deletedAt: null,
    createdBy: userId
  });
  const page = toPageDto(created.toObject() as PageLean);
  const blocksCreated = await insertCopiedBlocks(
    sourceBlocks,
    page.id,
    targetWorkspaceId,
    userId
  );

  getRealtimeBroadcaster().emitWorkspaceEvent(targetWorkspaceId, 'server:page_created', {
    workspaceId: targetWorkspaceId,
    page
  });

  return { page, pagesCreated: 1, blocksCreated };
}
