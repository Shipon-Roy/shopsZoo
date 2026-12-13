import { Types } from "mongoose";

import type { AuthContext } from "@/lib/auth/guards";
import { connectDB } from "@/lib/db";
import { BadRequestError, NotFoundError } from "@/lib/errors/api-error";
import { validateImageBuffer } from "@/lib/utils/image";
import {
  TaxonomyImage,
  type TaxonomyImageKind,
  type TaxonomyImageSchemaType,
} from "@/models/TaxonomyImage";

import { recordActivity } from "./activity-log.service";

/**
 * Category cover image / brand logo (Phase 13).
 *
 * Mirrors the product-image flow (`product-admin.service.ts`) with one
 * difference: a taxonomy row holds *at most one* image, so an upload
 * replaces whatever was there instead of appending to a gallery. The
 * bytes never leave this module except through
 * `GET /api/taxonomy-images/[kind]/[id]`, which is the only query that
 * selects `data`.
 */

export interface TaxonomyImageDTO {
  id: string;
  /** Public URL served by the taxonomy-image route. */
  url: string;
  alt: string;
  width: number;
  height: number;
}

/** The activity-log module that owns a given image kind. */
function moduleFor(kind: TaxonomyImageKind): "categories" | "brands" {
  return kind === "category" ? "categories" : "brands";
}

function targetModelFor(kind: TaxonomyImageKind): "Category" | "Brand" {
  return kind === "category" ? "Category" : "Brand";
}

export function taxonomyImageUrl(kind: TaxonomyImageKind, imageId: string): string {
  return `/api/taxonomy-images/${kind}/${imageId}`;
}

function toDTOFor(
  kind: TaxonomyImageKind,
  doc: Pick<TaxonomyImageSchemaType, "_id" | "alt" | "width" | "height">,
): TaxonomyImageDTO {
  return {
    id: doc._id.toString(),
    url: taxonomyImageUrl(kind, doc._id.toString()),
    alt: doc.alt,
    width: doc.width,
    height: doc.height,
  };
}

/**
 * Image metadata for a page of owners, in one query.
 *
 * `data` is `select: false`, so this stays a handful of bytes per row —
 * exactly what a card grid needs to render `<img width height alt>`.
 */
export async function listTaxonomyImages(
  kind: TaxonomyImageKind,
  ownerIds: readonly string[],
): Promise<Map<string, TaxonomyImageDTO>> {
  const map = new Map<string, TaxonomyImageDTO>();
  if (ownerIds.length === 0) return map;

  await connectDB();

  const rows = await TaxonomyImage.find({ kind, owner: { $in: ownerIds } })
    .select("owner alt width height")
    .lean();

  for (const row of rows) {
    map.set(row.owner.toString(), toDTOFor(kind, row));
  }
  return map;
}

/** Single image row (metadata + bytes) for the serve route, or `null`. */
export async function getTaxonomyImage(
  kind: TaxonomyImageKind,
  imageId: string,
): Promise<TaxonomyImageSchemaType | null> {
  await connectDB();
  return TaxonomyImage.findOne({ kind, _id: imageId }).select("+data").lean();
}

export interface SetTaxonomyImageInput {
  buffer: Buffer;
  fileName: string;
  mimeType: string;
  /** Falls back to "<owner name> image" when omitted. */
  alt: string | null;
}

/**
 * Uploads (or replaces) the single image of a category / brand.
 *
 * The owner row is resolved first so a 404 for a missing category never
 * writes a byte, and the unique `{kind, owner}` index makes a concurrent
 * double-upload resolve to one row rather than two.
 */
export async function setTaxonomyImage(
  kind: TaxonomyImageKind,
  ownerId: string,
  ownerName: string,
  input: SetTaxonomyImageInput,
  actor: AuthContext,
  requestMeta: { ip?: string; userAgent?: string } = {},
): Promise<TaxonomyImageDTO> {
  await connectDB();

  const owner = new Types.ObjectId(ownerId);
  const validation = validateImageBuffer(input.buffer, input.mimeType, input.fileName);
  if (!validation.ok) throw new BadRequestError(validation.reason);

  const alt = input.alt?.trim() || `${ownerName} image`;

  // `findOneAndUpdate` + upsert: a replace is one round trip and cannot
  // race a second upload into two documents.
  const doc = await TaxonomyImage.findOneAndUpdate(
    { kind, owner },
    {
      $set: {
        alt,
        contentType: validation.info.contentType,
        width: validation.info.width,
        height: validation.info.height,
        data: input.buffer,
        sizeBytes: input.buffer.byteLength,
      },
    },
    { upsert: true, setDefaultsOnInsert: true, returnDocument: "after" },
  );

  if (!doc) throw new NotFoundError("Image");

  await recordActivity({
    actor: actor.id,
    actorRole: actor.role,
    action: "image_added",
    module: moduleFor(kind),
    targetId: ownerId,
    targetModel: targetModelFor(kind),
    description: `Set image for ${ownerName}`,
    metadata: { imageId: doc._id.toString(), contentType: validation.info.contentType },
    ...requestMeta,
  });

  return toDTOFor(kind, doc);
}

/** Removes the image of a category / brand. Idempotent. */
export async function deleteTaxonomyImage(
  kind: TaxonomyImageKind,
  ownerId: string,
  ownerName: string,
  actor: AuthContext,
  requestMeta: { ip?: string; userAgent?: string } = {},
): Promise<void> {
  await connectDB();

  const result = await TaxonomyImage.deleteOne({ kind, owner: ownerId });
  if (result.deletedCount === 0) throw new NotFoundError("Image");

  await recordActivity({
    actor: actor.id,
    actorRole: actor.role,
    action: "image_removed",
    module: moduleFor(kind),
    targetId: ownerId,
    targetModel: targetModelFor(kind),
    description: `Removed image from ${ownerName}`,
    ...requestMeta,
  });
}
