import { assertPageAccess } from '../permissions/permissions.service.js';
import { WORKSPACE_PERMISSIONS as roles } from '../permissions/permissions.constants.js';
import { detectMime, storage } from './storage.js';

export async function saveAttachment(pageId: string, userId: string, body: Buffer) {
  const { page } = await assertPageAccess(pageId, userId, roles.EDIT_CONTENT, {
    requireActiveWorkspace: true
  });
  return storage.put(body, { pageId, userId, workspaceId: String(page.workspaceId), mime: detectMime(body) });
}
export async function readAttachment(pageId: string, userId: string, fileId: string) {
  const { page } = await assertPageAccess(pageId, userId, roles.VIEW_WORKSPACE);
  return storage.get(fileId, String(page.workspaceId));
}
