"use client";

import { CheckCircle2, Lock } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { PRODUCT_STATUSES, type ProductStatus } from "@/config/constants";
import { api, getApiErrorMessage } from "@/lib/utils/api-client";

const STATUS_LABEL: Record<ProductStatus, string> = {
  draft: "Draft",
  published: "Published",
  archived: "Archived",
};

const STATUS_DESCRIPTION: Record<ProductStatus, string> = {
  draft: "Hidden from the storefront.",
  published: "Visible to customers and purchasable.",
  archived: "Hidden from the storefront.",
};

interface ProductStatusControlProps {
  productId: string;
  status: ProductStatus;
  /** Requires `products:publish` — without it the control is read-only. */
  canPublish: boolean;
}

/**
 * Moves a product between draft / published / archived.
 *
 * The dedicated `/status` endpoint requires `products:publish`, which is a
 * different permission from `products:update` — editing a description never
 * implies making a product visible to customers.
 */
export function ProductStatusControl({ productId, status: current, canPublish }: ProductStatusControlProps) {
  const router = useRouter();
  const [status, setStatus] = useState<ProductStatus>(current);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function change(next: ProductStatus) {
    if (next === status || pending) return;

    setPending(true);
    setError(null);

    try {
      await api.post(`/admin/products/${productId}/status`, { status: next });
      setStatus(next);
      router.refresh();
    } catch (err) {
      setError(getApiErrorMessage(err));
    } finally {
      setPending(false);
    }
  }

  if (!canPublish) {
    return (
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant={status === "published" ? "default" : "secondary"}>
          {STATUS_LABEL[status]}
        </Badge>
        <span className="flex items-center gap-1 text-xs text-muted-foreground">
          <Lock className="size-3.5" data-slot="icon" />
          Publishing needs the <code>products:publish</code> permission.
        </span>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <div role="group" aria-label="Product status" className="flex flex-wrap gap-2">
        {PRODUCT_STATUSES.map((option) => {
          const active = option === status;
          return (
            <Button
              key={option}
              type="button"
              size="sm"
              variant={active ? "default" : "outline"}
              disabled={pending || active}
              aria-pressed={active}
              onClick={() => void change(option)}
            >
              {active ? (
                <CheckCircle2 className="size-4" data-slot="icon" />
              ) : null}
              {STATUS_LABEL[option]}
            </Button>
          );
        })}
      </div>

      <p className="text-xs text-muted-foreground">{STATUS_DESCRIPTION[status]}</p>

      {error ? (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  );
}
