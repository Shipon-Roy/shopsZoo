import { describe, expect, it } from "vitest";

import {
  readImageDimensions,
  sniffImageType,
  validateImageBuffer,
} from "@/lib/utils/image";

/**
 * Phase 4 upload validation tests.
 *
 * Every fixture below is hand-built from the real byte layout of its
 * format (magic bytes + header), so the parser is exercised exactly the
 * way it will be on an uploaded file — no fixtures on disk, no dependencies.
 */

/* ------------------------------------------------------------------ */
/* Fixture builders                                                     */
/* ------------------------------------------------------------------ */

/** Signature(8) + length(4) + "IHDR"(4) + width(4) + height(4). */
function makePng(width: number, height: number): Buffer {
  const buffer = Buffer.alloc(24);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buffer, 0);
  buffer.writeUInt32BE(13, 8); // IHDR chunk length
  buffer.write("IHDR", 12, "latin1");
  buffer.writeUInt32BE(width, 16);
  buffer.writeUInt32BE(height, 20);
  return buffer;
}

/**
 * SOI + an APP0 segment (which the marker walk must skip) + SOF0
 * carrying the frame size at `[precision][height][width]`.
 */
function makeJpeg(width: number, height: number): Buffer {
  const buffer = Buffer.alloc(32);
  let offset = 0;

  buffer[offset++] = 0xff;
  buffer[offset++] = 0xd8; // SOI
  buffer[offset++] = 0xff;
  buffer[offset++] = 0xe0; // APP0
  buffer.writeUInt16BE(16, offset); // segment length (payload + its 2 bytes)
  offset += 2 + 14; // skip the payload → next marker at 20

  buffer[offset++] = 0xff;
  buffer[offset++] = 0xc0; // SOF0
  buffer.writeUInt16BE(17, offset);
  offset += 2;
  buffer[offset++] = 8; // precision
  buffer.writeUInt16BE(height, offset);
  offset += 2;
  buffer.writeUInt16BE(width, offset);

  return buffer;
}

/** JPEG with no Start-Of-Frame segment — dimensions unreadable. */
function makeTruncatedJpeg(): Buffer {
  const buffer = Buffer.alloc(16);
  buffer[0] = 0xff;
  buffer[1] = 0xd8;
  buffer[2] = 0xff;
  buffer[3] = 0xd9; // EOI straight after SOI
  return buffer;
}

function makeGif(width: number, height: number): Buffer {
  const buffer = Buffer.alloc(16);
  buffer.write("GIF89a", 0, "latin1");
  buffer.writeUInt16LE(width, 6);
  buffer.writeUInt16LE(height, 8);
  return buffer;
}

/** RIFF/WEBP container wrapping a lossy (VP8) frame. */
function makeWebpLossy(width: number, height: number): Buffer {
  const buffer = Buffer.alloc(30);
  buffer.write("RIFF", 0, "latin1");
  buffer.writeUInt32LE(22, 4);
  buffer.write("WEBP", 8, "latin1");
  buffer.write("VP8 ", 12, "latin1");
  buffer.writeUInt32LE(10, 16);
  buffer[23] = 0x9d; // start code
  buffer[24] = 0x01;
  buffer[25] = 0x2a;
  buffer.writeUInt16LE(width, 26);
  buffer.writeUInt16LE(height, 28);
  return buffer;
}

/** RIFF/WEBP wrapping a lossless (VP8L) stream: 14-bit dims, +1 biased. */
function makeWebpLossless(width: number, height: number): Buffer {
  const buffer = Buffer.alloc(30);
  buffer.write("RIFF", 0, "latin1");
  buffer.writeUInt32LE(22, 4);
  buffer.write("WEBP", 8, "latin1");
  buffer.write("VP8L", 12, "latin1");
  buffer.writeUInt32LE(10, 16);
  buffer[20] = 0x2f; // lossless signature
  buffer.writeUInt32LE(((width - 1) | ((height - 1) << 14)) >>> 0, 21);
  return buffer;
}

