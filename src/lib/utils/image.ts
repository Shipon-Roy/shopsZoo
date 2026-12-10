/**
 * Image upload validation — pure, dependency-free.
 *
 * Uploads are stored as raw Buffers in MongoDB (Cloudinary is excluded by
 * design), so the server must verify what a file *actually* is instead of
 * trusting the client's `Content-Type` or file extension:
 *
 *  1. magic bytes identify the real format;
 *  2. the declared MIME type / extension must agree with those bytes;
 *  3. pixel dimensions are parsed from the binary itself (needed by the
 *     ProductImage schema and for aspect-ratio aware rendering).
 *
 * Everything here is a pure function over a Buffer so it can be unit tested
 * without a database or an HTTP request.
 */

import { IMAGE_UPLOAD } from "@/config/constants";

export type ImageContentType = (typeof IMAGE_UPLOAD.ALLOWED_MIME_TYPES)[number];

export interface ImageInfo {
  contentType: ImageContentType;
  width: number;
  height: number;
}

export type ImageValidation =
  | { ok: true; info: ImageInfo }
  | { ok: false; reason: string };

const MIN_BYTES = 16;
const MAX_DIMENSION = 10_000; // mirrors the ProductImage schema limits

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

const EXTENSION_FOR_TYPE: Record<ImageContentType, readonly string[]> = {
  "image/jpeg": [".jpg", ".jpeg"],
  "image/png": [".png"],
  "image/webp": [".webp"],
  "image/gif": [".gif"],
};

function startsWith(buffer: Buffer, bytes: number[], offset = 0): boolean {
  if (buffer.length < offset + bytes.length) return false;
  return bytes.every((byte, index) => buffer[offset + index] === byte);
}

function asciiAt(buffer: Buffer, offset: number, text: string): boolean {
  if (buffer.length < offset + text.length) return false;
  return buffer.subarray(offset, offset + text.length).toString("latin1") === text;
}

/** Identifies the real image format from its magic bytes, or `null`. */
export function sniffImageType(buffer: Buffer): ImageContentType | null {
  if (buffer.length < MIN_BYTES) return null;

  if (startsWith(buffer, PNG_SIGNATURE)) return "image/png";
  // JPEG: SOI + first marker byte.
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return "image/jpeg";
  }
  if (asciiAt(buffer, 0, "GIF8")) return "image/gif";
  if (asciiAt(buffer, 0, "RIFF") && asciiAt(buffer, 8, "WEBP")) return "image/webp";

  return null;
}

/**
 * Reads width/height from the binary for a known format.
 * Returns `null` when the buffer is truncated or the header is malformed.
 */
export function readImageDimensions(
  buffer: Buffer,
  type: ImageContentType,
): { width: number; height: number } | null {
  try {
    switch (type) {
      case "image/png":
        return readPngDimensions(buffer);
      case "image/jpeg":
        return readJpegDimensions(buffer);
      case "image/gif":
        return readGifDimensions(buffer);
      case "image/webp":
        return readWebpDimensions(buffer);
    }
  } catch {
    return null;
  }
}

function readPngDimensions(buffer: Buffer): { width: number; height: number } | null {
  // Signature(8) + length(4) + "IHDR"(4) + width(4) + height(4)
  if (buffer.length < 24 || !asciiAt(buffer, 12, "IHDR")) return null;
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}

function readJpegDimensions(buffer: Buffer): { width: number; height: number } | null {
  // Walk the marker segments until a Start-Of-Frame carries the size.
  let offset = 2;
  while (offset + 9 < buffer.length) {
    if (buffer[offset] !== 0xff) {
      offset += 1; // resynchronise on stuffed/invalid bytes
      continue;
    }

    const marker = buffer[offset + 1];

    // Standalone markers (SOI/EOI/RSTn/TEM) carry no payload.
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd9)) {
      offset += 2;
      continue;
    }

    const length = buffer.readUInt16BE(offset + 2);
    if (length < 2) return null;

    const isSof =
      marker >= 0xc0 &&
      marker <= 0xcf &&
      marker !== 0xc4 && // DHT
      marker !== 0xc8 && // JPG extension
      marker !== 0xcc; // DAC

    if (isSof) {
      // [len(2)][precision(1)][height(2)][width(2)]
      return {
        height: buffer.readUInt16BE(offset + 5),
        width: buffer.readUInt16BE(offset + 7),
      };
    }

    offset += 2 + length;
  }

  return null;
}

