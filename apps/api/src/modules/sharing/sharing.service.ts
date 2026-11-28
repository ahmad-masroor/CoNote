import type { Block, Page } from '@conote/contracts';
import { generateOpaqueToken } from '../../lib/crypto.js';
import { AppError } from '../../middleware/errorHandler.js';
import { BlockModel, toBlockDto, type BlockLean } from '../blocks/blocks.model.js';
import { PageModel, toPageDto, type PageLean } from '../pages/pages.model.js';
import { WORKSPACE_PERMISSIONS } from '../permissions/permissions.constants.js';
import { assertPageAccess, assertWorkspaceAccess } from '../permissions/permissions.service.js';
import {
  ShareLinkModel,
  toShareLinkDto,
  type ShareLinkDto,
  type ShareLinkLean,
  type SharePermission
} from './sharing.model.js';
import type { CreateShareLinkBody } from './sharing.schema.js';

export interface SharedPageResponse {
  share: {
    id: string;
    permission: SharePermission;
    isPublic: boolean;
    expiresAt: string | null;
  };
  page: Page;
  blocks: Block[];
}

export async function createShareLink(
  pageId: string,
  userId: string,
  input: CreateShareLinkBody
): Promise<ShareLinkDto> {
  const { workspace } = await assertPageAccess(pageId, userId, WORKSPACE_PERMISSIONS.MANAGE_SETTINGS, {
    requireActiveWorkspace: true,
    deletedPageBehavior: 'bad_request'
  });

  const token = generateOpaqueToken(24);
  const created = await ShareLinkModel.create({
    pageId,
    workspaceId: workspace._id,
    token,
    permission: input.permission,
    isPublic: input.isPublic,
    expiresAt: input.expiresAt ? new Date(input.expiresAt) : null,
    createdBy: userId
  });

  return toShareLinkDto(created.toObject() as ShareLinkLean);
}

export async function listPageShareLinks(pageId: string, userId: string): Promise<ShareLinkDto[]> {
  const { workspace } = await assertPageAccess(
    pageId,
    userId,
    WORKSPACE_PERMISSIONS.MANAGE_SETTINGS
  );

  const now = new Date();
  const links = await ShareLinkModel.find({
    pageId,
    workspaceId: workspace._id,
    $or: [{ expiresAt: null }, { expiresAt: { $gt: now } }]
  })
    .sort({ createdAt: -1 })
    .lean<ShareLinkLean[]>()
    .exec();

  return links.map(toShareLinkDto);
}

export async function getSharedPageByToken(
  token: string,
  viewerUserId?: string
): Promise<SharedPageResponse> {
  const share = await ShareLinkModel.findOne({ token }).lean<ShareLinkLean>().exec();
  if (!share) {
    throw new AppError('Share link not found', 404, 'SHARE_LINK_NOT_FOUND');
  }

  if (share.expiresAt && new Date(share.expiresAt).getTime() <= Date.now()) {
    throw new AppError('Share link has expired', 410, 'SHARE_LINK_EXPIRED');
  }

  if (!share.isPublic) {
    if (!viewerUserId) {
      throw new AppError('Authentication required for private share link', 401, 'UNAUTHORIZED');
    }
    await assertWorkspaceAccess(
      String(share.workspaceId),
      viewerUserId,
      WORKSPACE_PERMISSIONS.VIEW_WORKSPACE
    );
  }

  const page = await PageModel.findOne({
    _id: share.pageId,
    workspaceId: share.workspaceId,
    isDeleted: false
  })
    .lean<PageLean>()
    .exec();

  if (!page) {
    throw new AppError('Shared page not found or deleted', 404, 'PAGE_NOT_FOUND');
  }

  const blocks = await BlockModel.find({
    pageId: page._id,
    workspaceId: page.workspaceId,
    isDeleted: false
  })
    .sort({ orderKey: 1, _id: 1 })
    .lean<BlockLean[]>()
    .exec();

  return {
    share: {
      id: String(share._id),
      permission: share.permission,
      isPublic: share.isPublic,
      expiresAt: share.expiresAt
        ? share.expiresAt instanceof Date
          ? share.expiresAt.toISOString()
          : share.expiresAt
        : null
    },
    page: toPageDto(page),
    blocks: blocks.map(toBlockDto)
  };
}

export async function revokeShareLink(
  shareLinkId: string,
  userId: string
): Promise<{ deleted: true; id: string }> {
  const existing = await ShareLinkModel.findById(shareLinkId).lean<ShareLinkLean>().exec();
  if (!existing) {
    throw new AppError('Share link not found', 404, 'SHARE_LINK_NOT_FOUND');
  }

  await assertPageAccess(
    String(existing.pageId),
    userId,
    WORKSPACE_PERMISSIONS.MANAGE_SETTINGS,
    { requireActiveWorkspace: true }
  );

  await ShareLinkModel.deleteOne({
    _id: shareLinkId,
    workspaceId: existing.workspaceId
  }).exec();

  return { deleted: true, id: shareLinkId };
}
