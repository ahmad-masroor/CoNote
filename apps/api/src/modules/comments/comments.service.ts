import { AppError } from '../../middleware/errorHandler.js';
import { BlockModel, type BlockLean } from '../blocks/blocks.model.js';
import { createNotification } from '../notifications/notifications.service.js';
import { WORKSPACE_PERMISSIONS } from '../permissions/permissions.constants.js';
import { assertPageAccess } from '../permissions/permissions.service.js';
import { getRealtimeBroadcaster } from '../realtime/realtime.broadcaster.js';
import { toUserSummary, UserModel, type UserLean } from '../users/users.model.js';
import {
  WorkspaceMembershipModel,
  type WorkspaceMembershipLean
} from '../workspaces/workspaces.model.js';
import { CommentModel, toCommentDto, type CommentLean } from './comments.model.js';
import type { Comment, CreateCommentRequest, UpdateCommentRequest } from '@conote/contracts';

async function loadAuthorSummaryMap(authorIds: Array<string>): Promise<Map<string, ReturnType<typeof toUserSummary>>> {
  const uniqueIds = [...new Set(authorIds)];
  if (uniqueIds.length === 0) return new Map();

  const users = await UserModel.find({ _id: { $in: uniqueIds } }).lean<UserLean[]>().exec();
  const map = new Map<string, ReturnType<typeof toUserSummary>>();
  for (const user of users) {
    map.set(String(user._id), toUserSummary(user));
  }
  return map;
}

async function dispatchCommentAndMentionNotifications(options: {
  content: string;
  actorId: string;
  blockAuthorId: string;
  pageId: string;
  workspaceId: string;
  pageTitle: string;
}): Promise<void> {
  const memberships = await WorkspaceMembershipModel.find({ workspaceId: options.workspaceId })
    .lean<WorkspaceMembershipLean[]>()
    .exec();
  const memberIds = memberships.map((m) => String(m.userId));
  const members =
    memberIds.length > 0
      ? await UserModel.find({ _id: { $in: memberIds } }).lean<UserLean[]>().exec()
      : [];

  const actor = members.find((m) => String(m._id) === options.actorId);
  const actorLabel = actor?.fullName ?? 'A collaborator';
  const mentionedUserIds = new Set<string>();

  const hasMentionToken = (tag: string): boolean => {
    const trimmed = tag.trim();
    if (trimmed.length === 0) return false;
    const escaped = trimmed.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const pattern = new RegExp(`(?:^|[\\s(])@${escaped}(?=$|[\\s.,!?;:)])`, 'i');
    return pattern.test(options.content);
  };

  for (const member of members) {
    const memberId = String(member._id);
    if (memberId === options.actorId) continue;

    if (hasMentionToken(member.email) || hasMentionToken(member.fullName)) {
      mentionedUserIds.add(memberId);
      await createNotification({
        userId: memberId,
        type: 'mention',
        actorId: options.actorId,
        pageId: options.pageId,
        workspaceId: options.workspaceId,
        message: `${actorLabel} mentioned you in a comment on "${options.pageTitle}"`
      });
    }
  }

  if (
    options.blockAuthorId !== options.actorId &&
    !mentionedUserIds.has(options.blockAuthorId)
  ) {
    await createNotification({
      userId: options.blockAuthorId,
      type: 'comment',
      actorId: options.actorId,
      pageId: options.pageId,
      workspaceId: options.workspaceId,
      message: `${actorLabel} commented on your block in "${options.pageTitle}"`
    });
  }
}

export async function listBlockComments(blockId: string, userId: string): Promise<Comment[]> {
  const block = await BlockModel.findById(blockId).lean<BlockLean>().exec();
  if (!block || block.isDeleted) {
    throw new AppError('Block not found', 404, 'BLOCK_NOT_FOUND');
  }

  await assertPageAccess(String(block.pageId), userId, WORKSPACE_PERMISSIONS.VIEW_WORKSPACE);

  const comments = await CommentModel.find({
    blockId,
    workspaceId: block.workspaceId
  })
    .sort({ createdAt: 1 })
    .lean<CommentLean[]>()
    .exec();

  const authorMap = await loadAuthorSummaryMap(comments.map((c) => String(c.authorId)));
  return comments.map((comment) => toCommentDto(comment, authorMap.get(String(comment.authorId))));
}

