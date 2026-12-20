import type { CreatePageTemplateRequest, PageTemplateRecord } from '@conote/contracts';
import { AppError } from '../../middleware/errorHandler.js';
import { WORKSPACE_PERMISSIONS } from '../permissions/permissions.constants.js';
import { assertWorkspaceAccess } from '../permissions/permissions.service.js';
import { PageTemplateModel, toTemplateDto, type PageTemplateLean } from './templates.model.js';

export const MAX_TEMPLATES_PER_WORKSPACE = 100;

async function assertCanWrite(workspaceId: string, userId: string) {
  const access = await assertWorkspaceAccess(workspaceId, userId, WORKSPACE_PERMISSIONS.EDIT_CONTENT);
  if (access.workspace.isArchived) {
    throw new AppError('Cannot modify templates in an archived workspace', 400, 'WORKSPACE_ARCHIVED');
  }
  return access;
}

export async function listTemplates(workspaceId: string, userId: string): Promise<PageTemplateRecord[]> {
  await assertWorkspaceAccess(workspaceId, userId);
  const docs = await PageTemplateModel.find({ workspaceId })
    .sort({ createdAt: -1, _id: -1 })
    .limit(MAX_TEMPLATES_PER_WORKSPACE)
    .lean<PageTemplateLean[]>();
  return docs.map(toTemplateDto);
}

export async function createTemplate(
  workspaceId: string,
  userId: string,
  input: CreatePageTemplateRequest
): Promise<PageTemplateRecord> {
  await assertCanWrite(workspaceId, userId);
  if (await PageTemplateModel.countDocuments({ workspaceId }) >= MAX_TEMPLATES_PER_WORKSPACE) {
    throw new AppError(`A workspace can hold ${MAX_TEMPLATES_PER_WORKSPACE} templates`, 409, 'TEMPLATE_LIMIT_EXCEEDED');
  }
  const created = await PageTemplateModel.create({ ...input, workspaceId, createdBy: userId });
  return toTemplateDto(created.toObject() as PageTemplateLean);
}

/** The creator, or an owner or admin, may delete a template. */
export async function deleteTemplate(workspaceId: string, templateId: string, userId: string): Promise<void> {
  const { membership } = await assertCanWrite(workspaceId, userId);
  const template = await PageTemplateModel.findOne({ _id: templateId, workspaceId }).lean<PageTemplateLean>();
  if (!template) throw new AppError('Template not found', 404, 'TEMPLATE_NOT_FOUND');
  if (String(template.createdBy) !== userId && !WORKSPACE_PERMISSIONS.MANAGE_SETTINGS.includes(membership.role)) {
    throw new AppError('Only its creator or an admin can delete this template', 403, 'INSUFFICIENT_PERMISSIONS');
  }
  await PageTemplateModel.deleteOne({ _id: template._id });
}
