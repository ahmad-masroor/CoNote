import { z } from 'zod';
import type { DatabaseFilter, DatabaseProperty, ViewConfig } from '@conote/contracts';
import { AppError } from '../../middleware/errorHandler.js';
import { WorkspaceMembershipModel } from '../workspaces/workspaces.model.js';

export const defaults: DatabaseProperty[] = [
  { id: 'title', name: 'Name', type: 'title' },
  {
    id: 'status',
    name: 'Status',
    type: 'status',
    options: [
      { name: 'To do', color: '#677381' },
      { name: 'In progress', color: '#ba612a' },
      { name: 'Done', color: '#32866b' }
    ]
  },
  { id: 'due', name: 'Due', type: 'date' }
];

export function invalid(message: string): never {
  throw new AppError(message, 400, 'VALIDATION_ERROR');
}

const date = z.string().date();
export async function validateCells(
  columns: DatabaseProperty[],
  values: Record<string, unknown>,
  workspaceId: string
) {
  for (const [id, value] of Object.entries(values)) {
    const column = columns.find((c) => c.id === id);
    if (!column || ['created', 'edited'].includes(column.type)) invalid('Unknown or computed property');
    if (value === null) continue;
    const choice = z.string().refine((v) => column.options?.some((o) => o.name === v));
    const formats: Record<string, z.ZodTypeAny> = {
      number: z.number().finite(),
      checkbox: z.boolean(),
      title: z.string().max(200),
      text: z.string().max(5000),
      select: choice,
      status: choice,
      'multi-select': z.array(choice).max(100),
      phone: z.string().regex(/^[+()\d .-]{1,50}$/),
      email: z.string().email(),
      url: z
        .string()
        .max(2048)
        .url()
        .regex(/^https?:\/\//i),
      date: z.union([
        date,
        z
          .object({ start: date, end: date })
          .strict()
          .refine((r) => r.start <= r.end)
      ]),
      person: z.string().regex(/^[0-9a-f]{24}$/i)
    };
    if (!formats[column.type]?.safeParse(value).success) invalid('Invalid value for ' + column.name);
    if (
      column.type === 'person' &&
      !(await WorkspaceMembershipModel.exists({ workspaceId, userId: value }))
    ) {
      invalid('Choose a workspace member');
    }
  }
}

export function field(column: DatabaseProperty) {
  if (column.type === 'created') return 'createdAt';
  if (column.type === 'edited') return 'updatedAt';
  return 'properties.' + column.id;
}
const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function buildConditions(columns: DatabaseProperty[], config: ViewConfig) {
  function rule(filter: DatabaseFilter) {
    const column = columns.find((c) => c.id === filter.field);
    if (!column) invalid('Unknown filter field');
    const path = field(column);
    let value: unknown = filter.value;
    if (filter.op === 'empty') return { [path]: { $in: [null, '', []] } };
    if (filter.op === 'filled') return { [path]: { $nin: [null, '', []] } };
    if (value === undefined) invalid('Missing filter value');
    if (filter.op === 'contains') return { [path]: { $regex: escape(String(value)), $options: 'i' } };
    if (column.type === 'number') {
      value = Number(value);
      if (!Number.isFinite(value)) invalid('Enter a number');
    }
    if (column.type === 'checkbox') value = String(value) === 'true';
    if (['created', 'edited'].includes(column.type)) value = new Date(String(value));
    const op = { is: '$eq', isNot: '$ne', before: '$lt', after: '$gt' }[filter.op];
    if (column.type === 'date')
      return { $expr: { [op]: [{ $ifNull: ['$' + path + '.start', '$' + path] }, { $literal: value }] } };
    return { [path]: { [op]: value } };
  }
  const groups = config.groups
    ?.filter((g) => g.rules.length)
    .map((g) => ({
      [g.mode === 'or' ? '$or' : '$and']: g.rules.map(rule)
    }));
  const conditions: Record<string, unknown>[] = [];
  if (groups?.length) conditions.push({ [config.mode === 'or' ? '$or' : '$and']: groups });
  if (config.search)
    conditions.push({
      $or: columns
        .filter((c) => !['created', 'edited'].includes(c.type))
        .map((c) => ({ [field(c)]: { $regex: escape(config.search!), $options: 'i' } }))
    });
  return conditions;
}
