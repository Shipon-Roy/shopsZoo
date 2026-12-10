"use client";

import { Loader2, Trash2, Upload } from "lucide-react";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";

import { Field } from "@/components/dashboard/field";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { IMAGE_UPLOAD } from "@/config/constants";
import { api, getApiErrorMessage, unwrap, upload } from "@/lib/utils/api-client";
import type { ProductImageDTO } from "@/services/products.service";

interface ImageManagerProps {
  productId: string;
  images: ProductImageDTO[];
  /** Requires `products:update` (the page gate already enforces it). */
  canEdit: boolean;
}

/**
 * Uploads, renames and removes a product's images.
 *
 * The server re-validates every byte (magic numbers, parsed dimensions,
 * 2 MB cap, 8-image cap), so the client checks here are only there to give
 * immediate feedback — they are never the enforcement point.
 */
export function ImageManager({ productId, images, canEdit }: ImageManagerProps) {
  const router = useRouter();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [items, setItems] = useState<ProductImageDTO[]>(images);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const atLimit = items.length >= IMAGE_UPLOAD.MAX_IMAGES_PER_PRODUCT;

  async function handleUpload(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    // Reset so picking the same file twice still fires a change event.
    event.target.value = "";
    if (!file) return;

    if (file.size > IMAGE_UPLOAD.MAX_SIZE_BYTES) {
      const maxMb = IMAGE_UPLOAD.MAX_SIZE_BYTES / (1024 * 1024);
      setError(`"${file.name}" is larger than ${maxMb} MB.`);
      return;
    }

    setUploading(true);
    setError(null);

    try {
      const formData = new FormData();
      formData.append("file", file);
      const image = await upload<ProductImageDTO>(
        `/admin/products/${productId}/images`,
        formData,
      );
      setItems((previous) => [...previous, image]);
      router.refresh();
    } catch (err) {
      setError(getApiErrorMessage(err));
    } finally {
      setUploading(false);
    }
  }

  async function handleRemove(image: ProductImageDTO) {
    if (!window.confirm("Remove this image from the product?")) return;

    setError(null);
    try {
      await api.delete(`/admin/products/${productId}/images/${image.id}`);
      setItems((previous) => previous.filter((item) => item.id !== image.id));
      router.refresh();
    } catch (err) {
      setError(getApiErrorMessage(err));
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-medium">Images</h2>
          <p className="text-xs text-muted-foreground">
            {items.length} of {IMAGE_UPLOAD.MAX_IMAGES_PER_PRODUCT} · JPEG, PNG,
            WebP or GIF up to {IMAGE_UPLOAD.MAX_SIZE_BYTES / (1024 * 1024)} MB.
            The first image is used as the card thumbnail.
          </p>
        </div>

        {canEdit ? (
          <>
            <input
              ref={fileInputRef}
              type="file"
              accept={IMAGE_UPLOAD.ALLOWED_MIME_TYPES.join(",")}
              className="sr-only"
              onChange={(event) => void handleUpload(event)}
              disabled={uploading || atLimit}
            />
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={uploading || atLimit}
              onClick={() => fileInputRef.current?.click()}
            >
              {uploading ? (
                <Loader2 className="size-4 animate-spin" data-slot="icon" />
              ) : (
                <Upload className="size-4" data-slot="icon" />
              )}
              {uploading ? "Uploading…" : "Add image"}
            </Button>
          </>
        ) : null}
      </div>

      {error ? (
        <p
          role="alert"
          className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive"
        >
          {error}
        </p>
      ) : null}

      {items.length === 0 ? (
        <div className="rounded-lg border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">
          No images yet. The product will appear without a picture on the
          storefront until you add one.
        </div>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {items.map((image, index) => (
            <li
              key={image.id}
              className="flex flex-col gap-3 rounded-lg border p-3"
            >
              <div className="relative overflow-hidden rounded-md bg-muted">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={image.url}
                  alt={image.alt}
                  width={image.width}
                  height={image.height}
                  className="h-36 w-full object-contain"
                />
                {index === 0 ? (
                  <Badge className="absolute left-1.5 top-1.5" variant="secondary">
                    Cover
                  </Badge>
                ) : null}
              </div>

              <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                <span>
                  {image.width}×{image.height}
                </span>
                {canEdit ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="text-destructive hover:text-destructive"
                    onClick={() => void handleRemove(image)}
                  >
                    <Trash2 className="size-4" data-slot="icon" />
                    Remove
                  </Button>
                ) : null}
              </div>

              {canEdit ? (
                <AltEditor
                  productId={productId}
                  image={image}
                  onUpdated={(updated) =>
                    setItems((previous) =>
                      previous.map((item) => (item.id === updated.id ? updated : item)),
                    )
                  }
                />
              ) : (
                <p className="text-xs text-muted-foreground">{image.alt}</p>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function AltEditor({
  productId,
  image,
  onUpdated,
}: {
  productId: string;
  image: ProductImageDTO;
  onUpdated: (image: ProductImageDTO) => void;
}) {
  const [value, setValue] = useState(image.alt);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    const alt = value.trim();
    if (!alt || alt === image.alt || saving) return;

    setSaving(true);
    setError(null);

    try {
      const updated = unwrap<ProductImageDTO>(
        await api.patch(`/admin/products/${productId}/images/${image.id}`, { alt }),
      );
      // Store exactly what the server kept so the field never drifts.
      setValue(updated.alt);
      onUpdated(updated);
    } catch (err) {
      setError(getApiErrorMessage(err));
      setValue(image.alt);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Field label="Alt text" htmlFor={`alt-${image.id}`} error={error ?? undefined}>
      <div className="flex gap-2">
        <Input
          id={`alt-${image.id}`}
          value={value}
          maxLength={200}
          onChange={(event) => setValue(event.target.value)}
          onBlur={() => void save()}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              void save();
            }
          }}
        />
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={saving || !value.trim() || value.trim() === image.alt}
          onClick={() => void save()}
        >
          {saving ? (
            <Loader2 className="size-4 animate-spin" data-slot="icon" />
          ) : null}
          Save
        </Button>
      </div>
    </Field>
  );
}
