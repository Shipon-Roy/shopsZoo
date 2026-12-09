import mongoose, { type Mongoose } from "mongoose";

import { tryGetEnv } from "@/config/env";

/**
 * Cached MongoDB connection.
 *
 * Next.js hot-reloads modules on every edit in development, which would
 * otherwise open a new connection per reload. The global symbol pattern below
 * is the officially recommended approach for serverless / hot-reload runtimes.
 */

const MONGODB_CONNECTION_KEY = "__shopszoo_mongodb_connection__";

interface GlobalWithMongoose {
  [MONGODB_CONNECTION_KEY]?: {
    conn: Mongoose | null;
    promise: Promise<Mongoose> | null;
  };
}

const globalWithMongoose = global as unknown as GlobalWithMongoose;

function getStore() {
  if (!globalWithMongoose[MONGODB_CONNECTION_KEY]) {
    globalWithMongoose[MONGODB_CONNECTION_KEY] = { conn: null, promise: null };
  }
  return globalWithMongoose[MONGODB_CONNECTION_KEY]!;
}

export class DatabaseUnavailableError extends Error {
  readonly code = "DATABASE_UNAVAILABLE";

  constructor(message: string) {
    super(message);
    this.name = "DatabaseUnavailableError";
  }
}

/**
 * Connects to MongoDB and caches the connection across module reloads.
 * Safe to call on every request — subsequent calls await the same promise.
 */
export async function connectDB(): Promise<Mongoose> {
  const { env, error } = tryGetEnv();

  if (!env) {
    throw new DatabaseUnavailableError(
      `Environment is not configured: ${error ?? "unknown error"}`,
    );
  }

  const store = getStore();

  if (store.conn) return store.conn;

  if (!store.promise) {
    store.promise = mongoose
      .connect(env.MONGODB_URI, {
        // Keep queries fast and fail fast when the cluster is unreachable.
        serverSelectionTimeoutMS: 10_000,
        maxPoolSize: 10,
        autoIndex: process.env.NODE_ENV !== "production",
      })
      .then((instance) => instance);
  }

  try {
    store.conn = await store.promise;
  } catch (err) {
    // Allow a retry on the next request instead of caching a failed attempt.
    store.promise = null;
    throw new DatabaseUnavailableError(
      `Failed to connect to MongoDB: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  return store.conn;
}

/** Returns `true` when the default connection is already open. */
export function isDbConnected(): boolean {
  return mongoose.connection.readyState === 1;
}

/** Current connection state as a human-readable string for the health endpoint. */
export function getDbState(): "connected" | "connecting" | "disconnected" | "unconfigured" {
  const { env } = tryGetEnv();
  if (!env) return "unconfigured";

  switch (mongoose.connection.readyState) {
    case 1:
      return "connected";
    case 2:
      return "connecting";
    default:
      return "disconnected";
  }
}
