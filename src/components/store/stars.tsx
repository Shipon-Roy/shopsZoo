import { Star } from "lucide-react";

/**
 * A plain 1–5 star row for one review (no count text — that belongs to
 * the aggregate `RatingStars` on the product itself).
 */
export function Stars({ value }: { value: number }) {
  return (
    <span className="flex" aria-label={`Rated ${value} out of 5`}>
      {Array.from({ length: 5 }, (_, index) => (
        <Star
          key={index}
          aria-hidden="true"
          className={`size-3.5 ${
            index < value
              ? "fill-amber-400 text-amber-400"
              : "text-muted-foreground/40"
          }`}
        />
      ))}
    </span>
  );
}
