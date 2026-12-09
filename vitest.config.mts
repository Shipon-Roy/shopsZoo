import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
    globals: false,
    clearMocks: true,
    // Phase 1 runs pure unit tests; integration/e2e layers are added later.
    coverage: {
      provider: "v8",
      include: ["src/lib/**", "src/config/**"],
      exclude: ["**/*.test.ts"],
    },
  },
});