/** RIFF/WEBP with an extended (VP8X) canvas header: 24-bit dims, -1 biased. */
function makeWebpExtended(width: number, height: number): Buffer {
  const buffer = Buffer.alloc(30);
  buffer.write("RIFF", 0, "latin1");
  buffer.writeUInt32LE(22, 4);
  buffer.write("WEBP", 8, "latin1");
  buffer.write("VP8X", 12, "latin1");
  buffer.writeUInt32LE(10, 16);
  buffer.writeUIntLE(width - 1, 24, 3);
  buffer.writeUIntLE(height - 1, 27, 3);
  return buffer;
}

/* ------------------------------------------------------------------ */
/* sniffImageType                                                       */
/* ------------------------------------------------------------------ */

describe("sniffImageType", () => {
  it("identifies each supported format from its magic bytes", () => {
    expect(sniffImageType(makePng(1, 1))).toBe("image/png");
    expect(sniffImageType(makeJpeg(1, 1))).toBe("image/jpeg");
    expect(sniffImageType(makeGif(1, 1))).toBe("image/gif");
    expect(sniffImageType(makeWebpLossy(1, 1))).toBe("image/webp");
    expect(sniffImageType(makeWebpLossless(1, 1))).toBe("image/webp");
    expect(sniffImageType(makeWebpExtended(1, 1))).toBe("image/webp");
  });

  it("returns null for unknown content", () => {
    expect(sniffImageType(Buffer.from("BM-and-some-bmp-bytes-here"))).toBeNull();
    expect(sniffImageType(Buffer.from("%PDF-1.7 fake pdf payload!!"))).toBeNull();
    expect(sniffImageType(Buffer.alloc(64))).toBeNull();
  });

  it("returns null for buffers shorter than the minimum header size", () => {
    expect(sniffImageType(makePng(1, 1).subarray(0, 8))).toBeNull();
    expect(sniffImageType(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))).toBeNull();
  });

  it("does not mistake a RIFF container without WEBP for WebP", () => {
    const riffWav = Buffer.alloc(32);
    riffWav.write("RIFF", 0, "latin1");
    riffWav.write("WAVE", 8, "latin1");
    expect(sniffImageType(riffWav)).toBeNull();
  });
});

/* ------------------------------------------------------------------ */
/* readImageDimensions                                                  */
/* ------------------------------------------------------------------ */

describe("readImageDimensions", () => {
  it("reads PNG dimensions from IHDR", () => {
    expect(readImageDimensions(makePng(1280, 720), "image/png")).toEqual({
      width: 1280,
      height: 720,
    });
  });

  it("reads JPEG dimensions from the SOF0 segment", () => {
    expect(readImageDimensions(makeJpeg(640, 480), "image/jpeg")).toEqual({
      width: 640,
      height: 480,
    });
  });

  it("returns null for a JPEG without a Start-Of-Frame segment", () => {
    expect(readImageDimensions(makeTruncatedJpeg(), "image/jpeg")).toBeNull();
  });

  it("reads GIF logical-screen dimensions", () => {
    expect(readImageDimensions(makeGif(320, 240), "image/gif")).toEqual({
      width: 320,
      height: 240,
    });
  });

  it("reads all three WebP chunk variants", () => {
    expect(readImageDimensions(makeWebpLossy(640, 480), "image/webp")).toEqual({
      width: 640,
      height: 480,
    });
    expect(readImageDimensions(makeWebpLossless(100, 50), "image/webp")).toEqual({
      width: 100,
      height: 50,
    });
    expect(readImageDimensions(makeWebpExtended(800, 600), "image/webp")).toEqual({
      width: 800,
      height: 600,
    });
  });

  it("returns null when the buffer does not match the declared type", () => {
    // The PNG and WebP readers validate their own headers. The GIF reader
    // deliberately trusts its caller: in the real flow `sniffImageType()`
    // has already verified the magic bytes, so a type mismatch can only be
    // manufactured by calling this function directly.
    expect(readImageDimensions(makeGif(10, 10), "image/png")).toBeNull();
    expect(readImageDimensions(makeWebpLossy(10, 10), "image/png")).toBeNull();
    expect(readImageDimensions(makePng(10, 10), "image/webp")).toBeNull();
  });

  it("returns null for a WebP frame with a broken start code", () => {
    const broken = makeWebpLossy(640, 480);
    broken[23] = 0x00;
    expect(readImageDimensions(broken, "image/webp")).toBeNull();
  });
});

