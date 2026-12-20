import { z } from 'zod';

const PageIdListSchema = z.array(z.string().regex(/^[0-9a-fA-F]{24}$/)).max(1000);

export const SidebarPreferencesSchema = z.object({
  collapsedPageIds: PageIdListSchema,
  favoritePageIds: PageIdListSchema,
  recentPageIds: PageIdListSchema.max(8)
}).strict();

export type SidebarPreferences = z.infer<typeof SidebarPreferencesSchema>;

/** `initialized` is false until this user has saved preferences for the workspace. */
export const SidebarPreferencesResponseSchema = SidebarPreferencesSchema.extend({
  initialized: z.boolean()
});
export type SidebarPreferencesResponse = z.infer<typeof SidebarPreferencesResponseSchema>;

export const UpdateSidebarPreferencesRequestSchema = z.object({
  collapsedPageIds: PageIdListSchema.optional(),
  favoritePageIds: PageIdListSchema.optional(),
  recentPageIds: PageIdListSchema.optional()
}).strict().refine(value => Object.keys(value).length > 0, {
  message: 'At least one preference must be provided'
});

export type UpdateSidebarPreferencesRequest = z.infer<typeof UpdateSidebarPreferencesRequestSchema>;
