import { describe, expect, it } from "vitest";
import {
  absentIn,
  type Definitions,
  type FieldType,
  type Request,
  placeManually,
  resolve,
  type Sort,
  type SortContext,
  sortIds,
} from "../src";
import { byName, invented, names, world } from "./items";
import { noon, type Row, snapshotOf } from "./snapshot";

const fields: Record<string, FieldType> = {
  title: { kind: "string" },
  pages: { kind: "number" },
  read: { kind: "boolean" },
  level: { kind: "enum", values: ["low", "mid", "high"] },
  tags: { kind: "set" },
  bought: { kind: "datetime" },
};
const definitions: Definitions = { sorts: { byPages: { parts: [{ field: "pages" }] } } };
const sorted = (rows: Record<number, Row>, sort: Sort, extra: Partial<SortContext> = {}) =>
  sortIds(Object.keys(rows).map(Number), sort, {
    snapshot: snapshotOf(fields, rows),
    seed: 7,
    viewId: "row",
    definitions,
    ...extra,
  });

describe("what holds a sort key", () => {
  const rows = {
    1: { pages: 300, rank: 1 },
    2: { pages: 100, rank: 2 },
    3: { pages: 200, rank: 3 },
  };
  const byRank = (extra: object) => sorted(rows, { keys: "rank" }, extra);
  const defined = { sorts: { rank: { parts: [{ field: "pages" }] } } };
  const field = snapshotOf({ ...fields, rank: { kind: "number" } }, rows);
  const orders = { rank: [3, 2, 1] };

  it("reads a key as a definition, else a field, else a provider order", () => {
    expect(byRank({ definitions: defined, snapshot: field, orders })).toEqual([2, 3, 1]);
    expect(byRank({ snapshot: field, orders })).toEqual([1, 2, 3]);
    expect(byRank({ orders })).toEqual([3, 2, 1]);
  });

  it("reads an order-only key as itself, whatever else has its name", () => {
    const named = { sorts: { source_order: { parts: [{ field: "pages" }] } } };
    expect(sorted(rows, { keys: "source_order" }, { definitions: named })).toEqual([1, 2, 3]);
  });

  it("keeps the order for a blank key and for a key nothing holds", () => {
    expect(sorted(rows, { keys: "" })).toEqual([1, 2, 3]);
    expect(sorted(rows, { keys: "nothing", reverse: true })).toEqual([1, 2, 3]);
    expect(sorted(rows, { keys: ["", "nothing", "pages"] })).toEqual([2, 3, 1]);
  });
});

describe("a field key", () => {
  const none = { state: "unknown" };
  const columns: [string, unknown, unknown][] = [
    ["pages", 100, 300],
    ["read", false, true],
    ["level", "low", "high"],
    ["tags", ["sea"], ["sea", "war", "home"]],
    ["bought", Date.parse("2026-01-05T00:00:00Z"), Date.parse("2026-03-05T00:00:00Z")],
  ];

  it.each(columns)("orders by %s, the items without a value last both ways", (field, low, high) => {
    const rows = {
      1: { [field]: high },
      2: { [field]: none },
      3: { [field]: low },
      4: { [field]: high },
      5: {},
    };
    expect(sorted(rows, { keys: field })).toEqual([3, 1, 4, 2, 5]);
    expect(sorted(rows, { keys: field, reverse: true })).toEqual([1, 4, 3, 2, 5]);
  });

  it("orders text by the runtime's default collation", () => {
    const titles = ["résumé", "Resume", "resume", "RESUME", "resumé"];
    const rows = Object.fromEntries(titles.map((title, i) => [i + 1, { title }]));
    const collated = [1, 2, 3, 4, 5].sort((a, b) =>
      (titles[a - 1] as string).localeCompare(titles[b - 1] as string),
    );
    expect(sorted(rows, { keys: "title" })).toEqual(collated);
  });

  it("orders an enum value outside the declared ones with the items without a value", () => {
    const rows = { 1: { level: "high" }, 2: { level: "epic" }, 3: { level: "low" }, 4: {} };
    expect(sorted(rows, { keys: "level" })).toEqual([3, 1, 2, 4]);
    expect(sorted(rows, { keys: "level", reverse: true })).toEqual([1, 3, 2, 4]);
  });

  it("gives a sort part's stand-in to a value not known, not to one outside the enum", () => {
    const byLevel = (descending: boolean): Partial<SortContext> => ({
      definitions: {
        sorts: { byLevel: { parts: [{ field: "level", descending, unknownAs: "mid" }] } },
      },
    });
    const rows = { 1: { level: "high" }, 2: { level: "epic" }, 3: {}, 4: { level: "low" } };
    expect(sorted(rows, { keys: "byLevel" }, byLevel(false))).toEqual([4, 3, 1, 2]);
    expect(sorted(rows, { keys: "byLevel" }, byLevel(true))).toEqual([1, 3, 4, 2]);
  });
});

