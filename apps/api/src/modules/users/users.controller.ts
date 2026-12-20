import type { NextFunction, Request, Response } from 'express';
import type { UpdateProfileRequest, UpdateSidebarPreferencesRequest } from '@conote/contracts';
import { AppError } from '../../middleware/errorHandler.js';
import { getSidebarPreferences, getUserProfileById, updateSidebarPreferences, updateUserProfile } from './users.service.js';

export async function getSidebarPreferencesHandler(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    if (!req.user) throw new AppError('Authentication required', 401, 'UNAUTHORIZED');
    const data = await getSidebarPreferences(req.user.id, req.params.workspaceId);
    res.status(200).json({ success: true, data });
  } catch (error) {
    next(error);
  }
}

export async function updateSidebarPreferencesHandler(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    if (!req.user) throw new AppError('Authentication required', 401, 'UNAUTHORIZED');
    const data = await updateSidebarPreferences(req.user.id, req.params.workspaceId, req.body as UpdateSidebarPreferencesRequest);
    res.status(200).json({ success: true, data });
  } catch (error) {
    next(error);
  }
}

export async function getMeHandler(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    if (!req.user) {
      throw new AppError('Authentication required', 401, 'UNAUTHORIZED');
    }

    const user = await getUserProfileById(req.user.id);
    res.status(200).json({
      success: true,
      data: user
    });
  } catch (error) {
    next(error);
  }
}

export async function updateMeHandler(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    if (!req.user) {
      throw new AppError('Authentication required', 401, 'UNAUTHORIZED');
    }

    const updated = await updateUserProfile(req.user.id, req.body as UpdateProfileRequest);
    res.status(200).json({
      success: true,
      data: updated
    });
  } catch (error) {
    next(error);
  }
}
