import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  type ItemId,
  type Cell,
  type Condition,
  type Definitions,
  evaluate,
  expandCondition,
  type FieldType,
  nextChange,
  passing,
  placeManually,
  type Request,
  resolve,
  type Snapshot,
  type Source,
  sortIds,
} from "../src";

const clock = { now: Date.parse("2026-10-15T12:00:00Z"), offsetMinutes: 0 };

// Invented filter types and sort keys, defined as a provider would define them.
const definitions: Definitions = {
  filters: {
    shortGame: {
      condition: {
        field: "item.playtime",
        operator: "lessThanOrEqual",
        value: { option: "hours", default: 2, times: 60 },
        unknownAs: 0,
      },
    },
    tagged: {
      condition: {
        option: "tags",
        ifMissing: { match: "all", conditions: [] },
        ifEmpty: { match: "all", conditions: [] },
        otherwise: {
          field: "item.genres",
          operator: "hasAnyOf",
          value: { option: "tags" },
          ifUnknown: false,
        },
      },
      joined: true,
    },
    catalogOnly: {
      condition: { field: "item.added", operator: "equals", value: false, unknownAs: false },
    },
    shared: {
      condition: {
        match: "weighted",
        conditions: { option: "conditions" },
        weights: { option: "weights" },
        threshold: { option: "threshold", default: 1 },
      },
    },
    either: { condition: { match: "any", conditions: { option: "conditions" } } },
    neither: { condition: { match: "any", conditions: { option: "conditions" }, negate: true } },
  },
  sorts: {
    byName: { parts: [{ field: "item.name", unknownAs: "" }] },
    longest: { parts: [{ field: "item.playtime", descending: true, unknownAs: 0 }] },
  },
};
const byName = { keys: "byName" };

type Row = Record<string, unknown>;

const roles = {
  name: "item.name",
  hidden: "item.hidden",
  added: "item.added",
  group: "item.group",
};

const cellOf = (value: unknown): Cell =>
  value && typeof value === "object" && "state" in value
    ? (value as Cell)
    : { state: "known", value: value as never };

function cellsOf(rows: Record<ItemId, Row>): Map<string, Map<ItemId, Cell>> {
  const cells = new Map<string, Map<ItemId, Cell>>();
  for (const [id, row] of Object.entries(rows)) {
    for (const [field, value] of Object.entries(row)) {
      const column = cells.get(field) ?? new Map<ItemId, Cell>();
      cells.set(field, column.set(Number(id), cellOf(value)));
    }
  }
  return cells;
}

function world(rows: Record<ItemId, Row>, fields: Record<string, FieldType> = {}): Snapshot {
  const types: Record<string, FieldType> = {
    "item.name": { kind: "string" },
    "item.added": { kind: "boolean" },
    "item.hidden": { kind: "boolean" },
    "item.group": { kind: "string" },
    "item.playtime": { kind: "duration" },
    ...fields,
  };
  return { items: Object.keys(rows).map(Number), fields: types, cells: cellsOf(rows), roles };
}

const list = (items: ItemId[], family: "list" | "collection" | "external" = "list"): Source => ({
  kind: "provided",
  id: `l${items.join("-")}`,
  family,
  items,
});
const ask = (source: Source, extra: Partial<Request> = {}): Request => ({
  source,
  limit: 20,
  viewId: "s",
  seed: 7,
  clock,
  definitions,
  nameSort: byName,
  ...extra,
});

const names = (...pairs: [ItemId, string][]) =>
  world(Object.fromEntries(pairs.map(([id, name]) => [id, { "item.name": name }])));

