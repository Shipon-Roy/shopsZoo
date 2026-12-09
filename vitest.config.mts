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
    // Phase 1 runs pure unit tests; integration/e2e layers are added later.
    coverage: {
      provider: "v8",
      include: ["src/lib/**", "src/config/**", "src/services/**"],
      exclude: ["**/*.test.ts"],
    },
  },
});
