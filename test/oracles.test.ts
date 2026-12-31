// The engine's lookups, its patterns built once and its sort keys read once give what the plain
// way gives: a scan of each list, a pattern built for each test, a key read on each compare.
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  type Cell,
  type CompositeChild,
  evaluateField,
  type FieldCondition,
  type Request,
  resolve,
  type Snapshot,
  type Source,
  sortIds,
} from "../src";
import { noon, snapshotOf } from "./snapshot";

const ITEMS = Array.from({ length: 12 }, (_, i) => i + 1);
const library = snapshotOf(
  { pages: { kind: "number" } },
  Object.fromEntries(ITEMS.map((id) => [id, { pages: (id * 7) % 5 }])),
);

const ids = fc.array(fc.integer({ min: 1, max: 14 }), { maxLength: 14 });
const list = (items: number[]): Source => ({
  kind: "provided",
  id: "list",
  family: "stock",
  items,
});
const ask = (source: Source): Request => ({
  source,
  limit: 50,
  viewId: "row",
  seed: 7,
  clock: noon,
  sort: { keys: "source_order" },
});

describe("an intersection", () => {
  it("keeps what a scan of every other child keeps", () => {
    fc.assert(
      fc.property(fc.array(ids, { minLength: 1, maxLength: 4 }), (lists) => {
        const alone = lists.map((items) => resolve(ask(list(items)), library).ids);
        const [first = [], ...others] = alone;
        const scanned = first.filter((id) => others.every((other) => other.includes(id)));
        const children: CompositeChild[] = lists.map((items) => ({ source: list(items) }));
        const source: Source = { kind: "composite", combine: "intersection", children };
        expect(resolve(ask(source), library).ids).toEqual(scanned);
      }),
    );
  });
});

// The pattern test as it reads with a pattern built every time.
function builtEachTime(pattern: string, text: string, matchCase: boolean): boolean | undefined {
  try {
    return new RegExp(pattern, matchCase ? "" : "i").test(text);
  } catch {
    return undefined;
  }
}

const titled = (titles: string[]): Snapshot =>
  snapshotOf(
    { title: { kind: "string" } },
    Object.fromEntries(titles.map((title, i) => [i + 1, { title }])),
  );
const piece = fc.constantFrom("a", "B", "é", ".", "*", "+", "?", "^", "$", "(", ")", "[", "]", "|");
const pattern = fc.array(piece, { maxLength: 6 }).map((parts) => parts.join(""));
const text = fc.array(fc.constantFrom("a", "A", "b", "B", "é", "É", ".", "("), { maxLength: 6 });

describe("a pattern", () => {
  it("matches every item as one built for each test", () => {
    fc.assert(
      fc.property(
        pattern,
        fc.array(text, { minLength: 1, maxLength: 5 }),
        fc.boolean(),
        (p, t, c) => {
          const titles = t.map((chars) => chars.join(""));
          const s = titled(titles);
          const condition: FieldCondition = {
            field: "title",
            operator: "matches",
            value: p,
            matchCase: c,
          };
          const got = titles.map((_, i) => evaluateField(condition, i + 1, s, noon));
          expect(got).toEqual(titles.map((title) => builtEachTime(p, title, c)));
        },
      ),
    );
  });

  it("follows a condition changed after a test", () => {
    const s = titled(["Alpha"]);
    const condition = { field: "title", operator: "matches", value: "^a", matchCase: true };
    expect(evaluateField(condition, 1, s, noon)).toBe(false);
    condition.matchCase = false;
    expect(evaluateField(condition, 1, s, noon)).toBe(true);
    condition.value = "(";
    expect(evaluateField(condition, 1, s, noon)).toBeUndefined();
  });
});

// A snapshot whose cells count how often an item's value is read.
function counting(values: (number | undefined)[]): { s: Snapshot; reads: Map<number, number> } {
  const reads = new Map<number, number>();
  const rows = Object.fromEntries(
    values.map((pages, i) => [i + 1, pages === undefined ? {} : { pages }]),
  );
  const s = snapshotOf({ pages: { kind: "number" } }, rows);
  const cells = (s.cells.get("pages") ?? new Map()) as Map<number, Cell>;
  const get = cells.get.bind(cells);
  cells.get = (id: number) => {
    reads.set(id, (reads.get(id) ?? 0) + 1);
    return get(id);
  };
  return { s, reads };
}

// Values ascending, the items without one last, equal values in their incoming order.
function comparedEachTime(values: (number | undefined)[], descending: boolean): number[] {
  const at = (id: number) => values[id - 1];
  const missing = (id: number) => Number(at(id) === undefined);
  const sign = descending ? -1 : 1;
  const compare = (a: number, b: number) =>
    missing(a) - missing(b) || sign * ((at(a) ?? 0) - (at(b) ?? 0));
  return values.map((_, i) => i + 1).sort(compare);
}

describe("a field sort", () => {
  const values = fc.array(fc.option(fc.integer({ min: 0, max: 4 }), { nil: undefined }), {
    maxLength: 30,
  });

  it("orders as a compare that reads both keys each time", () => {
    fc.assert(
      fc.property(values, fc.boolean(), (v, reverse) => {
        const { s } = counting(v);
        const got = sortIds(
          s.items as number[],
          { keys: "pages", reverse },
          { snapshot: s, seed: 1, viewId: "row" },
        );
        expect(got).toEqual(comparedEachTime(v, reverse));
      }),
    );
  });

  it("reads each item's key once", () => {
    fc.assert(
      fc.property(values, (v) => {
        const { s, reads } = counting(v);
        sortIds(s.items as number[], { keys: "pages" }, { snapshot: s, seed: 1, viewId: "row" });
        for (const count of reads.values()) expect(count).toBe(1);
      }),
    );
  });
});
