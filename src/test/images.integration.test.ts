import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { MongoMemoryServer } from "mongodb-memory-server";
import mongoose from "mongoose";
import { NextRequest } from "next/server";

import { GET as getProductImage } from "@/app/api/images/[id]/[imageId]/route";
import { GET as getTaxonomyImageRoute } from "@/app/api/taxonomy-images/[kind]/[id]/route";
import { connectDB } from "@/lib/db";
import { ProductImage } from "@/models/ProductImage";
import { TaxonomyImage } from "@/models/TaxonomyImage";

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

/**
 * Regression tests for the image-serving routes.
 *
 * The routes query with `.lean()`, which returns BSON `Binary` wrappers for
 * Buffer fields under Mongoose 9. `new Uint8Array(binary)` produced a
 * zero-byte response (and made `next/image` answer 400), so these tests
 * assert the actual HTTP bytes, not just the metadata URL.
 */
let mongod: MongoMemoryServer | null = null;

const PRODUCT_BYTES = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4, 5, 6, 7, 8,
]);
const TAXONOMY_BYTES = Buffer.from([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 9, 8, 7, 6,
]);

beforeAll(async () => {
  if (process.env.TEST_MONGODB_URI) {
    process.env.MONGODB_URI = process.env.TEST_MONGODB_URI;
  } else {
    mongod = await MongoMemoryServer.create();
    process.env.MONGODB_URI = mongod.getUri("shopszoo_test");
  }

  await connectDB();

  const dbName = mongoose.connection.name;
  if (!/test/i.test(dbName)) {
    throw new Error(
      `Refusing to run tests against non-test database "${dbName}" — set TEST_MONGODB_URI to a *test* database.`,
    );
  }

  await Promise.all([
    ProductImage.deleteMany({}),
    TaxonomyImage.deleteMany({}),
  ]);
});

afterAll(async () => {
  await mongoose.disconnect().catch(() => undefined);
  if (mongod) await mongod.stop().catch(() => undefined);

  delete (globalThis as Record<string, unknown>)[
    "__shopszoo_mongodb_connection__"
  ];
});

describe("GET /api/images/[id]/[imageId]", () => {
  it("serves the real stored bytes from a lean-document query", async () => {
    const productId = new mongoose.Types.ObjectId();
    const image = await ProductImage.create({
      product: productId,
      alt: "Sample",
      contentType: "image/png",
      width: 2,
      height: 2,
      data: PRODUCT_BYTES,
      sizeBytes: PRODUCT_BYTES.byteLength,
    });

    const res = await getProductImage(
      new NextRequest(`http://localhost/api/images/${productId}/${image._id}`),
      {
        params: Promise.resolve({
          id: productId.toString(),
          imageId: image._id.toString(),
        }),
      },
    );

    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/png");
    expect(res.headers.get("content-length")).toBe(String(PRODUCT_BYTES.byteLength));
    expect(res.headers.get("cache-control")).toContain("immutable");
    expect(Buffer.from(await res.arrayBuffer())).toEqual(PRODUCT_BYTES);
  });

  it("answers 404 for a missing image", async () => {
    const productId = new mongoose.Types.ObjectId();
    const imageId = new mongoose.Types.ObjectId();

    const res = await getProductImage(
      new NextRequest(`http://localhost/api/images/${productId}/${imageId}`),
      {
        params: Promise.resolve({
          id: productId.toString(),
          imageId: imageId.toString(),
        }),
      },
    );

    expect(res.status).toBe(404);
    const body = (await res.json()) as { success: boolean; error: { code: string } };
    expect(body.success).toBe(false);
    expect(body.error.code).toBe("NOT_FOUND");
  });
});

describe("GET /api/taxonomy-images/[kind]/[id]", () => {
  it("serves taxonomy image bytes from the taxonomy service query", async () => {
    const ownerId = new mongoose.Types.ObjectId();
    const image = await TaxonomyImage.create({
      kind: "category",
      owner: ownerId,
      alt: "Category cover",
      contentType: "image/jpeg",
      width: 4,
      height: 4,
      data: TAXONOMY_BYTES,
      sizeBytes: TAXONOMY_BYTES.byteLength,
    });

    const res = await getTaxonomyImageRoute(
      new NextRequest(`http://localhost/api/taxonomy-images/category/${image._id}`),
      {
        params: Promise.resolve({
          kind: "category",
          id: image._id.toString(),
        }),
      },
    );

    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/jpeg");
    expect(res.headers.get("content-length")).toBe(String(TAXONOMY_BYTES.byteLength));
    expect(Buffer.from(await res.arrayBuffer())).toEqual(TAXONOMY_BYTES);
  });

  it("answers 404 for an unknown image id", async () => {
    const imageId = new mongoose.Types.ObjectId();

    const res = await getTaxonomyImageRoute(
      new NextRequest(`http://localhost/api/taxonomy-images/brand/${imageId}`),
      {
        params: Promise.resolve({ kind: "brand", id: imageId.toString() }),
      },
    );

    expect(res.status).toBe(404);
  });
});
