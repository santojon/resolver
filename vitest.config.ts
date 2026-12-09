import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    coverage: {
      provider: "v8",
      include: ["src/**/*.ts"],
      reporter: ["text", "html"],
      thresholds: { lines: 90, branches: 85 },
    },
    projects: [
      { extends: true, test: { name: "unit", include: ["test/*.test.ts"] } },
      // The packed package in a folder of its own: run after `pnpm build`.
      {
        extends: true,
        test: {
          name: "packed",
          include: ["test/packed/*.test.ts"],
          globalSetup: ["test/packed/pack.ts"],
        },
      },
    ],
  },
});
