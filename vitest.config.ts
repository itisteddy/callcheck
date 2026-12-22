import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@callcheck/fix-kit": path.resolve("packages/fix-kit/src/index.ts"),
      "@callcheck/agent": path.resolve("packages/agent/src/lib.ts"),
      "@callcheck/analyzer": path.resolve("packages/analyzer/src/index.ts"),
    },
  },
  test: {
    include: ["packages/**/*.test.ts", "apps/**/*.test.ts"],
    environment: "node",
    testTimeout: 15000,
    hookTimeout: 15000,
  },
});
