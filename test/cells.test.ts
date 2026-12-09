import { describe, expect, it } from "vitest";
import {
  type Condition,
  evaluate,
  type FieldType,
  type Request,
  type Roles,
  resolve,
  sortIds,
} from "../src";
import { noon, snapshotOf } from "./snapshot";
import { FAMILIES } from "./families";

describe("cell states", () => {
  const s = snapshotOf(
    { pages: { kind: "number" } },
    {
      1: { pages: 7 },
      2: { pages: { state: "stale", value: 7 } },
      3: { pages: { state: "unknown", value: 7 } },
      4: { pages: { state: "loading", value: 7 } },
      5: { pages: { state: "error", value: 7 } },
      6: { pages: { state: "offline", value: 7 } },
      7: { pages: { state: "absent", value: 7 } },
      8: {},
    },
  );
  const answers = (c: Condition) => s.items.map((item) => evaluate(c, item, s, noon));

  it("reads the value of a known and of a stale cell only", () => {
    const seven: Condition = { field: "pages", operator: "equals", value: 7 };
    expect(answers(seven)).toEqual([true, true, ...Array(6).fill(undefined)]);
  });

  it("takes every other state and a missing cell as not known, whatever they carry", () => {
    const known = [true, true, false, false, false, false, false, false];
    expect(answers({ field: "pages", operator: "isKnown" })).toEqual(known);
    expect(answers({ field: "pages", operator: "isUnknown" })).toEqual(known.map((k) => !k));
  });
});

describe("the shape of a known value", () => {
  const day = Date.parse("2026-10-14T08:00:00Z");
  const shapes: [FieldType, unknown, unknown, string, unknown][] = [
    [{ kind: "boolean" }, true, "yes", "equals", true],
    [{ kind: "number" }, 5, "5", "equals", 5],
    [{ kind: "percentage" }, 50, Number.POSITIVE_INFINITY, "lessThan", 60],
    [{ kind: "duration" }, 90, [90], "greaterThan", 60],
    [{ kind: "string" }, "amber", 7, "contains", "amb"],
    [{ kind: "enum", values: ["low", "high"] }, "high", 3, "isAnyOf", ["high"]],
    [{ kind: "set" }, ["a"], "a", "has", "a"],
    [{ kind: "date" }, "2026-10-14", true, "before", "2026-10-15"],
    [{ kind: "datetime" }, day, ["2026-10-14"], "before", "2026-10-15"],
  ];

  it.each(shapes)(
    "tests a fitting %o value and is unknown for another shape",
    (type, fitting, other, operator, value) => {
      const s = snapshotOf({ f: type }, { 1: { f: fitting }, 2: { f: other } });
      const c = { field: "f", operator, value } as Condition;
      expect([evaluate(c, 1, s, noon), evaluate(c, 2, s, noon)]).toEqual([true, undefined]);
    },
  );
});

describe("a known cell that carries no value", () => {
  const s = snapshotOf(
    { pages: { kind: "number" } },
    { 1: { pages: { state: "known" } }, 2: { pages: { state: "stale" } }, 3: { pages: 5 } },
  );
  const at = (c: Condition, item: number) => evaluate(c, item, s, noon);

  it("is known", () => {
    expect(at({ field: "pages", operator: "isKnown" }, 1)).toBe(true);
    expect(at({ field: "pages", operator: "isUnknown" }, 2)).toBe(false);
  });

  it("makes every other operator unknown, a stand-in or an answer given", () => {
    const five: Condition = { field: "pages", operator: "equals", value: 5 };
    expect(at({ ...five, unknownAs: 5 }, 1)).toBeUndefined();
    expect(at({ ...five, ifUnknown: true }, 2)).toBeUndefined();
  });

  it("orders last by its field, and by a sort part's stand-in", () => {
    const ctx = {
      snapshot: s,
      seed: 1,
      viewId: "v",
      definitions: { sorts: { fewest: { parts: [{ field: "pages", unknownAs: 0 }] } } },
    };
    expect(sortIds([1, 2, 3], { keys: "pages" }, ctx)).toEqual([3, 1, 2]);
    expect(sortIds([1, 2, 3], { keys: "pages", reverse: true }, ctx)).toEqual([3, 1, 2]);
    expect(sortIds([3, 1, 2], { keys: "fewest" }, ctx)).toEqual([1, 2, 3]);
  });
});

describe("roles", () => {
  const fields: Record<string, FieldType> = {
    title: { kind: "string" },
    gone: { kind: "boolean" },
    own: { kind: "boolean" },
    shop: { kind: "string" },
  };
  const all: Roles = { name: "title", hidden: "gone", added: "own", group: "shop" };
  const shelf = (items: number[], roles: Roles, rows: Parameters<typeof snapshotOf>[1]) => {
    const request: Request = {
      source: { kind: "provided", id: "shelf", family: "album", items },
      limit: 20,
      viewId: "v",
      seed: 1,
      clock: noon,
      families: FAMILIES,
    };
    return resolve(request, snapshotOf(fields, rows, roles)).ids;
  };

  it("reads a role's flag as true only for a known true", () => {
    const rows = {
      1: { gone: true },
      2: { gone: "yes" },
      3: { gone: { state: "stale", value: true } },
      4: { gone: { state: "loading", value: true } },
      5: { gone: false },
    };
    expect(shelf([1, 2, 3, 4, 5], all, rows)).toEqual([2, 4, 5]);
  });

  it("keeps added items of one name once only when the name role is named", () => {
    const rows = { 1: { title: "moon", own: true }, 2: { title: "moon", own: true } };
    expect(shelf([1, 2], all, rows)).toEqual([1]);
    expect(shelf([1, 2], { added: "own" }, rows)).toEqual([1, 2]);
    expect(shelf([1, 2], { name: "title" }, rows)).toEqual([1, 2]);
  });

  it("tells added items of one name apart by group only when the group role is named", () => {
    const rows = {
      1: { title: "moon", own: true, shop: "a" },
      2: { title: "moon", own: true, shop: "b" },
    };
    expect(shelf([1, 2], all, rows)).toEqual([1, 2]);
    expect(shelf([1, 2], { name: "title", added: "own" }, rows)).toEqual([1]);
  });
});
