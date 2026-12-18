import mongoose, { Schema, type Document, type Types } from 'mongoose';
import type { DatabaseProperty, Database, DatabaseRow, DatabaseView } from '@conote/contracts';

export interface DatabaseDocument extends Document<Types.ObjectId> {
  _id: Types.ObjectId;
  workspaceId: Types.ObjectId;
  name: string;
  slug: string;
  columns?: DatabaseProperty[];
  description: string | null;
  icon: string | null;
  coverUrl: string | null;
  orderIndex: number;
  isDeleted: boolean;
  deletedAt: Date | null;
  createdBy: Types.ObjectId;
  updatedBy: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const databaseSchema = new Schema<DatabaseDocument>(
  {
    workspaceId: {
      type: Schema.Types.ObjectId,
      ref: 'Workspace',
      required: true
    },
    name: {
      type: String,
      required: true,
      trim: true,
      maxlength: 200
    },
    columns: { type: Schema.Types.Mixed, default: undefined },
    slug: {
      type: String,
      required: true,
      lowercase: true,
      trim: true,
      index: true
    },
    description: {
      type: String,
      trim: true,
      maxlength: 1000,
      default: null
    },
    icon: {
      type: String,
      trim: true,
      maxlength: 32,
      default: null
    },
    coverUrl: {
      type: String,
      trim: true,
      maxlength: 2048,
      default: null
    },
    orderIndex: {
      type: Number,
      required: true,
      default: 0,
      min: 0
    },
    isDeleted: {
      type: Boolean,
      default: false
    },
    deletedAt: {
      type: Date,
      default: null
    },
    createdBy: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true
    },
    updatedBy: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true
    }
  },
  {
    collection: 'databases',
    timestamps: true
  }
);

databaseSchema.index({ workspaceId: 1, isDeleted: 1, orderIndex: 1 });
databaseSchema.index({ workspaceId: 1, slug: 1 }, { unique: true });

export const DatabaseModel =
  (mongoose.models.Database as mongoose.Model<DatabaseDocument> | undefined) ??
  mongoose.model<DatabaseDocument>('Database', databaseSchema);

export interface DatabaseLean {
  _id: Types.ObjectId | string;
  workspaceId: Types.ObjectId | string;
  name: string;
  slug: string;
  columns?: DatabaseProperty[];
  description: string | null;
  icon: string | null;
  coverUrl: string | null;
  orderIndex: number;
  isDeleted: boolean;
  deletedAt: Date | string | null;
  createdBy: Types.ObjectId | string;
  updatedBy: Types.ObjectId | string;
  createdAt: Date | string;
  updatedAt: Date | string;
}

export function toDatabaseDto(doc: DatabaseLean): Database {
  return {
    id: String(doc._id),
    workspaceId: String(doc.workspaceId),
    name: doc.name,
    slug: doc.slug,
    columns: doc.columns,
    description: doc.description ?? undefined,
    icon: doc.icon,
    coverUrl: doc.coverUrl,
    orderIndex: doc.orderIndex,
    isDeleted: doc.isDeleted,
    deletedAt: doc.deletedAt instanceof Date ? doc.deletedAt.toISOString() : doc.deletedAt,
    createdBy: String(doc.createdBy),
    updatedBy: String(doc.updatedBy),
    createdAt: doc.createdAt instanceof Date ? doc.createdAt.toISOString() : doc.createdAt,
    updatedAt: doc.updatedAt instanceof Date ? doc.updatedAt.toISOString() : doc.updatedAt
  };
}

export interface DatabaseRowDocument extends Document<Types.ObjectId> {
  _id: Types.ObjectId;
  databaseId: Types.ObjectId;
  pageId: Types.ObjectId | null;
  properties: Record<string, unknown>;
  orderKey: string;
  version: number;
  isDeleted: boolean;
  deletedAt: Date | null;
  createdBy: Types.ObjectId;
  updatedBy: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const databaseRowSchema = new Schema<DatabaseRowDocument>(
  {
    databaseId: {
      type: Schema.Types.ObjectId,
      ref: 'Database',
      required: true,
      index: true
    },
    pageId: {
      type: Schema.Types.ObjectId,
      ref: 'Page',
      default: null
    },
    properties: {
      type: Schema.Types.Mixed,
      default: () => ({})
    },
    orderKey: {
      type: String,
      required: true,
      maxlength: 256
    },
    version: {
      type: Number,
      required: true,
      default: 1,
      min: 0
    },
    isDeleted: {
      type: Boolean,
      default: false
    },
    deletedAt: {
      type: Date,
      default: null
    },
    createdBy: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true
    },
    updatedBy: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true
    }
  },
  {
    collection: 'database_rows',
    timestamps: true
  }
);

