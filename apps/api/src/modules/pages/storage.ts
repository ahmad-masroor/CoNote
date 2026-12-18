import mongoose from 'mongoose';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { Attachment } from '@conote/contracts';
import { AppError } from '../../middleware/errorHandler.js';

type Metadata = { pageId: string; workspaceId: string; userId: string; mime: Attachment['mime'] };
export interface StorageProvider {
  put(data: Buffer, metadata: Metadata): Promise<Attachment>;
  get(id: string, workspaceId: string): Promise<{ mime: Attachment['mime']; stream: Readable }>;
}
const mib = 1024 * 1024;
export function detectMime(data: Buffer): Attachment['mime'] {
  if (!Buffer.isBuffer(data) || !data.length || data.length > 5 * mib)
    throw new AppError('Choose a file up to 5 MB', 413, 'INVALID_SIZE');
  const starts = (hex: string) => data.subarray(0, hex.length / 2).equals(Buffer.from(hex, 'hex'));
  if (starts('89504e470d0a1a0a') && data.length >= 33 && data.toString('latin1', 12, 16) === 'IHDR')
    return 'image/png';
  if (starts('ffd8ff') && data.subarray(-2).toString('hex') === 'ffd9') return 'image/jpeg';
  if (/^GIF8[79]a/.test(data.toString('latin1', 0, 6)) && data.length >= 13) return 'image/gif';
  if (starts('52494646') && data.toString('latin1', 8, 15) === 'WEBPVP8') return 'image/webp';
  if (starts('255044462d') && data.subarray(-1024).includes('%%EOF')) return 'application/pdf';
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(data);
    if (!/[\x00-\x08\x0b\x0c\x0e-\x1f]|<\s*(?:svg|html|script|!doctype|\?xml)\b/i.test(text))
      return 'text/plain';
  } catch {
    /* Reject non-UTF-8 binaries. */
  }
  throw new AppError('Unsupported file format', 415, 'UNSUPPORTED_FILE');
}
function bucket() {
  return new mongoose.mongo.GridFSBucket(mongoose.connection.db!, { bucketName: 'attachments' });
}
async function used(key: string, id: string) {
  const [usage] = await mongoose.connection
    .db!.collection('attachments.files')
    .aggregate([
      { $match: { ['metadata.' + key]: id } },
      { $group: { _id: null, size: { $sum: '$length' } } }
    ])
    .toArray();
  return Number(usage?.size ?? 0);
}
// Serialize quota checks and writes on the single API instance.
let pending = Promise.resolve();
export const storage: StorageProvider = {
  put(data, metadata) {
    const result = pending.then(async () => {
      if (
        (await used('userId', metadata.userId)) + data.length > 25 * mib ||
        (await used('workspaceId', metadata.workspaceId)) + data.length > 100 * mib
      )
        throw new AppError('Attachment quota exceeded', 413, 'QUOTA_EXCEEDED');
      const upload = bucket().openUploadStream('attachment', { metadata });
      try {
        await pipeline(Readable.from([data]), upload);
      } catch (error) {
        await upload.abort().catch(() => undefined);
        throw error;
      }
      return { id: String(upload.id), mime: metadata.mime, size: data.length };
    });
    pending = result.then(
      () => undefined,
      () => undefined
    );
    return result;
  },
  async get(id, workspaceId) {
    const files = bucket(),
      _id = new mongoose.Types.ObjectId(id);
    const file = await files.find({ _id, 'metadata.workspaceId': workspaceId }).next();
    if (!file) throw new AppError('Attachment not found', 404, 'FILE_NOT_FOUND');
    return { mime: file.metadata!.mime as Attachment['mime'], stream: files.openDownloadStream(_id) };
  }
};