describe("a defined key and the items without a value", () => {
  const rows = {
    1: { pages: 300, title: "b" },
    2: { pages: { state: "loading" }, title: "d" },
    3: { pages: 100, title: "c" },
    4: { pages: 300, title: "a" },
  };

  it("reverses the whole order when reversed alone, ties included", () => {
    expect(sorted(rows, { keys: "byPages" })).toEqual([3, 1, 4, 2]);
    expect(sorted(rows, { keys: "byPages", reverse: true })).toEqual([2, 4, 1, 3]);
  });

  it("keeps them last when reversed inside a chain, its ties falling to the next key", () => {
    const chain = { keys: ["byPages", "title"], reverse: [true, false] };
    expect(sorted(rows, chain)).toEqual([4, 1, 3, 2]);
    expect(sorted(rows, { ...chain, reverse: [true, true] })).toEqual([1, 4, 3, 2]);
  });

  it("orders each part the other way when reversed inside a chain", () => {
    const longest = { sorts: { longest: { parts: [{ field: "pages", descending: true }] } } };
    const chain = { keys: ["longest", "title"], reverse: [true, false] };
    expect(sorted(rows, chain, { definitions: longest })).toEqual([3, 4, 1, 2]);
  });

  it("keeps them last under a reversed field key in the same chain", () => {
    expect(sorted(rows, { keys: ["pages", "title"], reverse: [true, false] })).toEqual([
      4, 1, 3, 2,
    ]);
  });
});

describe("a chain", () => {
  const rows = {
    1: { pages: 300, title: "b" },
    2: { pages: 100, title: "c" },
    3: { pages: 300, title: "a" },
  };

  it("skips the order-only keys", () => {
    const keys = ["source_order", "random", "manual", "title"];
    expect(sorted(rows, { keys, reverse: [true, true, true, false] })).toEqual([3, 1, 2]);
    expect(sorted(rows, { keys: ["random", "manual", "source_order"], reverse: true })).toEqual([
      1, 2, 3,
    ]);
  });

  it("reads one reverse flag for every key", () => {
    expect(sorted(rows, { keys: ["pages", "title"], reverse: true })).toEqual([1, 3, 2]);
  });
});

describe("a name sort that holds the manual key", () => {
  const circular = { keys: "manual" };
  const beforePages = { keys: ["manual", "pages"] };
  const rows = { 1: { pages: 300 }, 2: { pages: 100 } };
  const request = (nameSort: Sort, sort: Sort = circular): Request => ({
    source: { kind: "provided", id: "shelf", family: "stock", items: [1, 2] },
    limit: 5,
    sort,
    nameSort,
    viewId: "row",
    seed: 7,
    clock: noon,
  });

  it("keeps the order the items came in when the key is alone in it", () => {
    expect(sorted(rows, circular, { nameSort: circular })).toEqual([1, 2]);
  });

  it("orders by the keys beside it", () => {
    expect(sorted(rows, circular, { nameSort: beforePages })).toEqual([2, 1]);
  });

  it.each([circular, beforePages])("makes a manual view absent, naming the key", (nameSort) => {
    const snapshot = snapshotOf(fields, rows);
    const result = resolve(request(nameSort), snapshot);
    expect(result).toMatchObject({ ids: [], state: "absent", absent: ["sort manual"] });
    expect(absentIn(request(nameSort), snapshot)).toEqual(["sort manual"]);
  });

  it("makes a request absent even when nothing asks for the name sort", () => {
    const byPages = request(circular, { keys: "pages" });
    expect(absentIn(byPages, snapshotOf(fields, rows))).toEqual(["sort manual"]);
  });
});

