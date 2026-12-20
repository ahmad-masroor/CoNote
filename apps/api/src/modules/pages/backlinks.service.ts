import type { Backlinks } from '@conote/contracts';
import { BlockModel } from '../blocks/blocks.model.js';
import { assertPageAccess } from '../permissions/permissions.service.js';
import { WORKSPACE_PERMISSIONS } from '../permissions/permissions.constants.js';
import { PageModel } from './pages.model.js';

export async function backlinks(id: string, userId: string): Promise<Backlinks> {
  const { page } = await assertPageAccess(id, userId, WORKSPACE_PERMISSIONS.VIEW_WORKSPACE);
  const workspaceId = page.workspaceId;
  const linked = await BlockModel.distinct('pageId', {
    workspaceId,
    isDeleted: false,
    pageId: { $ne: id },
    $or: [{ type: 'page_link', 'properties.pageRef': id }, { 'properties.inlineMarks.pageRef': id }]
  });
  const sources = await PageModel.find({ _id: { $in: linked }, workspaceId, isDeleted: false })
    .select('title')
    .sort({ title: 1 })
    .lean();
  return sources.map((p) => ({ id: String(p._id), title: p.title }));
}