databaseRowSchema.index({ databaseId: 1, isDeleted: 1, orderKey: 1, _id: 1 });

export const DatabaseRowModel =
  (mongoose.models.DatabaseRow as mongoose.Model<DatabaseRowDocument> | undefined) ??
  mongoose.model<DatabaseRowDocument>('DatabaseRow', databaseRowSchema);

export interface DatabaseRowLean {
  _id: Types.ObjectId | string;
  databaseId: Types.ObjectId | string;
  pageId: Types.ObjectId | string | null;
  properties: Record<string, unknown>;
  orderKey: string;
  version: number;
  isDeleted: boolean;
  deletedAt: Date | string | null;
  createdBy: Types.ObjectId | string;
  updatedBy: Types.ObjectId | string;
  createdAt: Date | string;
  updatedAt: Date | string;
}

export function toDatabaseRowDto(doc: DatabaseRowLean): DatabaseRow {
  return {
    id: String(doc._id),
    databaseId: String(doc.databaseId),
    pageId: doc.pageId ? String(doc.pageId) : null,
    properties: doc.properties ?? {},
    orderKey: doc.orderKey,
    version: doc.version,
    isDeleted: doc.isDeleted,
    deletedAt: doc.deletedAt instanceof Date ? doc.deletedAt.toISOString() : doc.deletedAt,
    createdBy: String(doc.createdBy),
    updatedBy: String(doc.updatedBy),
    createdAt: doc.createdAt instanceof Date ? doc.createdAt.toISOString() : doc.createdAt,
    updatedAt: doc.updatedAt instanceof Date ? doc.updatedAt.toISOString() : doc.updatedAt
  };
}

export interface DatabaseViewDocument extends Document<Types.ObjectId> {
  _id: Types.ObjectId;
  databaseId: Types.ObjectId;
  name: string;
  type: string;
  config: Record<string, unknown>;
  orderIndex: number;
  isDeleted: boolean;
  deletedAt: Date | null;
  createdBy: Types.ObjectId;
  updatedBy: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const databaseViewSchema = new Schema<DatabaseViewDocument>(
  {
    databaseId: {
      type: Schema.Types.ObjectId,
      ref: 'Database',
      required: true,
      index: true
    },
    name: {
      type: String,
      required: true,
      trim: true,
      maxlength: 200
    },
    type: {
      type: String,
      enum: ['table', 'kanban', 'calendar', 'gallery', 'list', 'chart'],
      required: true
    },
    config: {
      type: Schema.Types.Mixed,
      default: () => ({})
    },
    orderIndex: {
      type: Number,
      required: true,
      default: 0,
      min: 0
    },
    isDeleted: {
      type: Boolean,
      default: false
    },
    deletedAt: {
      type: Date,
      default: null
    },
    createdBy: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true
    },
    updatedBy: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true
    }
  },
  {
    collection: 'database_views',
    timestamps: true
  }
);

databaseViewSchema.index({ databaseId: 1, orderIndex: 1 });

export const DatabaseViewModel =
  (mongoose.models.DatabaseView as mongoose.Model<DatabaseViewDocument> | undefined) ??
  mongoose.model<DatabaseViewDocument>('DatabaseView', databaseViewSchema);

export interface DatabaseViewLean {
  _id: Types.ObjectId | string;
  databaseId: Types.ObjectId | string;
  name: string;
  type: string;
  config: Record<string, unknown>;
  orderIndex: number;
  isDeleted: boolean;
  deletedAt: Date | string | null;
  createdBy: Types.ObjectId | string;
  updatedBy: Types.ObjectId | string;
  createdAt: Date | string;
  updatedAt: Date | string;
}

export function toDatabaseViewDto(doc: DatabaseViewLean): DatabaseView {
  return {
    id: String(doc._id),
    databaseId: String(doc.databaseId),
    name: doc.name,
    type: doc.type as DatabaseView['type'],
    config: doc.config ?? {},
    orderIndex: doc.orderIndex,
    createdBy: String(doc.createdBy),
    updatedBy: String(doc.updatedBy),
    createdAt: doc.createdAt instanceof Date ? doc.createdAt.toISOString() : doc.createdAt,
    updatedAt: doc.updatedAt instanceof Date ? doc.updatedAt.toISOString() : doc.updatedAt
  };
}
