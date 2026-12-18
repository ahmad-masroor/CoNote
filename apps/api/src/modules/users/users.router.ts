import { Router } from 'express';
import { requireAuth } from '../../middleware/requireAuth.js';
import { validateRequest } from '../../middleware/validate.js';
import { getMeHandler, updateMeHandler } from './users.controller.js';
import { UpdateProfileRequestSchema } from './users.schema.js';

export const usersRouter = Router();

usersRouter.use(requireAuth);

usersRouter.get('/me', getMeHandler);
usersRouter.patch('/me', validateRequest({ body: UpdateProfileRequestSchema }), updateMeHandler);