describe("field conditions", () => {
  const s = world(
    {
      1: {
        "item.playtime": 30,
        "item.genres": ["RPG"],
        "item.lastPlayed": Date.parse("2026-10-14T08:00:00Z"),
      },
      2: { "item.playtime": { state: "stale", value: 300 }, "item.genres": [] },
      3: { "item.playtime": { state: "unknown" }, "item.genres": [] },
    },
    { "item.genres": { kind: "set" }, "item.lastPlayed": { kind: "datetime" } },
  );
  const at = (c: Condition, item: ItemId) => evaluate(c, item, s, clock);

  it("compares known and stale values, and leaves the rest unknown, negated or not", () => {
    const short: Condition = { field: "item.playtime", operator: "lessThan", value: 60 };
    expect([at(short, 1), at(short, 2), at(short, 3)]).toEqual([true, false, undefined]);
    expect(at({ ...short, negate: true }, 3)).toBeUndefined();
    expect(at({ field: "item.playtime", operator: "isUnknown" }, 3)).toBe(true);
  });

  it("joins unknowns with three-valued logic", () => {
    const unknown: Condition = { field: "item.playtime", operator: "greaterThan", value: 1 };
    const no: Condition = { field: "item.genres", operator: "has", value: "Puzzle" };
    expect(at({ match: "all", conditions: [unknown, no] }, 3)).toBe(false);
    expect(at({ match: "any", conditions: [unknown, no] }, 3)).toBeUndefined();
    expect(at({ match: "any", conditions: [], negate: true }, 3)).toBe(true);
  });

  it("makes a wrong operator or value unknown", () => {
    expect(at({ field: "item.playtime", operator: "contains", value: "3" }, 1)).toBeUndefined();
    expect(at({ field: "item.playtime", operator: "lessThan", value: "60" }, 1)).toBeUndefined();
  });

  it("offers lists on numbers and text, patterns, every member of a set and times in ms", () => {
    const t = world(
      {
        1: { "item.name": "Moon Racer", "item.tags": ["Co-op", "RPG"], "item.seen": 1000 },
        2: { "item.name": "star", "item.tags": ["rpg"], "item.seen": 3000 },
      },
      {
        "item.tags": { kind: "set" },
        "item.seen": { kind: "datetime" },
        "item.id": { kind: "number" },
      },
    );
    const on = (c: Condition) => [1, 2].filter((item) => evaluate(c, item, t, clock) === true);
    expect(on({ field: "item.name", operator: "isAnyOf", value: ["STAR"] })).toEqual([2]);
    expect(on({ field: "item.name", operator: "matches", value: "racer$" })).toEqual([1]);
    expect(
      on({ field: "item.name", operator: "matches", value: "Racer$", matchCase: true }),
    ).toEqual([1]);
    expect(on({ field: "item.tags", operator: "hasAllOf", value: ["co-op", "rpg"] })).toEqual([1]);
    expect(on({ field: "item.tags", operator: "has", value: "RPG", matchCase: true })).toEqual([1]);
    expect(on({ field: "item.seen", operator: "greaterThan", value: 2000 })).toEqual([2]);
    expect(evaluate({ field: "item.name", operator: "matches", value: "(" }, 1, t, clock)).toBe(
      undefined,
    );
  });

  it("tests a stand-in or gives an answer for a value not known, before its negation", () => {
    const stand: Condition = {
      field: "item.playtime",
      operator: "lessThan",
      value: 60,
      unknownAs: 0,
    };
    expect(at(stand, 3)).toBe(true);
    expect(at({ ...stand, negate: true }, 3)).toBe(false);
    const answer: Condition = {
      field: "item.playtime",
      operator: "lessThan",
      value: 60,
      ifUnknown: false,
    };
    expect(at(answer, 3)).toBe(false);
    expect(at({ ...answer, negate: true }, 3)).toBe(true);
  });

  it("counts days in local time", () => {
    const yesterday: Condition = { field: "item.lastPlayed", operator: "withinLastDays", value: 1 };
    expect(at(yesterday, 1)).toBe(true);
    const west = { ...clock, offsetMinutes: -600 };
    expect(
      evaluate({ field: "item.lastPlayed", operator: "before", value: "2026-10-14" }, 1, s, west),
    ).toBe(true);
    expect(
      evaluate({ field: "item.lastPlayed", operator: "before", value: "2026-10-14" }, 1, s, clock),
    ).toBe(false);
    expect(
      evaluate({ field: "item.lastPlayed", operator: "after", value: "2026-10-13" }, 1, s, west),
    ).toBe(false);
  });
});

