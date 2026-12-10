import { Schema, model, models, type Model } from "mongoose";

/**
 * Atomic counters for human-readable identifiers.
 *
 * Order numbers (`SZ-000123`) are allocated with a single
 * `findOneAndUpdate({ $inc })`, which is race-free across concurrent
 * checkouts — no counter document is ever read-then-written.
 */
export interface CounterSchemaType {
  _id: string;
  seq: number;
}

const CounterSchema = new Schema<CounterSchemaType>(
  {
    // A string `_id` must be declared as a path: the schema default is
    // ObjectId and would reject values like `"order"` with a cast error.
    _id: String,
    seq: {
      type: Number,
      required: true,
      default: 0,
    },
  },
  {
    versionKey: false,
  },
);

export type CounterDoc = CounterSchemaType;

export const Counter: Model<CounterSchemaType> =
  models.Counter ?? model<CounterSchemaType>("Counter", CounterSchema);
