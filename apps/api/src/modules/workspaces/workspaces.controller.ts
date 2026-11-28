import type { NextFunction, Request, Response } from 'express';
import type {
  CreateWorkspaceRequest,
  InviteWorkspaceMemberRequest,
  PaginationQuery,
  UpdateWorkspaceMemberRoleRequest,
  UpdateWorkspaceRequest
} from '@conote/contracts';
import { AppError } from '../../middleware/errorHandler.js';
import type { ListWorkspacesQuery } from './workspaces.schema.js';
import {
  archiveWorkspace,
  createWorkspace,
  getWorkspaceDetails,
  inviteWorkspaceMember,
  listUserWorkspaces,
  listWorkspaceMembers,
  removeWorkspaceMember,
  updateWorkspace,
  updateWorkspaceMemberRole
} from './workspaces.service.js';

export async function createWorkspaceHandler(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    if (!req.user) throw new AppError('Authentication required', 401, 'UNAUTHORIZED');

    const workspace = await createWorkspace(req.user.id, req.body as CreateWorkspaceRequest);
    res.status(201).json({
      success: true,
      data: workspace
    });
  } catch (error) {
    next(error);
  }
}

export async function listWorkspacesHandler(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    if (!req.user) throw new AppError('Authentication required', 401, 'UNAUTHORIZED');

    const query = req.query as unknown as ListWorkspacesQuery;
    const { items, meta } = await listUserWorkspaces(req.user.id, query);
    res.status(200).json({
      success: true,
      data: items,
      meta
    });
  } catch (error) {
    next(error);
  }
}

export async function getWorkspaceHandler(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    if (!req.workspaceMembership) {
      throw new AppError('Workspace access verification missing', 500, 'INTERNAL_ERROR');
    }

    const workspace = await getWorkspaceDetails(req.params.id, req.workspaceMembership.role);
    res.status(200).json({
      success: true,
      data: workspace
    });
  } catch (error) {
    next(error);
  }
}

export async function updateWorkspaceHandler(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    if (!req.workspaceMembership) {
      throw new AppError('Workspace access verification missing', 500, 'INTERNAL_ERROR');
    }

    const workspace = await updateWorkspace(
      req.params.id,
      req.workspaceMembership.role,
      req.body as UpdateWorkspaceRequest
    );
    res.status(200).json({
      success: true,
      data: workspace
    });
  } catch (error) {
    next(error);
  }
}

export async function deleteWorkspaceHandler(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    if (!req.workspaceMembership) {
      throw new AppError('Workspace access verification missing', 500, 'INTERNAL_ERROR');
    }

    const workspace = await archiveWorkspace(req.params.id, req.workspaceMembership.role);
    res.status(200).json({
      success: true,
      data: workspace
    });
  } catch (error) {
    next(error);
  }
}

export async function listWorkspaceMembersHandler(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const query = req.query as unknown as PaginationQuery;
    const { items, meta } = await listWorkspaceMembers(req.params.id, query);
    res.status(200).json({
      success: true,
      data: items,
      meta
    });
  } catch (error) {
    next(error);
  }
}

export async function inviteWorkspaceMemberHandler(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    if (!req.workspaceMembership) {
      throw new AppError('Workspace access verification missing', 500, 'INTERNAL_ERROR');
    }

    const member = await inviteWorkspaceMember(
      req.params.id,
      req.workspaceMembership.role,
      req.body as InviteWorkspaceMemberRequest,
      req.user?.id
    );
    res.status(201).json({
      success: true,
      data: member
    });
  } catch (error) {
    next(error);
  }
}

export async function updateWorkspaceMemberRoleHandler(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    if (!req.user || !req.workspaceMembership) {
      throw new AppError('Workspace access verification missing', 500, 'INTERNAL_ERROR');
    }

    const { role } = req.body as UpdateWorkspaceMemberRoleRequest;
    const member = await updateWorkspaceMemberRole(
      req.params.id,
      req.params.userId,
      req.user.id,
      req.workspaceMembership.role,
      role
    );
    res.status(200).json({
      success: true,
      data: member
    });
  } catch (error) {
    next(error);
  }
}

export async function removeWorkspaceMemberHandler(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    if (!req.user || !req.workspaceMembership) {
      throw new AppError('Workspace access verification missing', 500, 'INTERNAL_ERROR');
    }

    const result = await removeWorkspaceMember(
      req.params.id,
      req.params.userId,
      req.user.id,
      req.workspaceMembership.role
    );
    res.status(200).json({
      success: true,
      data: result
    });
  } catch (error) {
    next(error);
  }
}
