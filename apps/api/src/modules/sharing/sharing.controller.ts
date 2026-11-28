import type { NextFunction, Request, Response } from 'express';
import type { CreateShareLinkRequest } from '@conote/contracts';
import { authenticateAccessToken } from '../../middleware/requireAuth.js';
import {
  createShareLink,
  getSharedPageByToken,
  listPageShareLinks,
  revokeShareLink
} from './sharing.service.js';

export async function createShareLinkHandler(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const shareLink = await createShareLink(
      req.params.id,
      req.user!.id,
      req.body as CreateShareLinkRequest
    );
    res.status(201).json({
      success: true,
      data: shareLink
    });
  } catch (error) {
    next(error);
  }
}

export async function listPageShareLinksHandler(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const shareLinks = await listPageShareLinks(req.params.id, req.user!.id);
    res.status(200).json({
      success: true,
      data: shareLinks
    });
  } catch (error) {
    next(error);
  }
}

export async function getSharedPageByTokenHandler(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    let viewerUserId: string | undefined;
    const authHeader = req.headers.authorization;
    if (authHeader?.startsWith('Bearer ')) {
      const token = authHeader.slice('Bearer '.length).trim();
      if (token.length > 0) {
        const auth = await authenticateAccessToken(token);
        viewerUserId = auth.user.id;
      }
    }

    const result = await getSharedPageByToken(req.params.token, viewerUserId);
    res.status(200).json({
      success: true,
      data: result
    });
  } catch (error) {
    next(error);
  }
}

export async function revokeShareLinkHandler(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const result = await revokeShareLink(req.params.id, req.user!.id);
    res.status(200).json({
      success: true,
      data: result
    });
  } catch (error) {
    next(error);
  }
}