describe("the random order", () => {
  const ids = [1, 2, 3, 4, 5, 6, 7, 8];
  const rows = Object.fromEntries(ids.map((id) => [id, {}]));
  const shuffled = (extra: object = {}, sort: Sort = { keys: "random" }) =>
    sorted(rows, sort, extra);

  it("is the pinned one for a seed, a view and a set of items", () => {
    expect(shuffled()).toEqual([6, 8, 4, 1, 2, 3, 5, 7]);
  });

  it("changes with the seed and with the view", () => {
    expect(shuffled({ seed: 8 })).toEqual([6, 7, 4, 1, 2, 8, 3, 5]);
    expect(shuffled({ viewId: "page" })).toEqual([4, 8, 6, 5, 2, 3, 7, 1]);
    expect(shuffled({ viewId: "étagère 棚" })).toEqual([6, 7, 1, 5, 8, 3, 4, 2]);
  });

  it("ignores the order the items came in and the reverse flag", () => {
    const ctx = { snapshot: snapshotOf(fields, rows), seed: 7, viewId: "row" };
    expect(sortIds([...ids].reverse(), { keys: "random" }, ctx)).toEqual(shuffled());
    expect(shuffled({}, { keys: "random", reverse: true })).toEqual(shuffled());
  });

  it("changes with the set of items", () => {
    const ctx = { snapshot: snapshotOf(fields, rows), seed: 7, viewId: "row" };
    const fewer = sortIds(ids.slice(0, 7), { keys: "random" }, ctx);
    expect(fewer).not.toEqual(shuffled().filter((id) => id !== 8));
    expect([...fewer].sort()).toEqual(ids.slice(0, 7));
  });
});

describe("placed items the base does not hold", () => {
  it("come out last from placeManually, which checks nothing; resolve drops what the library lacks", () => {
    expect(placeManually([1, 2], [404, 2, 505])).toEqual([2, 1, 404, 505]);
    const request: Request = {
      source: { kind: "provided", id: "shelf", family: "stock", items: [1, 2] },
      limit: 5,
      sort: { keys: "manual" },
      manualOrder: [404, 2],
      viewId: "row",
      seed: 7,
      clock: noon,
    };
    expect(resolve(request, snapshotOf(fields, { 1: {}, 2: {} })).ids).toEqual([2, 1]);
    expect(resolve(request, snapshotOf(fields, { 1: {}, 2: {}, 404: {} })).ids).toEqual([
      2, 1, 404,
    ]);
  });
});

describe("sorting", () => {
  it("keeps equal keys in their incoming order and reverses a single key whole", () => {
    const s = names([1, "B"], [2, "A"], [3, "B"]);
    const ctx = { snapshot: s, seed: 1, viewId: "s", definitions: invented };
    expect(sortIds([3, 1, 2], byName, ctx)).toEqual([2, 3, 1]);
    expect(sortIds([3, 1, 2], { ...byName, reverse: true }, ctx)).toEqual([1, 3, 2]);
  });

  it("puts items without a field's value last in both directions", () => {
    const s = world({
      1: { "item.playtime": 5 },
      2: { "item.playtime": { state: "unknown" } },
      3: { "item.playtime": 9 },
    });
    const ctx = { snapshot: s, seed: 1, viewId: "s" };
    expect(sortIds([1, 2, 3], { keys: "item.playtime" }, ctx)).toEqual([1, 3, 2]);
    expect(sortIds([1, 2, 3], { keys: "item.playtime", reverse: true }, ctx)).toEqual([3, 1, 2]);
  });

  it("gives the same random order for the same seed, view and items", () => {
    const ctx = { snapshot: names(), seed: 3, viewId: "s" };
    const ids = Array.from({ length: 20 }, (_, i) => i + 1);
    const once = sortIds(ids, { keys: "random" }, ctx);
    expect(sortIds([...ids].reverse(), { keys: "random" }, ctx)).toEqual(once);
    expect(sortIds(ids, { keys: "random" }, { ...ctx, seed: 4 })).not.toEqual(once);
    expect([...once].sort((a, b) => a - b)).toEqual(ids);
  });

  it("breaks ties with the next key of a chain and skips manual and random inside it", () => {
    const s = world({
      1: { "item.playtime": 5, "item.name": "B" },
      2: { "item.playtime": 5, "item.name": "A" },
      3: { "item.playtime": 9, "item.name": "C" },
    });
    const ctx = { snapshot: s, seed: 1, viewId: "s", definitions: invented };
    expect(sortIds([1, 2, 3], { keys: ["longest", "manual", "byName"] }, ctx)).toEqual([3, 2, 1]);
    expect(
      sortIds([1, 2, 3], { keys: ["longest", "byName"], reverse: [true, false] }, ctx),
    ).toEqual([2, 1, 3]);
  });

  it("orders a defined key by its parts, stand-ins and conditions, last the items with neither", () => {
    const s = world({
      1: { "item.playtime": 90, "item.name": "C" },
      2: { "item.playtime": { state: "unknown" }, "item.name": "A" },
      3: { "item.playtime": 30, "item.name": "B" },
      4: { "item.playtime": 90, "item.name": "D" },
    });
    const sorts = {
      ...invented.sorts,
      shortFirst: {
        parts: [
          {
            condition: {
              field: "item.playtime",
              operator: "lessThan",
              value: 60,
              ifUnknown: false,
            },
            descending: true,
          },
          { field: "item.playtime", descending: true },
        ],
      },
    } as const;
    const ctx = { snapshot: s, seed: 1, viewId: "s", definitions: { sorts } };
    expect(sortIds([1, 2, 3, 4], { keys: "longest" }, ctx)).toEqual([1, 4, 3, 2]);
    expect(sortIds([1, 2, 3, 4], { keys: "longest", reverse: true }, ctx)).toEqual([2, 3, 4, 1]);
    expect(sortIds([1, 2, 3, 4], { keys: "shortFirst" }, ctx)).toEqual([3, 1, 4, 2]);
  });
});

