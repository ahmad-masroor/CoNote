import { z } from 'zod';

const objectId = z.string().regex(/^[0-9a-fA-F]{24}$/);

export const BOARD_COLORS = ['clay', 'moss', 'sky', 'plum', 'amber', 'slate'] as const;
export const BoardColorSchema = z.enum(BOARD_COLORS);
export type BoardColor = z.infer<typeof BoardColorSchema>;

export const MAX_BOARD_SECTIONS = 20;
export const MAX_BOARD_CARDS = 300;

/** A named space on a person's board. Pages not listed in any space appear in an automatic "Unsorted" space. */
export const BoardSectionSchema = z.object({
  id: z.string().regex(/^[a-zA-Z0-9_-]{1,40}$/),
  title: z.string().trim().min(1).max(60),
  color: BoardColorSchema,
  pageIds: z.array(objectId).max(MAX_BOARD_CARDS)
}).strict();
export type BoardSection = z.infer<typeof BoardSectionSchema>;

export const BoardLayoutSchema = z.object({
  sections: z.array(BoardSectionSchema).max(MAX_BOARD_SECTIONS)
}).strict().superRefine((layout, ctx) => {
  const sectionIds = new Set<string>();
  const pageIds = new Set<string>();
  for (const section of layout.sections) {
    if (sectionIds.has(section.id)) ctx.addIssue({ code: 'custom', message: 'Space IDs must be unique' });
    sectionIds.add(section.id);
    for (const id of section.pageIds) {
      if (pageIds.has(id)) ctx.addIssue({ code: 'custom', message: 'A page can sit in only one space' });
      pageIds.add(id);
    }
  }
});
export type BoardLayout = z.infer<typeof BoardLayoutSchema>;

export const BoardPersonSchema = z.object({ id: z.string(), name: z.string() });
export type BoardPerson = z.infer<typeof BoardPersonSchema>;

export const BoardCardSchema = z.object({
  id: z.string(),
  title: z.string(),
  icon: z.string().nullable(),
  snippet: z.string(),
  parentTitle: z.string().nullable(),
  blockCount: z.number().int().nonnegative(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
  creator: BoardPersonSchema.nullable(),
  lastEditor: BoardPersonSchema.nullable()
});
export type BoardCard = z.infer<typeof BoardCardSchema>;

export const BoardResponseSchema = z.object({
  cards: z.array(BoardCardSchema),
  truncated: z.boolean()
});
export type BoardResponse = z.infer<typeof BoardResponseSchema>;
