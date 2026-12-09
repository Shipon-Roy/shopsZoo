import { Star } from "lucide-react";

/**
 * Star rating display. Until Phase 7 (reviews) every product reads 0/0,
 * which renders the honest "No reviews yet" instead of fake stars.
 */
export function RatingStars({
  average,
  count,
  className = "",
}: {
  average: number;
  count: number;
  className?: string;
}) {
  if (count === 0) {
    return (
      <span className={`text-xs text-muted-foreground ${className}`}>
        No reviews yet
      </span>
    );
  }

  const rounded = Math.round(average);

  return (
    <div
      className={`flex items-center gap-1 text-xs text-muted-foreground ${className}`}
      aria-label={`Rated ${average} out of 5 from ${count} review${count === 1 ? "" : "s"}`}
    >
      <span className="flex" aria-hidden="true">
        {Array.from({ length: 5 }, (_, index) => (
          <Star
            key={index}
            className={`size-3.5 ${
              index < rounded ? "fill-amber-400 text-amber-400" : "text-muted-foreground/40"
            }`}
          />
        ))}
      </span>
      <span className="tabular-nums">
        {average.toFixed(1)} ({count})
      </span>
    </div>
  );
}
