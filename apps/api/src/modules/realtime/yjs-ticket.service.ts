import type { YjsTicketResponse } from '@conote/contracts';
import { AppError } from '../../middleware/errorHandler.js';
import { WORKSPACE_PERMISSIONS } from '../permissions/permissions.constants.js';
import { assertPageAccess } from '../permissions/permissions.service.js';
import { UserModel, type UserLean } from '../users/users.model.js';
import { yjsTicketStore, type YjsTicketStore } from './yjs-ticket.store.js';

export interface IssueYjsTicketOptions {
  sessionId?: string;
  store?: YjsTicketStore;
}

export async function issueYjsTicket(
  pageId: string,
  userId: string,
  options: IssueYjsTicketOptions = {}
): Promise<YjsTicketResponse> {
  const { page } = await assertPageAccess(pageId, userId, WORKSPACE_PERMISSIONS.VIEW_WORKSPACE);
  const user = await UserModel.findById(userId).lean<UserLean>().exec();
  if (!user) {
    throw new AppError('User not found', 404, 'USER_NOT_FOUND');
  }

  return (options.store ?? yjsTicketStore).issue({
    pageId: String(page._id),
    workspaceId: String(page.workspaceId),
    user: {
      userId: String(user._id),
      name: user.fullName,
      color: user.color
    },
    ...(options.sessionId ? { sessionId: options.sessionId } : {})
  });
}
