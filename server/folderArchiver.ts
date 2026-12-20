import fs from 'node:fs';
import path from 'node:path';

export interface FolderTarEntry {
  relativePath: string;
  diskPath: string;
  size: number;
}

/**
 * Sanitizes a folder-relative file path so it never escapes the archive root or uses unsafe segments.
 */
export function sanitizeArchiveRelativePath(rawPath: string, fallbackName: string): string {
  const normalized = rawPath
    .replace(/\\/g, '/')
    .split('/')
    .map((seg) => seg.trim())
    .filter((seg) => seg.length > 0 && seg !== '.' && seg !== '..')
    .map((seg) => seg.replace(/[^a-zA-Z0-9._\-\s()]/g, '_'));

  if (normalized.length === 0) {
    return path.basename(fallbackName).replace(/[^a-zA-Z0-9._-]/g, '_') || 'photo.bin';
  }
  return normalized.join('/').slice(0, 99);
}

function createUstarHeader(entryName: string, fileSize: number, mtimeSec: number): Buffer {
  const header = Buffer.alloc(512, 0);

  // Split path into prefix (155) + name (100) if needed
  let name = entryName;
  let prefix = '';
  if (Buffer.byteLength(entryName, 'utf8') > 99) {
    const base = path.posix.basename(entryName).slice(0, 99);
    const dir = path.posix.dirname(entryName);
    name = base;
    prefix = dir === '.' ? '' : dir.slice(0, 154);
  }

  header.write(name, 0, 100, 'utf8');
  header.write('0000644\0', 100, 8, 'ascii'); // mode
  header.write('0000000\0', 108, 8, 'ascii'); // uid
  header.write('0000000\0', 116, 8, 'ascii'); // gid
  header.write(`${fileSize.toString(8).padStart(11, '0')}\0`, 124, 12, 'ascii'); // size
  header.write(`${mtimeSec.toString(8).padStart(11, '0')}\0`, 136, 12, 'ascii'); // mtime
  header.fill(0x20, 148, 156); // checksum placeholder spaces
  header.write('0', 156, 1, 'ascii'); // regular file flag
  header.write('ustar\0', 257, 6, 'ascii'); // USTAR magic
  header.write('00', 263, 2, 'ascii'); // USTAR version
  header.write('backsynck', 265, 32, 'ascii');
  if (prefix) {
    header.write(prefix, 345, 155, 'utf8');
  }

  let checksum = 0;
  for (let i = 0; i < 512; i++) {
    checksum += header[i];
  }
  header.write(`${checksum.toString(8).padStart(6, '0')}\0 `, 148, 8, 'ascii');
  return header;
}

/**
 * Packs a list of staged folder files into a single solid POSIX USTAR .tar Buffer
 * ready for folder-level solid Gzip compression + AES-256-GCM encryption.
 */
export function buildSolidFolderTar(entries: FolderTarEntry[]): Buffer {
  const chunks: Buffer[] = [];
  const nowSec = Math.floor(Date.now() / 1000);

  for (const entry of entries) {
    const fileBuf = fs.readFileSync(entry.diskPath);
    const header = createUstarHeader(entry.relativePath, fileBuf.length, nowSec);
    chunks.push(header, fileBuf);
    const remainder = fileBuf.length % 512;
    if (remainder !== 0) {
      chunks.push(Buffer.alloc(512 - remainder, 0));
    }
  }

  // Two 512-byte zero blocks mark end-of-archive in POSIX tar
  chunks.push(Buffer.alloc(1024, 0));
  return Buffer.concat(chunks);
}

/**
 * Extracts a single file by relativePath from a decrypted POSIX USTAR .tar Buffer.
 */
export function extractFileFromTar(tarBuffer: Buffer, targetRelativePath: string): Buffer | null {
  let offset = 0;
  while (offset + 512 <= tarBuffer.length) {
    const header = tarBuffer.subarray(offset, offset + 512);
    // Check for empty end-of-archive block
    if (header.every((b) => b === 0)) break;

    const rawName = header.subarray(0, 100).toString('utf8').replace(/\0.*$/, '');
    const rawPrefix = header.subarray(345, 500).toString('utf8').replace(/\0.*$/, '');
    const fullName = rawPrefix ? `${rawPrefix}/${rawName}` : rawName;
    const sizeStr = header.subarray(124, 136).toString('ascii').replace(/\0.*$/, '').trim();
    const size = parseInt(sizeStr, 8) || 0;

    const dataStart = offset + 512;
    const dataEnd = dataStart + size;
    if (dataEnd > tarBuffer.length) break;

    if (fullName === targetRelativePath) {
      return Buffer.from(tarBuffer.subarray(dataStart, dataEnd));
    }

    const paddedSize = Math.ceil(size / 512) * 512;
    offset = dataStart + paddedSize;
  }
  return null;
}
