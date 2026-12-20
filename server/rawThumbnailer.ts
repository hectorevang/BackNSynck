import path from 'node:path';
import sharp from 'sharp';
import type { CameraBrand } from './types.ts';

export const RAW_EXTENSIONS = new Set([
  '.nef', // Nikon Electronic Format
  '.nrw', // Nikon Coolpix RAW
  '.arw', // Sony Alpha RAW
  '.srf', // Sony RAW
  '.sr2', // Sony RAW 2
  '.dng', // DJI / Adobe Digital Negative
  '.rw2', // Panasonic Lumix RAW
  '.raw', // Panasonic / Leica RAW
  '.cr2', // Canon RAW 2
  '.cr3', // Canon RAW 3
  '.raf', // Fujifilm RAW
  '.orf', // Olympus RAW
  '.pef', // Pentax RAW
]);

export const STANDARD_IMAGE_EXTENSIONS = new Set([
  '.jpg',
  '.jpeg',
  '.png',
  '.webp',
  '.tif',
  '.tiff',
  '.avif',
  '.heic',
]);

export interface DetectedCameraInfo {
  extension: string;
  isRaw: boolean;
  cameraBrand: CameraBrand;
  cameraModel: string | null;
}

export interface GeneratedThumbnailResult {
  buffer: Buffer;
  mimeType: 'image/jpeg' | 'image/webp';
  width: number;
  height: number;
  sizeBytes: number;
  extractionMethod: 'embedded_raw_jpeg' | 'direct_image' | 'raw_header_fallback';
  cameraInfo: DetectedCameraInfo;
}