describe("reading a filter condition through its definition", () => {
  const s = world(
    {
      1: {
        "item.playtime": 30,
        "item.seen": Date.parse("2026-10-15T11:00:00Z"),
        "item.tags": ["a"],
        "item.genres": ["a"],
      },
      2: {
        "item.playtime": 600,
        "item.seen": Date.parse("2026-10-01T00:00:00Z"),
        "item.tags": ["b"],
        "item.genres": ["b"],
      },
      3: {
        "item.playtime": { state: "unknown" },
        "item.seen": { state: "unknown" },
        "item.tags": [],
        "item.genres": [],
      },
    },
    {
      "item.seen": { kind: "datetime" },
      "item.tags": { kind: "set" },
      "item.genres": { kind: "set" },
    },
  );
  const read = (filter: string, options: Record<string, unknown>, defs = definitions) =>
    expandCondition({ filter, options }, defs, clock);
  const on = (c: Condition) => passing(c, [1, 2, 3], s, clock);

  it("takes an option's default, multiplies it and reads a stored value of another kind as missing", () => {
    expect(on(read("shortGame", {}))).toEqual([1, 3]);
    expect(on(read("shortGame", { hours: 20 }))).toEqual([1, 2, 3]);
    expect(on(read("shortGame", { hours: "abc" }))).toEqual([1, 3]);
    expect(on(read("shortGame", { hours: "20" }))).toEqual([1, 2, 3]);
  });

  it("leaves a condition whose option a table does not name as stored", () => {
    const defs: Definitions = {
      filters: {
        level: {
          condition: {
            field: "item.playtime",
            operator: "greaterThan",
            value: { option: "level", map: { low: 10, high: 100 } },
          },
        },
      },
    };
    expect(on(read("level", { level: "high" }, defs))).toEqual([2]);
    expect(read("level", { level: "mid" }, defs)).toEqual({
      filter: "level",
      options: { level: "mid" },
    });
    expect(read("level", {}, defs)).toEqual({ filter: "level", options: {} });
  });

  it("reads a time some seconds before now, from the current second", () => {
    const defs: Definitions = {
      filters: {
        seenWithin: {
          condition: {
            field: "item.seen",
            operator: "greaterThanOrEqual",
            value: { secondsAgo: { option: "days", default: 1, times: 86_400 } },
            ifUnknown: false,
          },
        },
      },
    };
    expect(on(read("seenWithin", {}, defs))).toEqual([1]);
    expect(on(read("seenWithin", { days: 30 }, defs))).toEqual([1, 2]);
  });

  it("takes the branch of a choice, then missing, empty and any other value, passing with none", () => {
    expect(on(read("tagged", {}))).toEqual([1, 2, 3]);
    expect(on(read("tagged", { tags: [] }))).toEqual([1, 2, 3]);
    expect(on(read("tagged", { tags: ["A"] }))).toEqual([1]);
    expect(on(read("tagged", { tags: "b" }))).toEqual([2]);
    const defs: Definitions = {
      filters: {
        mode: {
          condition: {
            option: "mode",
            cases: { long: { field: "item.playtime", operator: "greaterThan", value: 60 } },
          },
        },
      },
    };
    expect(on(read("mode", { mode: "long" }, defs))).toEqual([2]);
    expect(on(read("mode", { mode: "other" }, defs))).toEqual([1, 2, 3]);
    expect(
      on(
        expandCondition({ filter: "mode", options: { mode: "other" }, negate: true }, defs, clock),
      ),
    ).toEqual([]);
  });

  it("holds one condition for each member of a stored list, and reads a broken pattern as empty", () => {
    const defs: Definitions = {
      filters: {
        among: {
          condition: {
            match: "weighted",
            conditions: {
              option: "tags",
              each: { field: "item.tags", operator: "has", ifUnknown: false },
            },
            threshold: { option: "min", default: 1 },
          },
        },
        named: {
          condition: { field: "item.name", operator: "matches", value: { option: "pattern" } },
        },
      },
    };
    expect(on(read("among", { tags: ["a", "b"] }, defs))).toEqual([1, 2]);
    expect(on(read("among", { tags: ["a", "b"], min: 2 }, defs))).toEqual([]);
    const names = world({ 1: { "item.name": "Moon" }, 2: { "item.name": "Star" } });
    const broken = expandCondition({ filter: "named", options: { pattern: "(" } }, defs, clock);
    expect(passing(broken, [1, 2], names, clock)).toEqual([1, 2]);
  });
});

describe("clock conditions", () => {
  const empty = world({ 0: {} });
  const on = (c: Condition, iso: string, offsetMinutes = 0) =>
    evaluate(c, 0, empty, { now: Date.parse(iso), offsetMinutes });
  const hours = (first: unknown, last: unknown): Condition => ({
    clock: "hour",
    operator: "within",
    value: [first, last],
  });

  it("passes an hour range up to its last hour, past midnight, and all day when the ends meet", () => {
    expect(on(hours(9, 17), "2026-10-15T09:00:00Z")).toBe(true);
    expect(on(hours(9, 17), "2026-10-15T17:00:00Z")).toBe(false);
    expect(on(hours(22, 2), "2026-10-15T01:30:00Z")).toBe(true);
    expect(on(hours(22, 2), "2026-10-15T12:00:00Z")).toBe(false);
    expect(on(hours(5, 5), "2026-10-15T12:00:00Z")).toBe(true);
    expect(on(hours(9, 17), "2026-10-15T07:00:00Z", 180)).toBe(true);
  });

  it("lists weekdays and months, and passes a day range through its last day and the new year", () => {
    const thursday = "2026-10-15T12:00:00Z";
    expect(on({ clock: "weekday", operator: "isAnyOf", value: [4] }, thursday)).toBe(true);
    expect(on({ clock: "weekday", operator: "isAnyOf", value: [0, 6] }, thursday)).toBe(false);
    expect(on({ clock: "month", operator: "isAnyOf", value: [10] }, thursday)).toBe(true);
    const october: Condition = { clock: "day", operator: "within", value: ["10-01", "10-31"] };
    expect(on(october, "2026-10-31T23:00:00Z")).toBe(true);
    const winter: Condition = { clock: "day", operator: "within", value: ["12-20", "01-05"] };
    expect([on(winter, "2026-12-25T12:00:00Z"), on(winter, "2027-01-05T12:00:00Z")]).toEqual([
      true,
      true,
    ]);
    expect(on(winter, "2027-01-06T12:00:00Z")).toBe(false);
  });

  it("is unknown for a value that does not fit, and negates the rest", () => {
    expect(on(hours("9", 17), "2026-10-15T12:00:00Z")).toBeUndefined();
    expect(on({ clock: "weekday", operator: "isAnyOf", value: 4 }, "2026-10-15T12:00:00Z")).toBe(
      undefined,
    );
    expect(on({ ...hours(9, 17), negate: true } as Condition, "2026-10-15T12:00:00Z")).toBe(false);
  });

  it("reads a list of stored options and the properties of each member of a stored list", () => {
    const defs: Definitions = {
      filters: {
        window: {
          condition: {
            clock: "hour",
            operator: "within",
            value: [
              { option: "start", default: 0 },
              { option: "end", default: 0 },
            ],
          },
        },
        anyRange: {
          condition: {
            match: "any",
            conditions: {
              option: "ranges",
              each: {
                clock: "day",
                operator: "within",
                value: [{ member: "start" }, { member: "end" }],
              },
            },
          },
        },
      },
    };
    const read = (filter: string, options: Record<string, unknown>, iso: string) =>
      on(
        expandCondition({ filter, options }, defs, { now: Date.parse(iso), offsetMinutes: 0 }),
        iso,
      );
    expect(read("window", { start: "14", end: 18 }, "2026-10-15T15:00:00Z")).toBe(true);
    const ranges = [{ start: "10-01" }, { start: "12-20", end: "01-05" }];
    expect(read("anyRange", { ranges }, "2026-10-15T12:00:00Z")).toBe(false);
    expect(read("anyRange", { ranges }, "2026-12-24T12:00:00Z")).toBe(true);
  });

  it("finds the next local hour at which a condition changes, and none without a clock", () => {
    const at = { now: Date.parse("2026-10-15T15:20:00Z"), offsetMinutes: 0 };
    expect(nextChange(hours(9, 18), 0, empty, at)).toBe(Date.parse("2026-10-15T18:00:00Z"));
    expect(nextChange(hours(5, 5), 0, empty, at)).toBeUndefined();
    const flag: Condition = { field: "item.added", operator: "isKnown" };
    expect(nextChange(flag, 0, empty, at)).toBeUndefined();
    const shifted = { ...at, offsetMinutes: 330 };
    expect(nextChange(hours(9, 21), 0, empty, shifted)).toBe(Date.parse("2026-10-15T15:30:00Z"));
  });
});

