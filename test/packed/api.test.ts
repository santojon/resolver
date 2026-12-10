// The public declarations: kept in `api/resolver.d.ts` without their comments, so a change of
// surface shows in review, and each one documented. `vitest run --project packed -u` rewrites it.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { installed } from "./consumer";

const declarations = join(installed, "dist", "index.d.ts");
const text = readFileSync(declarations, "utf8");

const program = ts.createProgram([declarations], { strict: true, noEmit: true });
const checker = program.getTypeChecker();
const own = (symbol: ts.Symbol) =>
  symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol;
const entry = checker.getSymbolAtLocation(program.getSourceFile(declarations) as ts.Node);
const exported = checker
  .getExportsOfModule(entry as ts.Symbol)
  .map((symbol) => [symbol.name, own(symbol)] as const);

const undocumented = (symbol: ts.Symbol) =>
  ts.displayPartsToString(symbol.getDocumentationComment(checker)).trim() === "";

// The functions a caller starts from.
const ENTRIES = ["authoring", "explain", "resolve", "scoreOf", "validateRequest"];
const withExample = (name: string) =>
  exported.some(
    ([exportedName, symbol]) =>
      exportedName === name && symbol.getJsDocTags(checker).some((tag) => tag.name === "example"),
  );

const MEMBER = ts.SymbolFlags.Property | ts.SymbolFlags.Method;
const membersOf = (symbol: ts.Symbol): ts.Symbol[] =>
  symbol.flags & ts.SymbolFlags.Interface
    ? [...(symbol.members?.values() ?? [])].filter((member) => member.flags & MEMBER)
    : [];

describe("the public declarations", () => {
  it("are the same for an ES module and for CommonJS", () => {
    expect(readFileSync(join(installed, "dist", "index.d.cts"), "utf8")).toBe(text);
  });

  it("match the API report", async () => {
    const source = ts.createSourceFile("index.d.ts", text, ts.ScriptTarget.Latest);
    const printed = ts.createPrinter({ removeComments: true }).printFile(source);
    await expect(printed).toMatchFileSnapshot(join("..", "..", "api", "resolver.d.ts"));
  });

  it("document every export", () => {
    const bare = exported.filter(([, symbol]) => undocumented(symbol)).map(([name]) => name);
    expect(bare).toEqual([]);
  });

  it("document every member of an exported interface", () => {
    const bare = exported.flatMap(([name, symbol]) =>
      membersOf(symbol)
        .filter(undocumented)
        .map((member) => `${name}.${member.name}`),
    );
    expect(bare).toEqual([]);
  });

  it("show an example on each entry a caller starts from", () => {
    expect(ENTRIES.filter((name) => !withExample(name))).toEqual([]);
  });
});