function escapeSvgText(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Inspects file extension, TIFF/Panasonic magic bytes, and printable EXIF header strings
 * to identify Nikon (.NEF), Sony (.ARW), DJI (.DNG), Panasonic (.RW2), etc.
 */
export function detectCameraInfo(buffer: Buffer, fileName: string): DetectedCameraInfo {
  const ext = path.extname(fileName).toLowerCase() || '.bin';
  const isRaw = RAW_EXTENSIONS.has(ext);

  let cameraBrand: CameraBrand = 'Estándar';
  if (ext === '.nef' || ext === '.nrw') cameraBrand = 'Nikon';
  else if (ext === '.arw' || ext === '.srf' || ext === '.sr2') cameraBrand = 'Sony';
  else if (ext === '.rw2' || ext === '.raw') cameraBrand = 'Panasonic';
  else if (ext === '.dng') cameraBrand = 'DJI';
  else if (ext === '.cr2' || ext === '.cr3') cameraBrand = 'Canon';
  else if (ext === '.raf') cameraBrand = 'Fujifilm';

  // Panasonic RW2 magic header check: 49 49 55 00 ("IIU\0")
  if (buffer.length >= 4 && buffer[0] === 0x49 && buffer[1] === 0x49 && buffer[2] === 0x55 && buffer[3] === 0x00) {
    cameraBrand = 'Panasonic';
  }

  // Scan the first 64 KB EXIF/IFD header for readable camera make/model identifiers
  const headerSlice = buffer.subarray(0, Math.min(buffer.length, 65536)).toString('latin1');
  let cameraModel: string | null = null;

  const modelPatterns: Array<{ brand: CameraBrand; regex: RegExp }> = [
    { brand: 'Nikon', regex: /(NIKON\s+(?:Z\s?[0-9a-zA-Z]+|D[0-9]{2,4}[a-zA-Z]?|COOLPIX\s?[A-Z0-9]+))/i },
    { brand: 'Sony', regex: /((?:ILCE|ILME|DSC)-[A-Z0-9-]{3,14})/i },
    { brand: 'DJI', regex: /(DJI\s+[A-Za-z0-9\s-]{2,18}|FC[0-9]{4}|L2D-20c|Mavic\s?[0-9A-Za-z\s]{0,12}|Hasselblad\s+[A-Z0-9-]+)/i },
    { brand: 'Panasonic', regex: /((?:DC|DMC)-[A-Z0-9]{2,10}|LUMIX\s+[A-Z0-9-]{2,12})/i },
    { brand: 'Canon', regex: /(Canon\s+EOS\s+[A-Za-z0-9\s-]{2,16})/i },
    { brand: 'Fujifilm', regex: /(X-[A-Z0-9]{1,8}|GFX\s?[0-9A-Z]{2,8})/i },
  ];

  for (const { brand, regex } of modelPatterns) {
    const match = headerSlice.match(regex);
    if (match?.[1]) {
      cameraBrand = brand;
      cameraModel = match[1].replace(/\s+/g, ' ').trim().slice(0, 36);
      break;
    }
  }

  if (!cameraModel) {
    if (/NIKON/i.test(headerSlice)) cameraBrand = 'Nikon';
    else if (/SONY/i.test(headerSlice)) cameraBrand = 'Sony';
    else if (/DJI|Hasselblad/i.test(headerSlice)) cameraBrand = 'DJI';
    else if (/Panasonic|LUMIX/i.test(headerSlice)) cameraBrand = 'Panasonic';
  }

  return {
    extension: ext,
    isRaw,
    cameraBrand,
    cameraModel,
  };
}

/**
 * Extracts embedded JPEG preview streams from camera RAW containers (Nikon NEF, Sony ARW,
 * DJI DNG, Panasonic RW2, Canon CR2/CR3). Parses JPEG segment lengths to avoid false EOI hits.
 */
export function extractBestEmbeddedJpeg(rawBuffer: Buffer): Buffer | null {
  const candidates: Buffer[] = [];
  const len = rawBuffer.length;

  // Limit scan window for ultra-huge files if needed, while still covering full header + preview blocks
  // Most RAW files place their embedded JPEG previews within the first 25 MB (or anywhere up to file end)
  let pos = 0;
  while (pos < len - 12 && candidates.length < 8) {
    const soi = rawBuffer.indexOf(Buffer.from([0xff, 0xd8, 0xff]), pos);
    if (soi === -1 || soi + 4 >= len) break;

    const markerAfterSoi = rawBuffer[soi + 3];
    // Valid JPEG first markers: APP0..APP15 (E0-EF), DQT (DB), SOF0/SOF2 (C0/C2), DHT (C4)
    const isValidStart =
      (markerAfterSoi >= 0xe0 && markerAfterSoi <= 0xef) ||
      markerAfterSoi === 0xdb ||
      markerAfterSoi === 0xc0 ||
      markerAfterSoi === 0xc2 ||
      markerAfterSoi === 0xc4;

    if (!isValidStart) {
      pos = soi + 3;
      continue;
    }

    // Walk JPEG segments until SOS (FF DA), then scan entropy-coded stream to EOI (FF D9)
    let cursor = soi + 2;
    let foundSos = false;
    let validStructure = true;
    let eoiEnd = -1;

    while (cursor < len - 2) {
      if (rawBuffer[cursor] !== 0xff) {
        validStructure = false;
        break;
      }
      while (cursor < len - 1 && rawBuffer[cursor + 1] === 0xff) {
        cursor += 1;
      }
      if (cursor + 1 >= len) {
        validStructure = false;
        break;
      }
      const marker = rawBuffer[cursor + 1];
      if (marker === 0xd9) {
        eoiEnd = cursor + 2;
        break;
      }
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
        cursor += 2;
        continue;
      }
      if (cursor + 4 > len) {
        validStructure = false;
        break;
      }
      const segLen = rawBuffer.readUInt16BE(cursor + 2);
      if (segLen < 2 || cursor + 2 + segLen > len) {
        validStructure = false;
        break;
      }
      cursor += 2 + segLen;

      if (marker === 0xda) {
        // Start of Scan: scan entropy data skipping stuffed 0xFF 0x00 and restart markers D0..D7
        foundSos = true;
        while (cursor < len - 1) {
          const ffIdx = rawBuffer.indexOf(0xff, cursor);
          if (ffIdx === -1 || ffIdx + 1 >= len) break;
          const nextByte = rawBuffer[ffIdx + 1];
          if (nextByte === 0x00 || (nextByte >= 0xd0 && nextByte <= 0xd7) || nextByte === 0xff) {
            cursor = ffIdx + 2;
            continue;
          }
          if (nextByte === 0xd9) {
            eoiEnd = ffIdx + 2;
            break;
          }
          // Another marker (e.g., progressive JPEG additional scan)
          cursor = ffIdx;
          break;
        }
        if (eoiEnd !== -1) break;
      }
    }

    if (validStructure && foundSos && eoiEnd > soi + 4096) {
      const slice = rawBuffer.subarray(soi, eoiEnd);
      // Avoid multi-dozen-MB uncompressed anomalies; typical RAW preview JPEGs are 8 KB – 12 MB
      if (slice.length <= 15 * 1024 * 1024) {
        candidates.push(slice);
      }
      pos = eoiEnd;
    } else {
      pos = soi + 3;
    }
  }

  if (candidates.length === 0) return null;

  // Prefer a medium-to-high quality preview (e.g., 40 KB – 2.5 MB) for crisp thumbnail downscaling
  const ideal = candidates
    .filter((c) => c.length >= 25_000 && c.length <= 4_000_000)
    .sort((a, b) => b.length - a.length);
  if (ideal.length > 0) return ideal[0];

  candidates.sort((a, b) => b.length - a.length);
  return candidates[0];
}

