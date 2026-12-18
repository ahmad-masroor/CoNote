import type {
  Comment,
  CreateCommentRequest,
  ListPageCommentsQuery,
  PageCommentMeta,
  UpdateCommentRequest,
  UnresolvedCommentCounts
} from '@conote/contracts';
import mongoose from 'mongoose';
import { logger } from '../../lib/logger.js';
import { AppError } from '../../middleware/errorHandler.js';
import { BlockModel, type BlockLean } from '../blocks/blocks.model.js';
import { createNotification } from '../notifications/notifications.service.js';
import { WORKSPACE_PERMISSIONS } from '../permissions/permissions.constants.js';
import { assertPageAccess, assertWorkspaceAccess } from '../permissions/permissions.service.js';
import { getRealtimeBroadcaster } from '../realtime/realtime.broadcaster.js';
import { toUserSummary, UserModel, type UserLean } from '../users/users.model.js';
import {
  WorkspaceMembershipModel,
  type WorkspaceMembershipLean
} from '../workspaces/workspaces.model.js';
import { CommentModel, toCommentDto, type CommentLean } from './comments.model.js';

export const MAX_NOTIFICATION_FANOUT = 50;

async function loadAuthorSummaryMap(
  authorIds: Array<string>
): Promise<Map<string, ReturnType<typeof toUserSummary>>> {
  const uniqueIds = [...new Set(authorIds)];
  if (uniqueIds.length === 0) return new Map();

  const users = await UserModel.find({ _id: { $in: uniqueIds } }).lean<UserLean[]>().exec();
  const map = new Map<string, ReturnType<typeof toUserSummary>>();
  for (const user of users) {
    map.set(String(user._id), toUserSummary(user));
  }
  return map;
}

async function validateMentionIds(
  workspaceId: string,
  mentionIds: readonly string[]
): Promise<string[]> {
  const unique = [...new Set(mentionIds)];
  if (unique.length === 0) return [];

  if (unique.some((id) => !mongoose.Types.ObjectId.isValid(id))) {
    throw new AppError(
      'All mentioned users must be members of this workspace',
      400,
      'INVALID_MENTIONS'
    );
  }

  const memberships = await WorkspaceMembershipModel.find({
    workspaceId,
    userId: { $in: unique }
  })
    .lean<WorkspaceMembershipLean[]>()
    .exec();
  const memberIds = new Set(memberships.map((membership) => String(membership.userId)));
  if (unique.some((id) => !memberIds.has(id))) {
    throw new AppError(
      'All mentioned users must be members of this workspace',
      400,
      'INVALID_MENTIONS'
    );
  }

  return unique;
}

async function resolveThreadParent(
  block: BlockLean,
  parentId: string | null | undefined
): Promise<string | null> {
  if (!parentId) return null;
  if (!mongoose.Types.ObjectId.isValid(parentId)) {
    throw new AppError('Reply target comment not found', 404, 'COMMENT_NOT_FOUND');
  }

  const parent = await CommentModel.findOne({
    _id: parentId,
    blockId: block._id,
    pageId: block.pageId,
    workspaceId: block.workspaceId
  })
    .select('_id parentId')
    .lean<{ _id: mongoose.Types.ObjectId | string; parentId?: string | null }>()
    .exec();

  if (!parent) {
    throw new AppError('Reply target comment not found', 404, 'COMMENT_NOT_FOUND');
  }

  return parent.parentId ? String(parent.parentId) : String(parent._id);
}

async function dispatchCommentNotifications(options: {
  actorId: string;
  blockId: string;
  commentId: string;
  blockAuthorId: string;
  mentions: string[];
  parentId: string | null;
  pageId: string;
  workspaceId: string;
  pageTitle: string;
}): Promise<void> {
  const actor = await UserModel.findById(options.actorId).lean<UserLean>().exec();
  const actorLabel = actor?.fullName ?? 'A collaborator';
  const notified = new Set<string>();
  let sentCount = 0;

  async function notify(
    userId: string,
    type: 'mention' | 'comment',
    message: string
  ): Promise<void> {
    if (
      userId === options.actorId ||
      notified.has(userId) ||
      sentCount >= MAX_NOTIFICATION_FANOUT
    ) {
      return;
    }
    notified.add(userId);
    sentCount += 1;
    await createNotification({
      userId,
      type,
      actorId: options.actorId,
      pageId: options.pageId,
      workspaceId: options.workspaceId,
      blockId: options.blockId,
      commentId: options.commentId,
      message
    });
  }

  for (const mentionedUserId of options.mentions) {
    await notify(
      mentionedUserId,
      'mention',
      `${actorLabel} mentioned you in a comment on "${options.pageTitle}"`
    );
  }

  if (options.parentId) {
    const thread = await CommentModel.find({
      blockId: options.blockId,
      workspaceId: options.workspaceId,
      $or: [{ _id: options.parentId }, { parentId: options.parentId }]
    })
      .select('_id authorId')
      .lean<Array<{ _id: mongoose.Types.ObjectId | string; authorId: mongoose.Types.ObjectId | string }>>()
      .exec();

    let rootAuthorId: string | null = null;
    const replyAuthorIds: string[] = [];
    for (const comment of thread) {
      if (String(comment._id) === options.parentId) {
        rootAuthorId = String(comment.authorId);
      } else {
        replyAuthorIds.push(String(comment.authorId));
      }
    }

    const recipients = [
      ...(rootAuthorId ? [rootAuthorId] : []),
      options.blockAuthorId,
      ...replyAuthorIds
    ];
    for (const recipientId of recipients) {
      await notify(
        recipientId,
        'comment',
        `${actorLabel} replied in a comment thread on "${options.pageTitle}"`
      );
    }
    return;
  }

  await notify(
    options.blockAuthorId,
    'comment',
    `${actorLabel} commented on your block in "${options.pageTitle}"`
  );
}

