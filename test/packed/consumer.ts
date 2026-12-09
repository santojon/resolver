// The packed package as a caller loads it, and the README's example as a caller would run it.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import ts from "typescript";
import { inject } from "vitest";
import type { Engine } from "../conformance-runner";

export const folder = inject("packed");
export const installed = join(folder, "node_modules", "@santojon", "resolver");

export const required: Engine = createRequire(join(folder, "consumer.cjs"))("@santojon/resolver");
export const imported: Engine = await import(pathToFileURL(join(folder, "consumer.mjs")).href);

const readme = readFileSync(join(import.meta.dirname, "..", "..", "README.md"), "utf8");
const start = readme.indexOf("```ts") + "```ts".length;
const block = readme.slice(start, readme.indexOf("```", start));

/** The ids the example's last line says it gives. */
export const shownIds: unknown = JSON.parse(block.slice(block.lastIndexOf("//") + 2));

/** The example as an ES module, importing the package from `from` and ending with `then`. */
export function example(from: string, then: string): string {
  const code = block.replace('from "@santojon/resolver"', `from ${JSON.stringify(from)}`);
  const options = { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext };
  return `${ts.transpileModule(code, { compilerOptions: options }).outputText}\n${then}\n`;
}