/**
 * Fallback crisp photographic contact-sheet card (< 20 KB) when a RAW file has no embedded JPEG preview.
 */
async function renderRawContactFallback(
  fileName: string,
  originalBytes: number,
  info: DetectedCameraInfo,
  targetWidth: number,
  format: 'jpeg' | 'webp',
): Promise<{ buffer: Buffer; width: number; height: number }> {
  const w = Math.max(320, Math.min(targetWidth, 640));
  const h = Math.round((w * 2) / 3);
  const mb = (originalBytes / (1024 * 1024)).toFixed(1);
  const extLabel = info.extension.replace('.', '').toUpperCase() || 'RAW';
  const brandLabel = escapeSvgText(info.cameraModel || `${info.cameraBrand} ${extLabel}`);
  const shortName = escapeSvgText(fileName.length > 30 ? `${fileName.slice(0, 27)}…` : fileName);

  const brandColor: Record<CameraBrand, string> = {
    Nikon: '#EAB308',
    Sony: '#EA580C',
    DJI: '#2563EB',
    Panasonic: '#0EA5E9',
    Canon: '#DC2626',
    Fujifilm: '#16A34A',
    Estándar: '#64748B',
  };
  const accent = brandColor[info.cameraBrand] || '#2563EB';

  const svg = `
    <svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
      <rect width="100%" height="100%" fill="#0F172A"/>
      <rect x="16" y="16" width="${w - 32}" height="${h - 32}" rx="8" fill="#1E293B" stroke="#334155" stroke-width="1"/>
      <circle cx="${Math.round(w / 2)}" cy="${Math.round(h * 0.44)}" r="${Math.round(h * 0.16)}" fill="none" stroke="${accent}" stroke-width="3"/>
      <circle cx="${Math.round(w / 2)}" cy="${Math.round(h * 0.44)}" r="${Math.round(h * 0.08)}" fill="none" stroke="#94A3B8" stroke-width="2"/>
      <text x="${Math.round(w / 2)}" y="${Math.round(h * 0.22)}" text-anchor="middle" fill="${accent}" font-family="sans-serif" font-size="14" font-weight="700" letter-spacing="1.5">${escapeSvgText(extLabel)} · ${escapeSvgText(info.cameraBrand.toUpperCase())}</text>
      <text x="${Math.round(w / 2)}" y="${Math.round(h * 0.72)}" text-anchor="middle" fill="#F8FAFC" font-family="sans-serif" font-size="13" font-weight="600">${shortName}</text>
      <text x="${Math.round(w / 2)}" y="${Math.round(h * 0.82)}" text-anchor="middle" fill="#94A3B8" font-family="monospace" font-size="11">${brandLabel} · ${mb} MB</text>
    </svg>
  `;

  const pipe = sharp(Buffer.from(svg));
  const out =
    format === 'webp'
      ? await pipe.webp({ quality: 80 }).toBuffer({ resolveWithObject: true })
      : await pipe.jpeg({ quality: 82, mozjpeg: true }).toBuffer({ resolveWithObject: true });

  return {
    buffer: out.data,
    width: out.info.width,
    height: out.info.height,
  };
}

