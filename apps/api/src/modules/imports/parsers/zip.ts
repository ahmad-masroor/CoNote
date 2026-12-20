import { inflateRawSync } from 'node:zlib';
import { AppError } from '../../../middleware/errorHandler.js';

export const ZIP_LIMITS = { entries: 500, entryBytes: 5 * 1024 * 1024, totalBytes: 30 * 1024 * 1024 };

export type ZipEntry = { path: string; read: () => Buffer };
export type ZipArchive = { entries: ZipEntry[]; skipped: { path: string; reason: string }[] };

const invalid = (message: string) => new AppError(message, 400, 'INVALID_IMPORT_FORMAT');

/**
 * Reads the central directory of a ZIP held in memory. Nothing is written to
 * disk, and declared and actual inflated sizes are both bounded.
 */
export function readZip(data: Buffer): ZipArchive {
  let end = -1;
  for (let at = data.length - 22; at >= Math.max(0, data.length - 22 - 0xffff); at--) {
    if (data.readUInt32LE(at) === 0x06054b50) { end = at; break; }
  }
  if (end < 0) throw invalid('The file is not a ZIP archive');
  const count = data.readUInt16LE(end + 10);
  let at = data.readUInt32LE(end + 16);
  if (count === 0xffff || at === 0xffffffff) throw invalid('ZIP64 archives are not supported');
  if (count > ZIP_LIMITS.entries) throw invalid(`The archive holds more than ${ZIP_LIMITS.entries} files`);

  const archive: ZipArchive = { entries: [], skipped: [] };
  let total = 0;
  for (let index = 0; index < count; index++) {
    if (at + 46 > data.length || data.readUInt32LE(at) !== 0x02014b50) throw invalid('The ZIP directory is damaged');
    const flags = data.readUInt16LE(at + 8);
    const method = data.readUInt16LE(at + 10);
    const packed = data.readUInt32LE(at + 20);
    const size = data.readUInt32LE(at + 24);
    const nameLength = data.readUInt16LE(at + 28);
    const local = data.readUInt32LE(at + 42);
    const path = data.toString('utf8', at + 46, at + 46 + nameLength).replace(/\\/g, '/');
    at += 46 + nameLength + data.readUInt16LE(at + 30) + data.readUInt16LE(at + 32);

    if (path.endsWith('/')) continue;
    const skip = (reason: string) => archive.skipped.push({ path, reason });
    if (path.startsWith('/') || /^[a-z]:/i.test(path) || path.split('/').includes('..')) { skip('Unsafe path'); continue; }
    if (path.startsWith('__MACOSX/') || path.split('/').some(part => part.startsWith('.'))) { skip('System file'); continue; }
    if (flags & 1) { skip('Encrypted'); continue; }
    if (method !== 0 && method !== 8) { skip('Unsupported compression'); continue; }
    if (size > ZIP_LIMITS.entryBytes) { skip('Larger than 5 MB'); continue; }
    total += size;
    if (total > ZIP_LIMITS.totalBytes) throw invalid('The archive expands to more than 30 MB');

    archive.entries.push({
      path,
      read: () => {
        if (local + 30 > data.length || data.readUInt32LE(local) !== 0x04034b50) throw invalid('The ZIP entry is damaged');
        const start = local + 30 + data.readUInt16LE(local + 26) + data.readUInt16LE(local + 28);
        const body = data.subarray(start, start + packed);
        // maxOutputLength stops an entry that lies about its size.
        return method === 0 ? body : inflateRawSync(body, { maxOutputLength: Math.max(size, 1) });
      }
    });
  }
  return archive;
}
