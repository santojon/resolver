import { describe, expect, it } from "vitest";
import { type Diagnostic, validateSnapshot } from "../src";

type Members = Record<string, unknown>;

const known = (value: unknown) => ({ state: "known", value });
const column = (...cells: [unknown, unknown][]) => new Map(cells);
const snapshot = (part: Members) => ({
  items: [1, 2],
  fields: { title: { kind: "string" }, read: { kind: "boolean" } },
  cells: new Map(),
  ...part,
});
const check = (part: Members) => validateSnapshot(snapshot(part));
const pairs = (list: readonly Diagnostic[]) => list.map((d) => [d.code, d.path]);

describe("what a snapshot is checked for", () => {
  it("reports members of another kind, an enum without values and kinds it does not know", () => {
    const fields = {
      genre: { kind: "enum" },
      shelf: { kind: "set", values: [1] },
      odd: { kind: "colour" },
      bare: 3,
      blank: {},
    };
    expect(check({ fields, loading: "no", cells: [] })).toEqual([
      { code: "shape", severity: "error", path: ["cells"], expected: "map", found: "list" },
      {
        code: "shape",
        severity: "error",
        path: ["fields", "bare"],
        expected: "record",
        found: "number",
      },
      {
        code: "shape",
        severity: "error",
        path: ["fields", "blank", "kind"],
        expected: "text",
        found: "missing",
      },
      {
        code: "shape",
        severity: "error",
        path: ["fields", "genre", "values"],
        expected: "list",
        found: "missing",
      },
      {
        code: "field.kind.unknown",
        severity: "error",
        path: ["fields", "odd", "kind"],
        found: "colour",
      },
      {
        code: "shape",
        severity: "error",
        path: ["fields", "shelf", "values"],
        expected: "list",
        found: "list",
      },
      { code: "shape", severity: "error", path: ["loading"], expected: "flag", found: "text" },
    ]);
  });

  it("reports library ids no item can have, of two kinds, or given twice", () => {
    expect(check({ items: [3, Number.NaN, -0, "", "a", 3] })).toEqual([
      { code: "id.invalid", severity: "error", path: ["items", 1], found: "number" },
      { code: "id.invalid", severity: "error", path: ["items", 2], found: "number" },
      { code: "id.invalid", severity: "error", path: ["items", 3], found: "" },
      { code: "id.mixed", severity: "error", path: ["items", 4] },
      { code: "id.duplicate", severity: "error", path: ["items", 5], found: 3 },
    ]);
  });

  it("reports roles on fields it lacks or of another kind", () => {
    const roles = { name: "nope", group: "read", hidden: "title", added: "read", other: 3 };
    expect(check({ roles })).toEqual([
      { code: "role.type", severity: "warning", path: ["roles", "group"], found: "boolean" },
      { code: "role.type", severity: "warning", path: ["roles", "hidden"], found: "string" },
      { code: "role.undeclared", severity: "error", path: ["roles", "name"], found: "nope" },
    ]);
    expect(pairs(check({ roles: { name: 3 } }))).toEqual([["shape", ["roles", "name"]]]);
  });

  it("warns of cells it cannot read, keyed by field and id", () => {
    const fields = { title: { kind: "string" }, genre: { kind: "enum", values: ["novel"] } };
    const cells = new Map<string, unknown>([
      ["title", column([1, { state: "lost" }], [2, { state: "stale" }], ["a", known("x")])],
      ["genre", column([1, known(3)], [2, known("poem")])],
      ["nope", column([1, known("x")])],
      ["read", 3],
    ]);
    expect(check({ fields, cells, items: [1, 2] })).toEqual([
      {
        code: "cell.value.unfit",
        severity: "warning",
        path: ["cells", "genre", 1],
        found: "number",
      },
      { code: "enum.undeclared", severity: "warning", path: ["cells", "genre", 2], found: "poem" },
      { code: "cell.undeclared", severity: "warning", path: ["cells", "nope"] },
      {
        code: "shape",
        severity: "error",
        path: ["cells", "read"],
        expected: "map",
        found: "number",
      },
      {
        code: "cell.state.unknown",
        severity: "warning",
        path: ["cells", "title", 1],
        found: "lost",
      },
      { code: "cell.value.missing", severity: "warning", path: ["cells", "title", 2] },
      { code: "id.mixed", severity: "error", path: ["cells", "title", "a"] },
    ]);
  });

  it("names a cell's id that is no id by its kind, and a cell that is no record", () => {
    const cells = new Map([["title", column([Number.NaN, known("x")], [{}, known("y")], [1, 3])]]);
    expect(pairs(check({ cells }))).toEqual([
      ["shape", ["cells", "title", 1]],
      ["id.mixed", ["cells", "title", "record"]],
    ]);
  });

  it("finds nothing in cells of ids outside the library or values of cells not known", () => {
    const cells = new Map([
      ["read", column([9, known(true)], [1, { state: "loading", value: "x" }])],
    ]);
    expect(check({ cells })).toEqual([]);
  });

  it("reports a snapshot that is no record at the root", () => {
    expect(validateSnapshot([])).toEqual([
      { code: "shape", severity: "error", path: [], expected: "record", found: "list" },
    ]);
  });
});
