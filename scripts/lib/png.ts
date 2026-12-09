import { deflateSync } from "node:zlib";

/**
 * Minimal dependency-free PNG encoder used by the catalogue seed script.
 *
 * Product images live in MongoDB (no Cloudinary), and a fresh database needs
 * *something* real to render — so the seed generates genuine PNG binaries
 * (gradient + soft accent shape) instead of hot-linking external images or
 * shipping fake `<img>` placeholders in the UI.
 *
 * Only 8-bit RGBA, non-interlaced PNGs are produced, which every browser and
 * the `next/image` optimizer accept.
 */

type RGB = readonly [number, number, number];

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** Standard CRC-32 table (polynomial 0xEDB88320). */
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buffer: Buffer): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buffer.length; i++) {
    crc = CRC_TABLE[(crc ^ buffer[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);

  const typeBuffer = Buffer.from(type, "ascii");
  const crcBuffer = Buffer.alloc(4);
  crcBuffer.writeUInt32BE(crc32(Buffer.concat([typeBuffer, data])), 0);

  return Buffer.concat([length, typeBuffer, data, crcBuffer]);
}

export interface PlaceholderImageOptions {
  width: number;
  height: number;
  /** Gradient start colour (top). */
  from: RGB;
  /** Gradient end colour (bottom). */
  to: RGB;
  /** Accent shape colour, blended softly over the gradient. */
  accent: RGB;
  /** Any number — shifts the accent shape so images differ deterministically. */
  seed: number;
}

/**
 * Renders a deterministic placeholder image.
 *
 * The output is byte-identical for identical options, so re-running the seed
 * never churns images it has already stored.
 */
export function generatePlaceholderPng(options: PlaceholderImageOptions): Buffer {
  const { width, height, from, to, accent, seed } = options;

  // One scanline = filter byte + RGBA pixels.
  const raw = Buffer.alloc((width * 4 + 1) * height);

  // Deterministic accent placement derived from the seed.
  const cx = width * (0.3 + ((seed * 37) % 40) / 100);
  const cy = height * (0.3 + ((seed * 53) % 40) / 100);
  const radius = Math.min(width, height) * (0.3 + ((seed * 17) % 15) / 100);

  let offset = 0;

  for (let y = 0; y < height; y++) {
    raw[offset++] = 0; // PNG filter: none

    const t = height === 1 ? 0 : y / (height - 1);
    const gradR = from[0] + (to[0] - from[0]) * t;
    const gradG = from[1] + (to[1] - from[1]) * t;
    const gradB = from[2] + (to[2] - from[2]) * t;

    for (let x = 0; x < width; x++) {
      let r = gradR;
      let g = gradG;
      let b = gradB;

      const distance = Math.hypot(x - cx, y - cy);
      if (distance < radius) {
        // Soft-edged disc: opaque at the centre, fading to nothing at the rim.
        const falloff = 1 - distance / radius;
        const alpha = 0.35 * falloff * falloff;
        r += (accent[0] - r) * alpha;
        g += (accent[1] - g) * alpha;
        b += (accent[2] - b) * alpha;
      }

      raw[offset++] = Math.max(0, Math.min(255, Math.round(r)));
      raw[offset++] = Math.max(0, Math.min(255, Math.round(g)));
      raw[offset++] = Math.max(0, Math.min(255, Math.round(b)));
      raw[offset++] = 255;
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr.writeUInt8(8, 8); // bit depth
  ihdr.writeUInt8(6, 9); // colour type: RGBA
  ihdr.writeUInt8(0, 10); // compression: deflate
  ihdr.writeUInt8(0, 11); // filter method: adaptive
  ihdr.writeUInt8(0, 12); // interlace: none

  return Buffer.concat([
    PNG_SIGNATURE,
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw, { level: 6 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

/** Deterministic 32-bit string hash (FNV-1a) for palette/shape selection. */
export function hashString(input: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}
