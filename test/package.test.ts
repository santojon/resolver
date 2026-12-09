import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

describe("the package", () => {
  const manifest = JSON.parse(
    readFileSync(join(import.meta.dirname, "..", "package.json"), "utf8"),
  );

  it("has no runtime dependency", () => {
    expect(manifest.dependencies).toBeUndefined();
    expect(manifest.peerDependencies).toBeUndefined();
    expect(manifest.optionalDependencies).toBeUndefined();
  });

  it("offers one entry, as an ES module and as CommonJS", () => {
    expect(Object.keys(manifest.exports)).toEqual([".", "./package.json"]);
    expect(Object.keys(manifest.exports["."])).toEqual(["import", "require"]);
  });
});

describe("the engine's boundary", () => {
  it("imports nothing from outside its folder", () => {
    const dir = join(import.meta.dirname, "..", "src");
    for (const name of readdirSync(dir)) {
      const text = readFileSync(join(dir, name), "utf8");
      for (const [, from] of text.matchAll(/from\s+"([^"]+)"/g))
        expect(from, name).toMatch(/^\.\/[a-z-]+$/);
    }
  });
});