export async function createBlockComment(
  blockId: string,
  userId: string,
  input: CreateCommentRequest
): Promise<Comment> {
  const block = await BlockModel.findById(blockId).lean<BlockLean>().exec();
  if (!block || block.isDeleted) {
    throw new AppError('Block not found', 404, 'BLOCK_NOT_FOUND');
  }

  const pageId = String(block.pageId);
  const workspaceId = String(block.workspaceId);
  const { page } = await assertPageAccess(pageId, userId, WORKSPACE_PERMISSIONS.EDIT_CONTENT, {
    requireActiveWorkspace: true,
    deletedPageBehavior: 'bad_request'
  });

  const created = await CommentModel.create({
    blockId,
    pageId: block.pageId,
    workspaceId: block.workspaceId,
    authorId: userId,
    content: input.content,
    isResolved: false,
    resolvedBy: null
  });

  const author = await UserModel.findById(userId).lean<UserLean>().exec();
  const dto = toCommentDto(
    created.toObject() as CommentLean,
    author ? toUserSummary(author) : undefined
  );

  getRealtimeBroadcaster().emitPageEvent(pageId, 'server:comment_created', {
    pageId,
    blockId,
    comment: dto
  });

  await dispatchCommentAndMentionNotifications({
    content: input.content,
    actorId: userId,
    blockAuthorId: String(block.createdBy),
    pageId,
    workspaceId,
    pageTitle: page.title
  });

  return dto;
}

export async function updateComment(
  commentId: string,
  userId: string,
  input: UpdateCommentRequest
): Promise<Comment> {
  const existing = await CommentModel.findById(commentId).lean<CommentLean>().exec();
  if (!existing) {
    throw new AppError('Comment not found', 404, 'COMMENT_NOT_FOUND');
  }

  const pageId = String(existing.pageId);
  await assertPageAccess(pageId, userId, WORKSPACE_PERMISSIONS.EDIT_CONTENT, {
    requireActiveWorkspace: true,
    deletedPageBehavior: 'bad_request'
  });

  if (input.content !== undefined && String(existing.authorId) !== userId) {
    throw new AppError('Only the comment author can edit comment text', 403, 'INSUFFICIENT_PERMISSIONS');
  }

  const updateFields: Record<string, unknown> = {};
  if (input.content !== undefined) {
    updateFields.content = input.content;
  }
  if (input.isResolved !== undefined) {
    updateFields.isResolved = input.isResolved;
    updateFields.resolvedBy = input.isResolved ? userId : null;
  }

  const updated = await CommentModel.findOneAndUpdate(
    { _id: commentId, workspaceId: existing.workspaceId },
    { $set: updateFields },
    { returnDocument: 'after', runValidators: true }
  )
    .lean<CommentLean>()
    .exec();

  if (!updated) {
    throw new AppError('Comment not found', 404, 'COMMENT_NOT_FOUND');
  }

  const author = await UserModel.findById(updated.authorId).lean<UserLean>().exec();
  const dto = toCommentDto(updated, author ? toUserSummary(author) : undefined);

  getRealtimeBroadcaster().emitPageEvent(pageId, 'server:comment_updated', {
    pageId,
    blockId: updated.blockId,
    comment: dto
  });

  return dto;
}

export async function deleteComment(
  commentId: string,
  userId: string
): Promise<{ deleted: true; id: string }> {
  const existing = await CommentModel.findById(commentId).lean<CommentLean>().exec();
  if (!existing) {
    throw new AppError('Comment not found', 404, 'COMMENT_NOT_FOUND');
  }

  const pageId = String(existing.pageId);
  const { membership } = await assertPageAccess(pageId, userId, WORKSPACE_PERMISSIONS.EDIT_CONTENT, {
    requireActiveWorkspace: true,
    deletedPageBehavior: 'bad_request'
  });

  const isAuthor = String(existing.authorId) === userId;
  const isModerator = membership.role === 'owner' || membership.role === 'admin';
  if (!isAuthor && !isModerator) {
    throw new AppError(
      'You do not have permission to delete this comment',
      403,
      'INSUFFICIENT_PERMISSIONS'
    );
  }

  await CommentModel.deleteOne({ _id: commentId, workspaceId: existing.workspaceId }).exec();

  getRealtimeBroadcaster().emitPageEvent(pageId, 'server:comment_deleted', {
    pageId,
    blockId: existing.blockId,
    commentId
  });

  return { deleted: true, id: commentId };
}
