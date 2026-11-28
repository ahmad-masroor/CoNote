import type { NextFunction, Request, Response } from 'express';
import type { ListNotificationsQuery } from './notifications.schema.js';
import {
  listUserNotifications,
  markAllNotificationsRead,
  markNotificationRead
} from './notifications.service.js';

export async function listNotificationsHandler(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const query = req.query as unknown as ListNotificationsQuery;
    const result = await listUserNotifications(req.user!.id, query);
    res.status(200).json({
      success: true,
      data: result.items,
      meta: result.meta
    });
  } catch (error) {
    next(error);
  }
}

export async function markNotificationReadHandler(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const notification = await markNotificationRead(req.params.id, req.user!.id);
    res.status(200).json({
      success: true,
      data: notification
    });
  } catch (error) {
    next(error);
  }
}

export async function markAllNotificationsReadHandler(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const result = await markAllNotificationsRead(req.user!.id);
    res.status(200).json({
      success: true,
      data: result
    });
  } catch (error) {
    next(error);
  }
}