describe("sort keys beyond fields", () => {
  const s = world(
    {
      1: { "item.name": "b", "item.level": "high", "item.flag": true, "item.tags": ["x", "y"] },
      2: { "item.name": "a", "item.level": "low", "item.flag": false, "item.tags": ["x"] },
      3: { "item.name": "c", "item.level": "high", "item.flag": true, "item.tags": [] },
    },
    {
      "item.level": { kind: "enum", values: ["low", "high"] },
      "item.flag": { kind: "boolean" },
      "item.tags": { kind: "set" },
    },
  );
  const ctx = { snapshot: s, seed: 1, viewId: "s", orders: { rank: [3, 1] } };
  const order = (keys: string | string[], extra: object = {}, ids = [1, 2, 3]) =>
    sortIds(ids, { keys, ...extra }, ctx);

  it("orders by what a provider answered, the items it left out last", () => {
    expect(order("rank")).toEqual([3, 1, 2]);
    expect(order("rank", { reverse: true })).toEqual([2, 1, 3]);
  });

  it("orders enums by their listed values, flags false first and sets by their size", () => {
    expect(order("item.level")).toEqual([2, 1, 3]);
    expect(order("item.flag")).toEqual([2, 1, 3]);
    expect(order("item.tags")).toEqual([3, 2, 1]);
  });

  it("keeps or reverses the source order, and leaves an order nothing holds as it came", () => {
    expect(order("source_order", {}, [2, 3, 1])).toEqual([2, 3, 1]);
    expect(order("source_order", { reverse: true }, [2, 3, 1])).toEqual([1, 3, 2]);
    expect(order("nothing", {}, [2, 3, 1])).toEqual([2, 3, 1]);
    expect(order([], {}, [2, 3, 1])).toEqual([2, 3, 1]);
  });

  it("orders a lone manual key by name when there is one, else as it came", () => {
    expect(order("manual", {}, [3, 1, 2])).toEqual([3, 1, 2]);
    expect(
      sortIds([3, 1, 2], { keys: "manual" }, { ...ctx, nameSort: { keys: "item.name" } }),
    ).toEqual([2, 1, 3]);
  });

  it("reverses only the keys of a chain that say so, and ignores blank keys", () => {
    expect(order(["item.name", "random"], { reverse: [true] })).toEqual([3, 1, 2]);
    expect(order(["", "item.name"])).toEqual([2, 1, 3]);
  });
});

describe("the manual order", () => {
  it("places each item once, leaves hidden ones out and puts the ones outside the source last", () => {
    expect(placeManually([1, 2, 3], [3, 3, 9, 1], new Set([1]))).toEqual([3, 2, 9]);
  });

  it("leaves the base order as it is when nothing is placed", () => {
    expect(placeManually([2, 1], undefined)).toEqual([2, 1]);
    expect(placeManually([2, 1], [])).toEqual([2, 1]);
  });
});