/* ------------------------------------------------------------------ */
/* validateImageBuffer                                                  */
/* ------------------------------------------------------------------ */

describe("validateImageBuffer — accepted uploads", () => {
  it("accepts a well-formed PNG and reports its dimensions", () => {
    const result = validateImageBuffer(makePng(1200, 900), "image/png", "photo.png");

    expect(result).toEqual({
      ok: true,
      info: { contentType: "image/png", width: 1200, height: 900 },
    });
  });

  it("accepts JPEG, GIF and WebP uploads", () => {
    expect(
      validateImageBuffer(makeJpeg(640, 480), "image/jpeg", "photo.JPEG"),
    ).toMatchObject({ ok: true, info: { contentType: "image/jpeg" } });

    expect(validateImageBuffer(makeGif(64, 64), null, "anim.gif")).toMatchObject({
      ok: true,
      info: { contentType: "image/gif", width: 64, height: 64 },
    });

    expect(
      validateImageBuffer(makeWebpLossless(200, 100), "image/webp", "pic.webp"),
    ).toMatchObject({ ok: true, info: { contentType: "image/webp" } });
  });

  it("tolerates MIME parameters and case in the declared type", () => {
    const result = validateImageBuffer(makePng(10, 10), "image/png; charset=binary", "a.png");
    expect(result.ok).toBe(true);

    const upper = validateImageBuffer(makePng(10, 10), "IMAGE/PNG", "a.png");
    expect(upper.ok).toBe(true);
  });

  it("skips the extension check when no file name is given", () => {
    expect(validateImageBuffer(makePng(10, 10), "image/png", null).ok).toBe(true);
    expect(validateImageBuffer(makePng(10, 10)).ok).toBe(true);
  });
});

describe("validateImageBuffer — rejected uploads", () => {
  it("rejects an empty file", () => {
    expect(validateImageBuffer(Buffer.alloc(0))).toEqual({
      ok: false,
      reason: "The file is empty",
    });
  });

  it("rejects a file above the size cap before sniffing it", () => {
    const oversized = Buffer.alloc(2 * 1024 * 1024 + 1, 0x41);
    const result = validateImageBuffer(oversized, "image/png", "huge.png");

    expect(result).toEqual({ ok: false, reason: "Image must be 2 MB or smaller" });
  });

  it("rejects content that is not one of the supported formats", () => {
    const result = validateImageBuffer(
      Buffer.from("<html><body>definitely not an image</body></html>"),
      "image/png",
      "fake.png",
    );

    expect(result).toEqual({
      ok: false,
      reason: "Unsupported image format — use JPEG, PNG, WebP or GIF",
    });
  });

  it("rejects a declared MIME type that contradicts the bytes", () => {
    const result = validateImageBuffer(makePng(10, 10), "image/jpeg", "photo.png");

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toContain("does not match its declared type");
  });

  it("rejects an extension that contradicts the bytes", () => {
    const result = validateImageBuffer(makePng(10, 10), "image/png", "photo.jpg");

    expect(result).toEqual({
      ok: false,
      reason: "File extension .jpg does not match image/png",
    });
  });

  it("rejects a file whose dimensions cannot be read", () => {
    const result = validateImageBuffer(makeTruncatedJpeg(), "image/jpeg", "broken.jpg");

    expect(result).toEqual({
      ok: false,
      reason: "Could not read image dimensions — the file may be corrupt",
    });
  });

  it("rejects a PNG whose IHDR declares a zero dimension", () => {
    const result = validateImageBuffer(makePng(0, 500), "image/png", "zero.png");

    expect(result).toEqual({
      ok: false,
      reason: "Could not read image dimensions — the file may be corrupt",
    });
  });

  it("rejects dimensions beyond the per-side limit", () => {
    const result = validateImageBuffer(makePng(20_000, 10), "image/png", "huge.png");

    expect(result).toEqual({
      ok: false,
      reason: "Image dimensions must be 10000px or less on each side",
    });
  });
});
