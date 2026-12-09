// Text ordered by the collation a request states, and the runtime's default without one.
import { describe, expect, it } from "vitest";
import {
  absentIn,
  type Collation,
  type Request,
  resolve,
  type SortContext,
  sortIds,
  validateRequest,
} from "../src";
import { noon, snapshotOf } from "./snapshot";

const NAMES = ["zebra", "äpple", "apple", "item 10", "item 2", "Apple", "яблоко"];
const fields = { name: { kind: "string" }, rank: { kind: "number" } } as const;
// Item 8 has no name, so a field part reads its stand-in.
const rows = Object.fromEntries([
  ...NAMES.map((name, i) => [i + 1, { name }] as const),
  [8, { rank: 1 }],
]);
const snapshot = snapshotOf(fields, rows);
const definitions = { sorts: { byName: { parts: [{ field: "name", unknownAs: "äpple" }] } } };
const ctx = (collation?: unknown): SortContext => ({
  snapshot,
  definitions,
  seed: 1,
  viewId: "v",
  clock: noon,
  collation: collation as Collation,
});
const named = (ids: readonly number[]) => ids.map((id) => NAMES[id - 1] ?? "(stand-in)");
const byField = (collation?: unknown) =>
  named(sortIds(snapshot.items, { keys: "name" }, ctx(collation)));
const before = (order: readonly string[], a: string, b: string) =>
  order.indexOf(a) < order.indexOf(b);

describe("a stated collation", () => {
  it("orders by the locale's rules", () => {
    const sv = byField({ locale: "sv" });
    const de = byField({ locale: "de" });
    expect(before(sv, "zebra", "äpple")).toBe(true);
    expect(before(de, "äpple", "zebra")).toBe(true);
    expect(Math.abs(de.indexOf("äpple") - de.indexOf("apple"))).toBeLessThanOrEqual(2);
  });

  it("reads numbers inside a text by value when it says so", () => {
    expect(before(byField({ locale: "en", numeric: true }), "item 2", "item 10")).toBe(true);
    expect(before(byField({ locale: "en" }), "item 10", "item 2")).toBe(true);
  });

  it("ties names that differ by an accent or by case under a base sensitivity", () => {
    const base = byField({ locale: "en", sensitivity: "base" });
    const tied = base.filter((name) => ["apple", "äpple", "Apple"].includes(name));
    expect(tied).toEqual(["äpple", "apple", "Apple"]);
  });

  it("orders a field key, a field part with its stand-in and the name sort alike", () => {
    const collation = { locale: "sv" };
    const ids = snapshot.items.filter((id) => id !== 8);
    const field = sortIds(ids, { keys: "name" }, ctx(collation));
    const part = sortIds(ids, { keys: "byName" }, ctx(collation));
    const manual = sortIds(
      ids,
      { keys: "manual" },
      { ...ctx(collation), nameSort: { keys: "name" } },
    );
    expect(part).toEqual(field);
    expect(manual).toEqual(field);
    const standIn = named(sortIds(snapshot.items, { keys: "byName" }, ctx(collation)));
    expect(before(standIn, "zebra", "(stand-in)")).toBe(true);
  });

  it("orders every sort of a request", () => {
    const request: Request = {
      source: { kind: "filter" },
      limit: 20,
      viewId: "v",
      seed: 1,
      clock: noon,
      sort: { keys: "name" },
      collation: { locale: "sv" },
    };
    expect(resolve(request, snapshot).ids).toEqual(
      sortIds(snapshot.items, request.sort, ctx({ locale: "sv" })),
    );
  });

  it("leaves out an option of another kind or with a value its list lacks", () => {
    const odd = { locale: "en", sensitivity: "loud", numeric: "yes", caseFirst: 1 };
    expect(byField(odd)).toEqual(byField({ locale: "en" }));
  });

  it("is no collation when it is no record or its locale is no text", () => {
    for (const collation of ["sv", { locale: 3 }, null])
      expect(byField(collation)).toEqual(byField());
    expect(byField()).toEqual(named(sortIds(snapshot.items, { keys: "name" }, ctx())));
  });
});

describe("a collation the runtime cannot build", () => {
  const request: Request = {
    source: { kind: "filter" },
    limit: 20,
    viewId: "v",
    seed: 1,
    clock: noon,
    sort: { keys: "name" },
    collation: { locale: "not a locale" },
  };

  it("makes the request absent, naming its locale", () => {
    const result = resolve(request, snapshot);
    expect(result.state).toBe("absent");
    expect(result.ids).toEqual([]);
    expect(result.absent).toEqual(["collation not a locale"]);
    expect(absentIn(request, snapshot)).toEqual(["collation not a locale"]);
    const blank = { ...request, collation: { locale: "" } };
    expect(absentIn(blank, snapshot)).toEqual(["collation (empty)"]);
  });

  it("orders a sort as without a collation", () => {
    expect(byField({ locale: "not a locale" })).toEqual(byField());
  });
});

describe("a collation, validated", () => {
  const request = { source: { kind: "filter" }, limit: 5, viewId: "v", seed: 1, clock: noon };
  const check = (collation: unknown) => validateRequest({ ...request, collation }, { fields });

  it("reports a locale the runtime cannot build", () => {
    expect(check({ locale: "not a locale" })).toEqual([
      {
        code: "collation.locale",
        severity: "error",
        path: ["collation", "locale"],
        found: "not a locale",
      },
    ]);
    expect(check({ locale: "pt-BR", sensitivity: "accent", numeric: true })).toEqual([]);
  });

  it("reports members of another kind and values outside a list", () => {
    expect(check("sv").map((d) => [d.code, d.path])).toEqual([["shape", ["collation"]]]);
    const odd = { locale: 3, sensitivity: "loud", caseFirst: "upper", ignorePunctuation: "no" };
    expect(check(odd).map((d) => [d.code, d.path])).toEqual([
      ["shape", ["collation", "ignorePunctuation"]],
      ["shape", ["collation", "locale"]],
      ["shape", ["collation", "sensitivity"]],
    ]);
  });
});
