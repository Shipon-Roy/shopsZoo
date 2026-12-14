"use client";

import { useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { Check, Loader2, Star } from "lucide-react";
import { useRouter } from "next/navigation";
import { useForm, useWatch } from "react-hook-form";
import type { z } from "zod";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { api, getApiErrorMessage } from "@/lib/utils/api-client";
import { createReviewSchema } from "@/lib/validations/review.schema";

type ReviewFormValues = z.input<typeof createReviewSchema>;
type ReviewFormOutput = z.output<typeof createReviewSchema>;

/**
 * "Write a review" form on the product page — also the inline editor
 * for a customer's own review (Phase 14, §11).
 *
 * Create mode renders for a customer with a delivered order containing
 * the product (the server decides that — this form is not a gate).
 * Edit mode (`edit` prop) starts collapsed behind an "Edit review"
 * button and PATCHes `/api/account/reviews/[id]`; an edited *approved*
 * review goes back through moderation, which the note below spells out.
 * The server re-validates everything anyway: rating bounds, body
 * length, ownership (404), eligibility (403), the one-review-per-product
 * rule (409) and the rejected-review lock (409).
 * Moderation state always starts `pending` on create — the client
 * cannot set it.
 */
export function ReviewForm({
  productSlug,
  edit,
}: {
  productSlug: string;
  edit?: { id: string; rating: number; title?: string; body: string };
}) {
  const router = useRouter();
  const [formError, setFormError] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState(false);
  const [open, setOpen] = useState(!edit);

  const {
    register,
    handleSubmit,
    control,
    setValue,
    formState: { errors, isSubmitting },
  } = useForm<ReviewFormValues, unknown, ReviewFormOutput>({
    resolver: zodResolver(createReviewSchema),
    defaultValues: edit
      ? { rating: edit.rating, title: edit.title ?? "", body: edit.body }
      : { rating: 0, title: "", body: "" },
  });

  // `rating` is coerced server-side, so the field value is `unknown`
  // until Zod normalises it — narrow it for the star display.
  const rating = Number(useWatch({ control, name: "rating" }) ?? 0);

  async function onSubmit(values: ReviewFormOutput) {
    setFormError(null);
    try {
      if (edit) {
        await api.patch(`/account/reviews/${edit.id}`, values);
      } else {
        await api.post(`/products/${productSlug}/reviews`, values);
      }
      setSubmitted(true);
      router.refresh(); // viewer state flips (edit: back to "awaiting moderation")
    } catch (error) {
      setFormError(getApiErrorMessage(error));
    }
  }

  if (submitted) {
    return (
      <div
        role="status"
        className="flex items-start gap-2 rounded-lg border border-emerald-600/30 bg-emerald-600/10 px-4 py-4 text-sm text-emerald-700 dark:text-emerald-400"
      >
        <Check className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
        <span>
          {edit
            ? "Thanks — your updated review is with the moderators again. It replaces the old wording once approved."
            : "Thanks — your review was submitted and is awaiting moderation. It will appear here once a moderator approves it."}
        </span>
      </div>
    );
  }

  // Edit mode starts collapsed — the write area already shows the
  // review's status, this is only the way in.
  if (edit && !open) {
    return (
      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" variant="outline" size="sm" onClick={() => setOpen(true)}>
          Edit review
        </Button>
        <span className="text-xs text-muted-foreground">
          {edit.rating > 0 ? `${edit.rating} of 5 · ` : ""}editing sends an
          approved review back through moderation.
        </span>
      </div>
    );
  }

  return (
    <form
      onSubmit={handleSubmit(onSubmit)}
      noValidate
      className="space-y-4 rounded-lg border bg-card p-4"
    >
      <div className="space-y-1.5">
        <Label htmlFor="review-rating">Your rating</Label>
        <div
          role="radiogroup"
          aria-label="Rating"
          className="flex items-center gap-1"
        >
          {[1, 2, 3, 4, 5].map((value) => (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={rating === value}
              aria-label={`${value} star${value === 1 ? "" : "s"}`}
              onClick={() =>
                setValue("rating", value, {
                  shouldValidate: true,
                  shouldDirty: true,
                })
              }
              className="rounded p-1 transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
            >
              <Star
                aria-hidden="true"
                className={`size-6 ${
                  value <= rating
                    ? "fill-amber-400 text-amber-400"
                    : "text-muted-foreground/40"
                }`}
              />
            </button>
          ))}
          {rating > 0 ? (
            <span className="ml-2 text-sm text-muted-foreground">
              {rating} of 5
            </span>
          ) : null}
        </div>
        {errors.rating ? (
          <p className="text-xs text-destructive">{errors.rating.message}</p>
        ) : null}
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="review-title">Title (optional)</Label>
        <Input
          id="review-title"
          placeholder="Sums it up in a few words"
          aria-invalid={!!errors.title}
          {...register("title")}
        />
        {errors.title ? (
          <p className="text-xs text-destructive">{errors.title.message}</p>
        ) : null}
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="review-body">Your review</Label>
        <Textarea
          id="review-body"
          rows={4}
          placeholder="What did you like or dislike? How was it in daily use?"
          aria-invalid={!!errors.body}
          {...register("body")}
        />
        {errors.body ? (
          <p className="text-xs text-destructive">{errors.body.message}</p>
        ) : null}
      </div>

      {formError ? (
        <div
          role="alert"
          className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive"
        >
          {formError}
        </div>
      ) : null}

      <Button type="submit" disabled={isSubmitting}>
        {isSubmitting ? (
          <Loader2 className="size-4 animate-spin" data-slot="icon" />
        ) : null}
        {isSubmitting ? "Submitting…" : edit ? "Save changes" : "Submit review"}
      </Button>

      <p className="text-xs text-muted-foreground">
        Your review is checked by a moderator before it is published.
      </p>
    </form>
  );
}