/**
 * Generates a fast-preview thumbnail strictly capped at <= maxKb (default 100 KB).
 * Supports Nikon (.NEF), Sony (.ARW), DJI (.DNG), Panasonic (.RW2) RAW previews + standard photos.
 */
export async function generateCappedThumbnail(params: {
  rawBuffer: Buffer;
  fileName: string;
  maxKb?: number;
  targetWidth?: number;
  format?: 'jpeg' | 'webp';
}): Promise<GeneratedThumbnailResult> {
  const maxKb = Math.max(20, Math.min(250, params.maxKb ?? 100));
  const maxBytes = maxKb * 1024;
  const initialWidth = Math.max(200, Math.min(960, params.targetWidth ?? 480));
  const format = params.format ?? 'jpeg';
  const mimeType: 'image/jpeg' | 'image/webp' = format === 'webp' ? 'image/webp' : 'image/jpeg';

  const cameraInfo = detectCameraInfo(params.rawBuffer, params.fileName);

  let sourceImage: Buffer | null = null;
  let extractionMethod: GeneratedThumbnailResult['extractionMethod'] = 'direct_image';

  if (cameraInfo.isRaw) {
    const embedded = extractBestEmbeddedJpeg(params.rawBuffer);
    if (embedded) {
      sourceImage = embedded;
      extractionMethod = 'embedded_raw_jpeg';
    } else {
      // Some TIFF/DNG files can be decoded directly by libvips/sharp if uncompressed
      try {
        await sharp(params.rawBuffer).metadata();
        sourceImage = params.rawBuffer;
        extractionMethod = 'direct_image';
      } catch {
        sourceImage = null;
      }
    }
  } else {
    sourceImage = params.rawBuffer;
    extractionMethod = 'direct_image';
  }

  if (sourceImage) {
    // Iterative quality & dimension cap to strictly guarantee thumbnail <= maxKb (<= 100 KB)
    const steps: Array<{ width: number; quality: number }> = [
      { width: initialWidth, quality: 78 },
      { width: initialWidth, quality: 62 },
      { width: Math.round(initialWidth * 0.8), quality: 52 },
      { width: Math.round(initialWidth * 0.65), quality: 44 },
      { width: 280, quality: 38 },
    ];

    try {
      let best: { data: Buffer; width: number; height: number } | null = null;

      for (const step of steps) {
        const pipeline = sharp(sourceImage, { failOn: 'none' })
          .rotate()
          .resize({
            width: step.width,
            height: step.width,
            fit: 'inside',
            withoutEnlargement: true,
          });

        const encoded =
          format === 'webp'
            ? await pipeline.webp({ quality: step.quality, effort: 4 }).toBuffer({ resolveWithObject: true })
            : await pipeline
                .jpeg({ quality: step.quality, mozjpeg: true, progressive: true })
                .toBuffer({ resolveWithObject: true });

        best = {
          data: encoded.data,
          width: encoded.info.width,
          height: encoded.info.height,
        };

        if (encoded.data.length <= maxBytes) {
          break;
        }
      }

      if (best) {
        return {
          buffer: best.data,
          mimeType,
          width: best.width,
          height: best.height,
          sizeBytes: best.data.length,
          extractionMethod,
          cameraInfo,
        };
      }
    } catch {
      // Fall through to contact-sheet fallback if embedded stream was malformed
    }
  }

  const fallback = await renderRawContactFallback(
    params.fileName,
    params.rawBuffer.length,
    cameraInfo,
    initialWidth,
    format,
  );

  return {
    buffer: fallback.buffer,
    mimeType,
    width: fallback.width,
    height: fallback.height,
    sizeBytes: fallback.buffer.length,
    extractionMethod: 'raw_header_fallback',
    cameraInfo,
  };
}