describe("sorting", () => {
  it("keeps equal keys in their incoming order and reverses a single key whole", () => {
    const s = names([1, "B"], [2, "A"], [3, "B"]);
    const ctx = { snapshot: s, seed: 1, viewId: "s", definitions };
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
    const ctx = { snapshot: s, seed: 1, viewId: "s", definitions };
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
      ...definitions.sorts,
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

describe("composites", () => {
  const s = names([1, "A"], [2, "B"], [3, "C"], [4, "D"], [5, "E"]);

  it("interleaves a union, concatenates it under the source order and keeps an intersection's first order", () => {
    const union = {
      kind: "composite",
      combine: "union",
      children: [{ source: list([1, 2]) }, { source: list([3, 2, 4]) }],
    } as const;
    expect(resolve(ask(union), s).ids).toEqual([1, 3, 2, 4]);
    expect(resolve(ask(union, { sort: { keys: "source_order" } }), s).ids).toEqual([1, 2, 3, 4]);
    const both = { ...union, combine: "intersection" } as const;
    expect(resolve(ask(both), s).ids).toEqual([2]);
  });

  it("applies each child's own pick: its sort, its limit and its placed items", () => {
    const source: Source = {
      kind: "composite",
      combine: "union",
      children: [
        { source: list([3, 1, 2]), sort: byName, limit: 2 },
        { source: list([5, 4]), sort: { keys: "manual" }, placed: [5, 9] },
      ],
    };
    expect(resolve(ask(source, { sort: { keys: "source_order" } }), s).ids).toEqual([1, 2, 5, 4]);
  });

  it("stops past four levels and at a cycle, with the state error", () => {
    let deep: Source = list([1]);
    for (let i = 0; i < 5; i++)
      deep = { kind: "composite", combine: "union", children: [{ source: deep }] };
    expect(resolve(ask(deep), s)).toMatchObject({ ids: [], state: "error" });
    const loop = {
      kind: "composite",
      combine: "union",
      children: [] as { source: Source }[],
    } as const;
    loop.children.push({ source: loop as unknown as Source });
    expect(resolve(ask(loop as unknown as Source), s).state).toBe("error");
  });

  it("keeps the other groups when a child fails, and tells the failure from an empty group", () => {
    const failing: Source = {
      kind: "provided",
      id: "x",
      family: "online",
      items: [],
      state: "error",
    };
    const source: Source = {
      kind: "composite",
      combine: "union",
      children: [{ source: failing }, { source: list([]) }, { source: list([2]) }],
    };
    const result = resolve(ask(source), s);
    expect(result.ids).toEqual([2]);
    expect(result.children.map((c) => c.state)).toEqual(["error", "empty", "ready"]);
    expect(result.from.get(2)).toBe(2);
  });

  it("leaves out of a joined result the items that lack its data, negated or not", () => {
    const data = world(
      { 1: { "item.genres": ["RPG"] }, 2: { "item.genres": ["Puzzle"] }, 3: {} },
      { "item.genres": { kind: "set" } },
    );
    const genres = (negate?: true): Source => ({
      kind: "composite",
      combine: "union",
      children: [{ source: list([1, 2, 3]) }],
      joinedFilter: {
        filter: "tagged",
        options: { tags: ["RPG"] },
        ...(negate ? { negate } : {}),
      },
    });
    expect(resolve(ask(genres()), data).ids).toEqual([1]);
    expect(resolve(ask(genres(true)), data).ids).toEqual([2]);
    const onlyCatalog: Source = { ...genres(), joinedFilter: { filter: "catalogOnly" } } as Source;
    expect(resolve(ask(onlyCatalog), data).absent).toEqual(["joined-result condition catalogOnly"]);
  });
});

describe("the result", () => {
  const s = names([1, "Moon"], [2, "Moon"], [3, "Star"], [4, "Moon"]);
  const added = world({
    1: { "item.name": "Moon", "item.added": true },
    2: { "item.name": "moon!", "item.added": true },
    3: { "item.name": "", "item.added": true },
    4: { "item.name": "Moon" },
  });

  it("keeps the first added item of a name and every other, which wins the name option", () => {
    expect(resolve(ask(list([1, 2, 3, 4], "external")), added).ids).toEqual([1, 4]);
    expect(resolve(ask(list([1, 2, 4], "list"), { dedupeByName: true }), added).ids).toEqual([4]);
  });

  it("compares an item with no known name as its id, after the prefix it is given", () => {
    const unnamed = world({ 1: {}, 2: { "item.name": "App 1" } });
    const ask12 = (extra: Partial<Request>) =>
      resolve(ask(list([1, 2]), { dedupeByName: true, ...extra }), unnamed).ids;
    expect(ask12({})).toEqual([1, 2]);
    expect(ask12({ unnamedPrefix: "App " })).toEqual([1]);
  });

  it("keeps added items of the same name that belong to different groups", () => {
    const grouped = world({
      1: { "item.name": "Moon", "item.added": true, "item.group": "a" },
      2: { "item.name": "Moon", "item.added": true, "item.group": "b" },
      3: { "item.name": "Moon", "item.added": true, "item.group": "a" },
    });
    expect(resolve(ask(list([1, 2, 3], "external")), grouped).ids).toEqual([1, 2]);
  });

  it("applies no rule whose field the snapshot does not name", () => {
    expect(resolve(ask(list([1, 2, 3, 4], "external")), { ...added, roles: {} }).ids).toHaveLength(
      4,
    );
    const hidden = world({ 1: { "item.hidden": true }, 2: {} });
    expect(resolve(ask(list([1, 2], "collection")), hidden).ids).toEqual([2]);
    expect(resolve(ask(list([1, 2], "collection")), { ...hidden, roles: {} }).ids).toEqual([1, 2]);
  });

  it("cuts at the limit and tells the total apart from the page", () => {
    const result = resolve(ask(list([1, 2, 3, 4], "collection"), { limit: 2 }), s);
    expect(result).toMatchObject({ ids: [1, 2], total: 4, state: "ready" });
  });

  it("weighs, prefers and excludes by the conditions a composite type holds", () => {
    const s = world({
      1: { "item.added": true, "item.hidden": false },
      2: { "item.added": false, "item.hidden": true },
    });
    const added: Condition = { field: "item.added", operator: "equals", value: true };
    const hidden: Condition = { field: "item.hidden", operator: "equals", value: true };
    const passed = (c: Condition) =>
      passing(expandCondition(c, definitions, clock), [1, 2], s, clock);
    const weighted = (weights: number[]): Condition => ({
      filter: "shared",
      options: { threshold: 2, conditions: [added, hidden], weights },
    });
    expect(passed(weighted([2, 1]))).toEqual([1]);
    expect(passed(weighted([1, 2]))).toEqual([2]);
    expect(passed({ filter: "either", options: { conditions: [added, hidden] } })).toEqual([1, 2]);
    expect(passed({ filter: "neither", options: { conditions: [added] } })).toEqual([2]);
    expect(passed({ filter: "either", options: { conditions: [] } })).toEqual([]);
    expect(passed({ filter: "neither", options: { conditions: [] } })).toEqual([1, 2]);
  });

  it("weighs an unknown member as either way, unknown when that decides", () => {
    const s = world({ 1: { "item.added": true, "item.hidden": { state: "unknown" } } });
    const added: Condition = { field: "item.added", operator: "equals", value: true };
    const hidden: Condition = { field: "item.hidden", operator: "equals", value: true };
    const group = (threshold: number): Condition => ({
      match: "weighted",
      conditions: [added, hidden],
      threshold,
    });
    expect([1, 2, 3].map((t) => evaluate(group(t), 1, s, clock))).toEqual([true, undefined, false]);
  });

  it("names what nothing holds and gives no item rather than widening", () => {
    const source: Source = {
      kind: "filter",
      condition: { match: "any", conditions: [{ filter: "nope" }, { filter: "catalogOnly" }] },
    };
    expect(resolve(ask(source), s)).toMatchObject({
      ids: [],
      state: "absent",
      absent: ["condition nope"],
    });
    expect(resolve(ask(list([1]), { sort: { keys: "nope" } }), s).absent).toEqual(["sort nope"]);
    expect(resolve(ask({ kind: "provided", id: "gone", family: "external" }), s).state).toBe(
      "absent",
    );
  });

  it("waits while the snapshot is loading, and moves its revision only when the answer changes", () => {
    expect(resolve(ask(list([1])), { ...s, loading: true }).state).toBe("loading");
    const a = resolve(ask(list([1, 3])), s);
    expect(resolve(ask(list([1, 3])), s).revision).toBe(a.revision);
    expect(resolve(ask(list([3, 1])), s).revision).not.toBe(a.revision);
  });

  it("lays the manual order over the base sort, hidden items left out", () => {
    const result = resolve(
      ask(list([4, 3, 2, 1]), { sort: { keys: "manual" }, manualOrder: [3, 9, 2], hidden: [2] }),
      s,
    );
    expect(result.ids).toEqual([3, 4, 1, 9]);
  });
});

describe("filter sources and composite filters", () => {
  const s = world({
    1: { "item.name": "C", "item.playtime": 30, "item.added": false },
    2: { "item.name": "A", "item.playtime": 10, "item.added": true },
    3: { "item.name": "B", "item.playtime": 20, "item.added": false },
  });
  const catalog: Condition = {
    match: "all",
    conditions: [{ field: "item.added", operator: "equals", value: false }],
  };

  it("gives every item for a filter without a condition, with a sort of its own or not", () => {
    expect(resolve(ask({ kind: "filter" }), s).ids).toEqual([2, 3, 1]);
    expect(
      resolve(ask({ kind: "filter", condition: { match: "all", conditions: [] } }), s).ids,
    ).toEqual([2, 3, 1]);
    expect(resolve(ask({ kind: "filter", sort: byName }), s).ids).toEqual([2, 3, 1]);
  });

  it("orders a filter by its own sort, else by the sort it is given, else by name", () => {
    const view = { sort: { keys: "longest", reverse: true } };
    expect(resolve(ask({ kind: "filter", condition: catalog }, view), s).ids).toEqual([3, 1]);
    expect(resolve(ask({ kind: "filter", condition: catalog }), s).ids).toEqual([3, 1]);
    const own: Source = { kind: "filter", condition: catalog, sort: { keys: "longest" } };
    expect(resolve(ask(own, { sort: { keys: "byName", reverse: true } }), s).ids).toEqual([3, 1]);
    const stated: Source = { ...own, sort: { keys: "longest", reverse: false } };
    expect(resolve(ask(stated, { sort: { keys: "byName", reverse: true } }), s).ids).toEqual([
      1, 3,
    ]);
  });

  it("holds a composite's child filter on every child, together with the child's own", () => {
    const online: Source = { kind: "provided", id: "o", family: "online", items: [1, 2] };
    const same: Source = {
      kind: "provided",
      id: "c",
      family: "collection",
      items: [3, 2],
      childFilter: catalog,
    };
    const other = list([2], "collection");
    const source: Source = {
      kind: "composite",
      combine: "union",
      childFilter: catalog,
      children: [{ source: online }, { source: same }, { source: other }],
    };
    expect(resolve(ask(source, { sort: { keys: "source_order" } }), s).ids).toEqual([1, 3]);
  });

  it("keeps a manual composite without a base in its combined order, each child in its own", () => {
    const source: Source = {
      kind: "composite",
      combine: "union",
      children: [{ source: list([1, 2]) }, { source: list([3]) }],
    };
    const manual = { sort: { keys: "manual" }, manualOrder: [3] };
    expect(resolve(ask(source, manual), s).ids).toEqual([3, 1, 2]);
    expect(resolve(ask(source, { ...manual, manualBase: byName }), s).ids).toEqual([3, 2, 1]);
    expect(resolve(ask(list([1, 2, 3]), manual), s).ids).toEqual([3, 2, 1]);
  });

  it("compares text without marks or punctuation when a condition says so", () => {
    const tags = world(
      { 1: { tags: ["Rogue-lite", "Café"] }, 2: { tags: ["Rogue lite"] } },
      {
        tags: { kind: "set" },
      },
    );
    const c: Condition = { field: "tags", operator: "hasAnyOf", value: ["CAFE!", "rogue-lite"] };
    expect(passing({ ...c, matchMarks: false }, [1, 2], tags, clock)).toEqual([1]);
    expect(passing(c, [1, 2], tags, clock)).toEqual([1]);
    expect(passing({ ...c, value: ["café"] }, [1, 2], tags, clock)).toEqual([1]);
    expect(passing({ ...c, value: ["cafe"] }, [1, 2], tags, clock)).toEqual([]);
  });
});

describe("field operators at their edges", () => {
  const t = world(
    {
      1: {
        "item.n": 5,
        "item.day": "2026-10-14",
        "item.seen": Date.parse("2026-10-14T08:00:00Z"),
        "item.name": "Moon Racer",
        "item.tags": ["Co-op", "RPG"],
        "item.ids": ["24", "37"],
        "item.level": "high",
        "item.flag": true,
      },
      2: { "item.day": "not a day", "item.seen": "later", "item.tags": [], "item.name": 7 },
      3: { "item.n": { state: "unknown" }, "item.flag": { state: "unknown" } },
    },
    {
      "item.n": { kind: "number" },
      "item.day": { kind: "date" },
      "item.seen": { kind: "datetime" },
      "item.tags": { kind: "set" },
      "item.ids": { kind: "set" },
      "item.level": { kind: "enum", values: ["low", "high"] },
      "item.flag": { kind: "boolean" },
    },
  );
  const check = (field: string, operator: string, value?: unknown, item = 1) =>
    evaluate({ field, operator, value } as Condition, item, t, clock);

  it("compares numbers by range, equality and membership, and refuses malformed values", () => {
    expect(check("item.n", "between", [1, 10])).toBe(true);
    expect(check("item.n", "between", [6, 10])).toBe(false);
    expect(check("item.n", "between", [1])).toBeUndefined();
    expect(check("item.n", "between", "1-10")).toBeUndefined();
    expect(check("item.n", "equals", 5)).toBe(true);
    expect(check("item.n", "greaterThan", 5)).toBe(false);
    expect(check("item.n", "greaterThanOrEqual", 5)).toBe(true);
    expect(check("item.n", "lessThanOrEqual", 4)).toBe(false);
    expect(check("item.n", "isAnyOf", [1, 5])).toBe(true);
    expect(check("item.n", "isAnyOf", 5)).toBeUndefined();
  });

  it("compares days before, after, between and within the last days", () => {
    expect(check("item.day", "before", "2026-10-15")).toBe(true);
    expect(check("item.day", "after", "2026-10-13")).toBe(true);
    expect(check("item.day", "after", "2026-10-14")).toBe(false);
    expect(check("item.day", "between", ["2026-10-10", "2026-10-20"])).toBe(true);
    expect(check("item.day", "between", ["2026-10-15", "2026-10-20"])).toBe(false);
    expect(check("item.day", "withinLastDays", 3)).toBe(true);
    expect(check("item.day", "withinLastDays", 0)).toBe(false);
  });

  it("is unknown for days it cannot read", () => {
    expect(check("item.day", "between", "2026-10-10")).toBeUndefined();
    expect(check("item.day", "between", [1, 2])).toBeUndefined();
    expect(check("item.day", "before", "last week")).toBeUndefined();
    expect(check("item.day", "withinLastDays", -1)).toBeUndefined();
    expect(check("item.day", "withinLastDays", 1.5)).toBeUndefined();
    expect(check("item.day", "withinLastDays", "3")).toBeUndefined();
    expect(check("item.day", "equals", "2026-10-14")).toBeUndefined();
    expect(check("item.day", "before", "2026-10-15", 2)).toBeUndefined();
  });

  it("compares a time against day bounds, and refuses a time given as text", () => {
    expect(check("item.seen", "after", "2026-10-13")).toBe(true);
    expect(check("item.seen", "after", "2026-10-14")).toBe(false);
    expect(check("item.seen", "greaterThan", 0)).toBe(true);
    expect(check("item.seen", "greaterThan", 0, 2)).toBeUndefined();
  });

  it("matches text by prefix and part, and refuses what is not text", () => {
    expect(check("item.name", "startsWith", "moon")).toBe(true);
    expect(check("item.name", "startsWith", "racer")).toBe(false);
    expect(check("item.name", "contains", "RACER")).toBe(true);
    expect(check("item.name", "contains", 3)).toBeUndefined();
    expect(check("item.name", "isAnyOf", "Moon Racer")).toBeUndefined();
    expect(check("item.name", "contains", "moon", 2)).toBeUndefined();
  });

  it("tests sets for being empty, a member, any of and all of, and refuses malformed values", () => {
    expect(check("item.tags", "isEmpty")).toBe(false);
    expect(check("item.tags", "isEmpty", undefined, 2)).toBe(true);
    expect(check("item.tags", "has", "rpg")).toBe(true);
    expect(check("item.tags", "has", true)).toBeUndefined();
    expect(check("item.tags", "hasAnyOf", ["x", "rpg"])).toBe(true);
    expect(check("item.tags", "hasAnyOf", ["x"])).toBe(false);
    expect(check("item.tags", "hasAllOf", ["x", "rpg"])).toBe(false);
    expect(check("item.tags", "hasAnyOf", "rpg")).toBeUndefined();
    expect(check("item.n", "isEmpty")).toBeUndefined();
  });

  it("reads a number among the members asked for as its text", () => {
    expect(check("item.ids", "has", 24)).toBe(true);
    expect(check("item.ids", "has", 2)).toBe(false);
    expect(check("item.ids", "hasAnyOf", [2, 37])).toBe(true);
    expect(check("item.ids", "hasAllOf", [24, 37])).toBe(true);
    expect(check("item.ids", "hasAllOf", [24, "37"])).toBe(true);
    expect(check("item.ids", "hasAllOf", ["24", 39])).toBe(false);
    expect(check("item.ids", "has", Number.NaN)).toBeUndefined();
    expect(check("item.ids", "hasAnyOf", [24, true])).toBeUndefined();
  });

  it("tests an enum against its listed values and a flag against a flag", () => {
    expect(check("item.level", "isAnyOf", ["high"])).toBe(true);
    expect(check("item.level", "isAnyOf", ["low"])).toBe(false);
    expect(check("item.level", "isAnyOf", "high")).toBeUndefined();
    expect(check("item.flag", "equals", true)).toBe(true);
    expect(check("item.flag", "equals", false)).toBe(false);
    expect(check("item.flag", "equals", "yes")).toBeUndefined();
  });

  it("says known or unknown for any field, and unknown for a field the snapshot lacks", () => {
    expect(check("item.n", "isKnown")).toBe(true);
    expect(check("item.n", "isKnown", undefined, 3)).toBe(false);
    expect(check("item.nothing", "equals", 1)).toBeUndefined();
    expect(check("item.nothing", "isUnknown")).toBe(true);
  });

  it("gives no stand-in an operator the field does not offer", () => {
    const stand = { field: "item.flag", operator: "contains", value: "x", unknownAs: "x" };
    expect(evaluate(stand as Condition, 3, t, clock)).toBeUndefined();
    expect(check("item.n", "equals", 1, 3)).toBeUndefined();
  });
});

describe("clock conditions at their edges", () => {
  const on = (c: object) => evaluate(c as Condition, 1, world({ 1: {} }), clock);

  it("is unknown for a range that is not a pair of fitting values", () => {
    expect(on({ clock: "hour", operator: "within", value: [9] })).toBeUndefined();
    expect(on({ clock: "hour", operator: "within", value: ["9", "17"] })).toBeUndefined();
    expect(on({ clock: "day", operator: "within", value: [9, 17] })).toBeUndefined();
    expect(on({ clock: "hour", operator: "isAnyOf", value: 12 })).toBeUndefined();
    expect(on({ clock: "hour", operator: "equals", value: 12 })).toBeUndefined();
  });

  it("passes a day range that wraps the new year", () => {
    const wrap = { clock: "day", operator: "within", value: ["12-20", "01-10"] } as const;
    expect(on(wrap)).toBe(false);
    expect(on({ ...wrap, value: ["10-01", "10-31"] })).toBe(true);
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

describe("sources at their edges", () => {
  const s = world({
    1: { "item.name": "b", "item.added": true },
    2: { "item.name": "a" },
    3: { "item.name": "c", "item.added": true },
    4: { "item.added": true },
  });
  const provided = (family: "smart" | "tab", items: ItemId[]): Source => ({
    kind: "provided",
    id: `p${family}`,
    family,
    items,
  });

  it("orders a smart source by the sort it is given, and keeps its own order under a manual one", () => {
    const byTitle = ask(provided("smart", [3, 1, 2]), { sort: byName });
    expect(resolve(byTitle, s).ids).toEqual([2, 1, 3]);
    const manual = ask(provided("smart", [3, 1, 2]), {
      sort: { keys: "manual" },
      manualBase: { keys: "manual" },
      manualOrder: [2],
    });
    expect(resolve(manual, s).ids).toEqual([2, 3, 1]);
  });

  it("counts a total for a collection only", () => {
    expect(resolve(ask(provided("tab", [1, 2])), s).total).toBeUndefined();
  });

  it("drops an added item that has no name from a source that keeps each name once", () => {
    expect(resolve(ask(list([1, 3, 4], "external")), s).ids).toEqual([1, 3]);
  });

  it("sorts by a list of keys and resolves without any definitions", () => {
    const request = ask(list([3, 1, 2]), {
      definitions: undefined,
      nameSort: { keys: "item.name" },
      sort: { keys: ["item.name", "random"] },
    });
    expect(resolve(request, s).ids).toEqual([2, 1, 3]);
  });

  it("gives an empty state for a composite without children", () => {
    const none: Source = { kind: "composite", combine: "union", children: [] };
    expect(resolve(ask(none), s)).toMatchObject({ ids: [], state: "empty" });
  });

  it("keeps in an intersection the first group's items that every other group holds", () => {
    const common: Source = {
      kind: "composite",
      combine: "intersection",
      children: [
        { source: list([3, 1, 2]) },
        { source: list([2, 3, 4]) },
        { source: list([3, 2]) },
      ],
    };
    const request = ask(common, { sort: { keys: "source_order" } });
    expect(resolve(request, s)).toMatchObject({ ids: [3, 2] });
  });

  it("gives a filter child its own sort inside a composite, and drops the added items without a name", () => {
    const mixed: Source = {
      kind: "composite",
      combine: "union",
      children: [{ source: { kind: "filter" }, sort: { keys: "item.name", reverse: true } }],
    };
    expect(resolve(ask(mixed, { sort: { keys: "source_order" } }), s).ids).toEqual([3, 1, 2]);
  });

  it("reports the state of a child that is offline when nothing else is left", () => {
    const offline: Source = {
      kind: "provided",
      id: "o",
      family: "online",
      items: [],
      state: "offline",
    };
    const only: Source = { kind: "composite", combine: "union", children: [{ source: offline }] };
    expect(resolve(ask(only), s)).toMatchObject({ ids: [], state: "offline" });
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