function readGifDimensions(buffer: Buffer): { width: number; height: number } | null {
  if (buffer.length < 10) return null;
  return { width: buffer.readUInt16LE(6), height: buffer.readUInt16LE(8) };
}

function readWebpDimensions(buffer: Buffer): { width: number; height: number } | null {
  if (buffer.length < 30) return null;

  const chunk = buffer.subarray(12, 16).toString("latin1");

  if (chunk === "VP8 ") {
    // [frame tag(3)][sync 9d 01 2a(3)][width 14b(2)][height 14b(2)]
    if (buffer[23] !== 0x9d || buffer[24] !== 0x01 || buffer[25] !== 0x2a) return null;
    return {
      width: buffer.readUInt16LE(26) & 0x3fff,
      height: buffer.readUInt16LE(28) & 0x3fff,
    };
  }

  if (chunk === "VP8L") {
    if (buffer[20] !== 0x2f) return null; // lossless signature
    const packed = buffer.readUInt32LE(21);
    return {
      width: (packed & 0x3fff) + 1,
      height: ((packed >>> 14) & 0x3fff) + 1,
    };
  }

  if (chunk === "VP8X") {
    // [flags(1)][reserved(3)][canvas W-1 (3)][canvas H-1 (3)]
    const width = buffer.readUIntLE(24, 3) + 1;
    const height = buffer.readUIntLE(27, 3) + 1;
    return { width, height };
  }

  return null;
}

/**
 * Full validation for an uploaded image.
 *
 * @param buffer      raw file bytes
 * @param declaredMime the multipart `Content-Type` (may be absent)
 * @param fileName    original file name (used for the extension check)
 */
export function validateImageBuffer(
  buffer: Buffer,
  declaredMime?: string | null,
  fileName?: string | null,
): ImageValidation {
  if (buffer.length === 0) {
    return { ok: false, reason: "The file is empty" };
  }
  if (buffer.length > IMAGE_UPLOAD.MAX_SIZE_BYTES) {
    const maxMb = IMAGE_UPLOAD.MAX_SIZE_BYTES / (1024 * 1024);
    return { ok: false, reason: `Image must be ${maxMb} MB or smaller` };
  }

  const contentType = sniffImageType(buffer);
  if (!contentType) {
    return { ok: false, reason: "Unsupported image format — use JPEG, PNG, WebP or GIF" };
  }

  // The client's declared type must not contradict the actual bytes.
  if (declaredMime && declaredMime.split(";")[0].trim().toLowerCase() !== contentType) {
    return { ok: false, reason: `File content does not match its declared type (${declaredMime})` };
  }

  const extension = fileName?.match(/\.[a-z0-9]+$/i)?.[0]?.toLowerCase();
  if (extension && !EXTENSION_FOR_TYPE[contentType].includes(extension)) {
    return { ok: false, reason: `File extension ${extension} does not match ${contentType}` };
  }

  const dimensions = readImageDimensions(buffer, contentType);
  if (!dimensions || dimensions.width < 1 || dimensions.height < 1) {
    return { ok: false, reason: "Could not read image dimensions — the file may be corrupt" };
  }
  if (dimensions.width > MAX_DIMENSION || dimensions.height > MAX_DIMENSION) {
    return {
      ok: false,
      reason: `Image dimensions must be ${MAX_DIMENSION}px or less on each side`,
    };
  }

  return { ok: true, info: { contentType, ...dimensions } };
}
