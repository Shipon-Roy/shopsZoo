import { idParamSchema } from "@/lib/validations/admin.schema";
import { objectIdSchema, paginationQuerySchema, type PaginationQuery } from "@/lib/validations/common";

/** Route param for `/api/admin/products/[id]/versions/[versionId]`. */
export const versionParamSchema = idParamSchema.extend({ versionId: objectIdSchema });

/** `?page=&limit=` for the version history list (API: strict, 400 on bad input). */
export const listProductVersionsQuerySchema = paginationQuerySchema;

export type ListProductVersionsQuery = PaginationQuery;

/**
 * Page-friendly parse of `?page=&limit=` for the history card.
 *
 * Same rule as every other dashboard parser: a hand-edited URL degrades
 * field by field to defaults instead of 500-ing the product page.
 */
export function parseProductVersionsQuery(
  raw: Record<string, string | string[] | undefined>,
): ListProductVersionsQuery {
  const result: ListProductVersionsQuery = paginationQuerySchema.parse({});

  for (const key of Object.keys(paginationQuerySchema.shape) as (keyof ListProductVersionsQuery)[]) {
    const value = raw[key];
    if (value === undefined) continue;
    // Multi-valued params (?page=1&page=2) are treated as absent.
    if (Array.isArray(value)) continue;
    const single = paginationQuerySchema
      .pick({ [key]: true } as never)
      .safeParse({ [key]: value });
    if (single.success) Object.assign(result, single.data);
  }

  return result;
}
