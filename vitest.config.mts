import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    coverage: {
      // List every source file that must be covered. Adding a source file here
      // without a matching test fails CI — that is the 100% E2E coverage gate.
      include: [
        "src/shared.ts",
        "src/client/index.ts",
        "src/react/index.ts",
        "src/component/mutations.ts",
        "src/component/queries.ts",
        "src/component/validators.ts",
        "src/component/schema.ts",
      ],
      provider: "v8",
      thresholds: {
        branches: 100,
        functions: 100,
        lines: 100,
        statements: 100,
      },
    },
    environment: "edge-runtime",
    exclude: ["**/node_modules/**", "dist/**"],
    // Shared dev hosts: keep test parallelism low.
    maxWorkers: 2,
    typecheck: {
      tsconfig: "./tsconfig.test.json",
    },
  },
});
