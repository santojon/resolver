import { execFile, execFileSync } from "node:child_process";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join, relative } from "node:path";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import { example, folder, imported, installed, required, shownIds } from "./consumer";

const filesUnder = (dir: string): string[] =>
  readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((found) => found.isFile())
    .map((found) => relative(installed, join(found.parentPath, found.name)))
    .sort();

describe("the packed package", () => {
  it("holds the build, the manifest and the three texts, and no test or fixture", () => {
    expect(filesUnder(installed)).toEqual([
      "LICENSE",
      "PROVENANCE.md",
      "README.md",
      "dist/index.cjs",
      "dist/index.d.cts",
      "dist/index.d.ts",
      "dist/index.js",
      "package.json",
    ]);
  });

  it("has no runtime dependency", () => {
    const manifest = JSON.parse(readFileSync(join(installed, "package.json"), "utf8"));
    expect(manifest.dependencies).toBeUndefined();
    expect(manifest.peerDependencies).toBeUndefined();
  });

  it("gives the same exports as an ES module and as CommonJS", () => {
    expect(Object.keys(imported).sort()).toEqual(Object.keys(required).sort());
  });
});

describe("the README's example, against the packed package", () => {
  it("gives the ids it shows on Node", () => {
    const file = join(folder, "example.mjs");
    writeFileSync(file, example("@santojon/resolver", "console.log(JSON.stringify(result.ids));"));
    const printed = execFileSync(process.execPath, [file], { encoding: "utf8" });
    expect(JSON.parse(printed)).toEqual(shownIds);
  });

  const chrome = process.env.CHROME;
  it.runIf(chrome)("gives the ids it shows in a browser", { timeout: 60_000 }, async () => {
    const pages: Record<string, [string, string]> = {
      "/": ["text/html", '<!doctype html><script type="module" src="example.js"></script>'],
      "/example.js": [
        "text/javascript",
        example("./resolver.js", "document.body.textContent = JSON.stringify(result.ids);"),
      ],
      "/resolver.js": ["text/javascript", readFileSync(join(installed, "dist/index.js"), "utf8")],
    };
    const server = createServer((request, response) => {
      const [type, body] = pages[request.url ?? ""] ?? ["text/plain", ""];
      response.writeHead(body ? 200 : 404, { "content-type": type }).end(body);
    });
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    const { port } = server.address() as AddressInfo;
    const flags = ["--headless", "--no-sandbox", "--disable-gpu", "--dump-dom"];
    try {
      const { stdout } = await promisify(execFile)(chrome as string, [
        ...flags,
        `http://127.0.0.1:${port}/`,
      ]);
      expect(JSON.parse(stdout.replace(/^[\s\S]*<body>|<\/body>[\s\S]*$/g, ""))).toEqual(shownIds);
    } finally {
      server.close();
    }
  });
});
