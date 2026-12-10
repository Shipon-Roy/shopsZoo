import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "./src"),
    },
  },
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
    setupFiles: ["src/test/setup.ts"],
    globals: false,
    clearMocks: true,
    // The integration suites share one test database when TEST_MONGODB_URI
    // is set and wipe overlapping collections (catalogue rows + activity
    // logs), so files must run one at a time — otherwise one suite's
    // beforeAll can erase another's fixtures mid-run.
    fileParallelism: false,
    coverage: {
      provider: "v8",
      include: ["src/lib/**", "src/config/**", "src/services/**"],
      exclude: ["**/*.test.ts"],
    },
  },
});