async function emitCommentCounts(pageId: string, workspaceId: string): Promise<void> {
  try {
    const unresolvedThreads = await CommentModel.countDocuments({
      pageId,
      parentId: null,
      isResolved: false
    }).exec();
    getRealtimeBroadcaster().emitWorkspaceEvent(workspaceId, 'server:comment_counts_updated', {
      workspaceId,
      pageId,
      unresolvedThreads
    });
  } catch (error) {
    logger.warn('Failed to broadcast comment counts', {
      pageId,
      error: error instanceof Error ? error.message : String(error)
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
    .sort({ createdAt: 1, _id: 1 })
    .lean<CommentLean[]>()
    .exec();

  const authorMap = await loadAuthorSummaryMap(comments.map((c) => String(c.authorId)));
  return comments.map((comment) => toCommentDto(comment, authorMap.get(String(comment.authorId))));
}

export async function listPageComments(
  pageId: string,
  userId: string,
  query: ListPageCommentsQuery
): Promise<{ items: Comment[]; meta: PageCommentMeta }> {
  const { page, workspace } = await assertPageAccess(
    pageId,
    userId,
    WORKSPACE_PERMISSIONS.VIEW_WORKSPACE
  );

  const comments = await CommentModel.find({
    pageId: page._id,
    workspaceId: workspace._id
  })
    .sort({ createdAt: 1, _id: 1 })
    .lean<CommentLean[]>()
    .exec();

  const unresolvedRootIds = new Set(
    comments
      .filter((comment) => !comment.parentId && !comment.isResolved)
      .map((comment) => String(comment._id))
  );
  const includeResolved = query.includeResolved !== 'false';
  const visibleComments = includeResolved
    ? comments
    : comments.filter((comment) =>
        comment.parentId
          ? unresolvedRootIds.has(String(comment.parentId))
          : unresolvedRootIds.has(String(comment._id))
      );

  const authorMap = await loadAuthorSummaryMap(comments.map((c) => String(c.authorId)));
  return {
    items: visibleComments.map((comment) =>
      toCommentDto(comment, authorMap.get(String(comment.authorId)))
    ),
    meta: {
      unresolvedThreads: unresolvedRootIds.size,
      total: comments.length
    }
  };
}

export async function getWorkspaceUnresolvedCommentCounts(
  workspaceId: string,
  userId: string
): Promise<UnresolvedCommentCounts> {
  await assertWorkspaceAccess(workspaceId, userId, WORKSPACE_PERMISSIONS.VIEW_WORKSPACE);

  const rows = await CommentModel.aggregate<{ _id: mongoose.Types.ObjectId; count: number }>([
    {
      $match: {
        workspaceId: new mongoose.Types.ObjectId(workspaceId),
        parentId: null,
        isResolved: false
      }
    },
    { $group: { _id: '$pageId', count: { $sum: 1 } } }
  ]).exec();

  return Object.fromEntries(rows.map((row) => [String(row._id), row.count]));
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

  const mentions = await validateMentionIds(workspaceId, input.mentions ?? []);
  const parentId = await resolveThreadParent(block, input.parentId);

  const created = await CommentModel.create({
    blockId,
    pageId: block.pageId,
    workspaceId: block.workspaceId,
    authorId: userId,
    content: input.content,
    isResolved: false,
    resolvedBy: null,
    parentId,
    mentions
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

  await dispatchCommentNotifications({
    actorId: userId,
    blockId,
    commentId: dto.id,
    blockAuthorId: String(block.createdBy),
    mentions,
    parentId,
    pageId,
    workspaceId,
    pageTitle: page.title
  });

  await emitCommentCounts(pageId, workspaceId);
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

  if (input.isResolved !== undefined) {
    await emitCommentCounts(pageId, String(updated.workspaceId));
  }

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
  const workspaceId = String(existing.workspaceId);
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

  const idsToDelete = [String(existing._id)];
  if (!existing.parentId) {
    const replies = await CommentModel.find({
      parentId: String(existing._id),
      workspaceId: existing.workspaceId
    })
      .select('_id')
      .lean<Array<{ _id: mongoose.Types.ObjectId | string }>>()
      .exec();
    idsToDelete.push(...replies.map((reply) => String(reply._id)));
  }

  await CommentModel.deleteMany({
    _id: { $in: idsToDelete },
    workspaceId: existing.workspaceId
  }).exec();

  const broadcaster = getRealtimeBroadcaster();
  for (const deletedId of idsToDelete) {
    broadcaster.emitPageEvent(pageId, 'server:comment_deleted', {
      pageId,
      blockId: existing.blockId,
      commentId: deletedId
    });
  }

  await emitCommentCounts(pageId, workspaceId);
  return { deleted: true, id: commentId };
}
