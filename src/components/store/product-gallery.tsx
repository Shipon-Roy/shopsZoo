"use client";

import Image from "next/image";
import { useState } from "react";

import type { ProductImageDTO } from "@/services/products.service";

/**
 * Product image gallery: one large view plus clickable thumbnails.
 * Purely presentational — the binaries come from the immutable image route.
 */
export function ProductGallery({
  images,
  productName,
}: {
  images: ProductImageDTO[];
  productName: string;
}) {
  const [selectedIndex, setSelectedIndex] = useState(0);

  if (images.length === 0) {
    return (
      <div
        className="flex aspect-square items-center justify-center rounded-lg border bg-muted text-sm text-muted-foreground"
        role="img"
        aria-label={`No image available for ${productName}`}
      >
        No image available
      </div>
    );
  }

  const selected = images[selectedIndex] ?? images[0];

  return (
    <div className="space-y-3">
      <div className="relative aspect-square overflow-hidden rounded-lg border bg-muted">
        <Image
          key={selected.id}
          src={selected.url}
          alt={selected.alt}
          fill
          priority
          sizes="(max-width: 1024px) 100vw, 50vw"
          className="object-cover"
        />
      </div>

      {images.length > 1 ? (
        <div className="flex gap-2" role="list">
          {images.map((image, index) => (
            <button
              key={image.id}
              type="button"
              role="listitem"
              onClick={() => setSelectedIndex(index)}
              aria-label={`Show image ${index + 1} of ${images.length}`}
              aria-current={index === selectedIndex}
              className={`relative size-16 overflow-hidden rounded-md border-2 bg-muted transition-opacity ${
                index === selectedIndex
                  ? "border-primary"
                  : "border-transparent opacity-70 hover:opacity-100"
              }`}
            >
              <Image
                src={image.url}
                alt=""
                fill
                sizes="64px"
                className="object-cover"
              />
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
