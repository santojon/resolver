// Packs the built package and installs it, alone, in a folder of its own, the way a caller gets it.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TestProject } from "vitest/node";

declare module "vitest" {
  export interface ProvidedContext {
    /** The folder that holds the packed package under `node_modules`, and nothing else. */
    packed: string;
  }
}

const ROOT = join(import.meta.dirname, "..", "..");

export default function pack(project: TestProject): () => void {
  const folder = mkdtempSync(join(tmpdir(), "resolver-packed-"));
  execFileSync("pnpm", ["pack", "--pack-destination", folder], { cwd: ROOT, stdio: "ignore" });
  const tarball = readdirSync(folder).find((name) => name.endsWith(".tgz")) as string;
  const installed = join(folder, "node_modules", "@santojon", "resolver");
  mkdirSync(installed, { recursive: true });
  execFileSync("tar", ["-xzf", join(folder, tarball), "-C", installed, "--strip-components", "1"]);
  rmSync(join(folder, tarball));
  writeFileSync(join(folder, "package.json"), '{ "private": true }\n');
  writeFileSync(join(folder, "consumer.mjs"), 'export * from "@santojon/resolver";\n');
  project.provide("packed", folder);
  return () => rmSync(folder, { recursive: true, force: true });
}
