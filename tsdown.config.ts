import { defineConfig } from "tsdown";

export default defineConfig({
  entry: ["src/index.ts"],
  format: ["esm", "cjs"],
  platform: "neutral",
  target: "es2020",
  // Declarations through the TypeScript 6 API (the `typescript` alias); TS 7 only typechecks.
  dts: { generator: "tsc" },
  clean: true,
  // `.js` / `.cjs` and `.d.ts` / `.d.cts`, as the exports map expects.
  fixedExtension: false,
  // A bundle that inlines the package keeps its MIT notice.
  banner: { js: "/*! @santojon/resolver | MIT */" },
  outputOptions: { comments: { legal: true, annotation: true, jsdoc: false } },
});
