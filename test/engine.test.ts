import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  type AppId,
  type Cell,
  type Condition,
  type Definitions,
  evaluate,
  expandCondition,
  type FieldType,
  nextChange,
  passing,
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
        field: "game.playtime",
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
          field: "game.genres",
          operator: "hasAnyOf",
          value: { option: "tags" },
          ifUnknown: false,
        },
      },
      joined: true,
    },
    steamOnly: {
      condition: { field: "game.nonSteam", operator: "equals", value: false, unknownAs: false },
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
    byName: { parts: [{ field: "game.name", unknownAs: "" }] },
    longest: { parts: [{ field: "game.playtime", descending: true, unknownAs: 0 }] },
  },
};
const byName = { keys: "byName" };

type Row = Record<string, unknown>;

function world(rows: Record<AppId, Row>, fields: Record<string, FieldType> = {}): Snapshot {
  const types: Record<string, FieldType> = {
    "game.name": { kind: "string" },
    "game.nonSteam": { kind: "boolean" },
    "game.hidden": { kind: "boolean" },
    "game.playtime": { kind: "duration" },
    ...fields,
  };
  const cells = new Map<string, Map<AppId, Cell>>();
  for (const [id, row] of Object.entries(rows)) {
    for (const [field, value] of Object.entries(row)) {
      if (!cells.has(field)) cells.set(field, new Map());
      const cell: Cell =
        value && typeof value === "object" && "state" in value
          ? (value as Cell)
          : { state: "known", value: value as never };
      cells.get(field)?.set(Number(id), cell);
    }
  }
  return { apps: Object.keys(rows).map(Number), fields: types, cells };
}

const list = (apps: AppId[], family: "list" | "collection" | "external" = "list"): Source => ({
  kind: "provided",
  id: `l${apps.join("-")}`,
  family,
  apps,
});
const ask = (source: Source, extra: Partial<Request> = {}): Request => ({
  source,
  limit: 20,
  shelfId: "s",
  seed: 7,
  clock,
  definitions,
  nameSort: byName,
  ...extra,
});

const names = (...pairs: [AppId, string][]) =>
  world(Object.fromEntries(pairs.map(([id, name]) => [id, { "game.name": name }])));

describe("field conditions", () => {
  const s = world(
    {
      1: {
        "game.playtime": 30,
        "game.genres": ["RPG"],
        "game.lastPlayed": Date.parse("2026-10-14T08:00:00Z"),
      },
      2: { "game.playtime": { state: "stale", value: 300 }, "game.genres": [] },
      3: { "game.playtime": { state: "unknown" }, "game.genres": [] },
    },
    { "game.genres": { kind: "set" }, "game.lastPlayed": { kind: "datetime" } },
  );
  const at = (c: Condition, app: AppId) => evaluate(c, app, s, clock);

  it("compares known and stale values, and leaves the rest unknown, negated or not", () => {
    const short: Condition = { field: "game.playtime", operator: "lessThan", value: 60 };
    expect([at(short, 1), at(short, 2), at(short, 3)]).toEqual([true, false, undefined]);
    expect(at({ ...short, negate: true }, 3)).toBeUndefined();
    expect(at({ field: "game.playtime", operator: "isUnknown" }, 3)).toBe(true);
  });

  it("joins unknowns with three-valued logic", () => {
    const unknown: Condition = { field: "game.playtime", operator: "greaterThan", value: 1 };
    const no: Condition = { field: "game.genres", operator: "has", value: "Puzzle" };
    expect(at({ match: "all", conditions: [unknown, no] }, 3)).toBe(false);
    expect(at({ match: "any", conditions: [unknown, no] }, 3)).toBeUndefined();
    expect(at({ match: "any", conditions: [], negate: true }, 3)).toBe(true);
  });

  it("makes a wrong operator or value unknown", () => {
    expect(at({ field: "game.playtime", operator: "contains", value: "3" }, 1)).toBeUndefined();
    expect(at({ field: "game.playtime", operator: "lessThan", value: "60" }, 1)).toBeUndefined();
  });

  it("offers lists on numbers and text, patterns, every member of a set and times in ms", () => {
    const t = world(
      {
        1: { "game.name": "Moon Racer", "game.tags": ["Co-op", "RPG"], "game.seen": 1000 },
        2: { "game.name": "star", "game.tags": ["rpg"], "game.seen": 3000 },
      },
      {
        "game.tags": { kind: "set" },
        "game.seen": { kind: "datetime" },
        "game.id": { kind: "number" },
      },
    );
    const on = (c: Condition) => [1, 2].filter((app) => evaluate(c, app, t, clock) === true);
    expect(on({ field: "game.name", operator: "isAnyOf", value: ["STAR"] })).toEqual([2]);
    expect(on({ field: "game.name", operator: "matches", value: "racer$" })).toEqual([1]);
    expect(
      on({ field: "game.name", operator: "matches", value: "Racer$", matchCase: true }),
    ).toEqual([1]);
    expect(on({ field: "game.tags", operator: "hasAllOf", value: ["co-op", "rpg"] })).toEqual([1]);
    expect(on({ field: "game.tags", operator: "has", value: "RPG", matchCase: true })).toEqual([1]);
    expect(on({ field: "game.seen", operator: "greaterThan", value: 2000 })).toEqual([2]);
    expect(evaluate({ field: "game.name", operator: "matches", value: "(" }, 1, t, clock)).toBe(
      undefined,
    );
  });

  it("tests a stand-in or gives an answer for a value not known, before its negation", () => {
    const stand: Condition = {
      field: "game.playtime",
      operator: "lessThan",
      value: 60,
      unknownAs: 0,
    };
    expect(at(stand, 3)).toBe(true);
    expect(at({ ...stand, negate: true }, 3)).toBe(false);
    const answer: Condition = {
      field: "game.playtime",
      operator: "lessThan",
      value: 60,
      ifUnknown: false,
    };
    expect(at(answer, 3)).toBe(false);
    expect(at({ ...answer, negate: true }, 3)).toBe(true);
  });

  it("counts days in local time", () => {
    const yesterday: Condition = { field: "game.lastPlayed", operator: "withinLastDays", value: 1 };
    expect(at(yesterday, 1)).toBe(true);
    const west = { ...clock, offsetMinutes: -600 };
    expect(
      evaluate({ field: "game.lastPlayed", operator: "before", value: "2026-10-14" }, 1, s, west),
    ).toBe(true);
    expect(
      evaluate({ field: "game.lastPlayed", operator: "before", value: "2026-10-14" }, 1, s, clock),
    ).toBe(false);
    expect(
      evaluate({ field: "game.lastPlayed", operator: "after", value: "2026-10-13" }, 1, s, west),
    ).toBe(false);
  });
});

describe("reading a filter condition through its definition", () => {
  const s = world(
    {
      1: {
        "game.playtime": 30,
        "game.seen": Date.parse("2026-10-15T11:00:00Z"),
        "game.tags": ["a"],
        "game.genres": ["a"],
      },
      2: {
        "game.playtime": 600,
        "game.seen": Date.parse("2026-10-01T00:00:00Z"),
        "game.tags": ["b"],
        "game.genres": ["b"],
      },
      3: {
        "game.playtime": { state: "unknown" },
        "game.seen": { state: "unknown" },
        "game.tags": [],
        "game.genres": [],
      },
    },
    {
      "game.seen": { kind: "datetime" },
      "game.tags": { kind: "set" },
      "game.genres": { kind: "set" },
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
            field: "game.playtime",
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
            field: "game.seen",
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
            cases: { long: { field: "game.playtime", operator: "greaterThan", value: 60 } },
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
              each: { field: "game.tags", operator: "has", ifUnknown: false },
            },
            threshold: { option: "min", default: 1 },
          },
        },
        named: {
          condition: { field: "game.name", operator: "matches", value: { option: "pattern" } },
        },
      },
    };
    expect(on(read("among", { tags: ["a", "b"] }, defs))).toEqual([1, 2]);
    expect(on(read("among", { tags: ["a", "b"], min: 2 }, defs))).toEqual([]);
    const names = world({ 1: { "game.name": "Moon" }, 2: { "game.name": "Star" } });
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
    const flag: Condition = { field: "game.nonSteam", operator: "isKnown" };
    expect(nextChange(flag, 0, empty, at)).toBeUndefined();
    const shifted = { ...at, offsetMinutes: 330 };
    expect(nextChange(hours(9, 21), 0, empty, shifted)).toBe(Date.parse("2026-10-15T15:30:00Z"));
  });
});

describe("sorting", () => {
  it("keeps equal keys in their incoming order and reverses a single key whole", () => {
    const s = names([1, "B"], [2, "A"], [3, "B"]);
    const ctx = { snapshot: s, seed: 1, shelfId: "s", definitions };
    expect(sortIds([3, 1, 2], byName, ctx)).toEqual([2, 3, 1]);
    expect(sortIds([3, 1, 2], { ...byName, reverse: true }, ctx)).toEqual([1, 3, 2]);
  });

  it("puts apps without a field's value last in both directions", () => {
    const s = world({
      1: { "game.playtime": 5 },
      2: { "game.playtime": { state: "unknown" } },
      3: { "game.playtime": 9 },
    });
    const ctx = { snapshot: s, seed: 1, shelfId: "s" };
    expect(sortIds([1, 2, 3], { keys: "game.playtime" }, ctx)).toEqual([1, 3, 2]);
    expect(sortIds([1, 2, 3], { keys: "game.playtime", reverse: true }, ctx)).toEqual([3, 1, 2]);
  });

  it("gives the same random order for the same seed, shelf and apps", () => {
    const ctx = { snapshot: names(), seed: 3, shelfId: "s" };
    const ids = Array.from({ length: 20 }, (_, i) => i + 1);
    const once = sortIds(ids, { keys: "random" }, ctx);
    expect(sortIds([...ids].reverse(), { keys: "random" }, ctx)).toEqual(once);
    expect(sortIds(ids, { keys: "random" }, { ...ctx, seed: 4 })).not.toEqual(once);
    expect([...once].sort((a, b) => a - b)).toEqual(ids);
  });

  it("breaks ties with the next key of a chain and skips manual and random inside it", () => {
    const s = world({
      1: { "game.playtime": 5, "game.name": "B" },
      2: { "game.playtime": 5, "game.name": "A" },
      3: { "game.playtime": 9, "game.name": "C" },
    });
    const ctx = { snapshot: s, seed: 1, shelfId: "s", definitions };
    expect(sortIds([1, 2, 3], { keys: ["longest", "manual", "byName"] }, ctx)).toEqual([3, 2, 1]);
    expect(
      sortIds([1, 2, 3], { keys: ["longest", "byName"], reverse: [true, false] }, ctx),
    ).toEqual([2, 1, 3]);
  });

  it("orders a defined key by its parts, stand-ins and conditions, last the apps with neither", () => {
    const s = world({
      1: { "game.playtime": 90, "game.name": "C" },
      2: { "game.playtime": { state: "unknown" }, "game.name": "A" },
      3: { "game.playtime": 30, "game.name": "B" },
      4: { "game.playtime": 90, "game.name": "D" },
    });
    const sorts = {
      ...definitions.sorts,
      shortFirst: {
        parts: [
          {
            condition: {
              field: "game.playtime",
              operator: "lessThan",
              value: 60,
              ifUnknown: false,
            },
            descending: true,
          },
          { field: "game.playtime", descending: true },
        ],
      },
    } as const;
    const ctx = { snapshot: s, seed: 1, shelfId: "s", definitions: { sorts } };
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

  it("applies each child's own pick: its sort, its limit and its placed apps", () => {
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
      apps: [],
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

  it("leaves out of a joined result the apps that lack its data, negated or not", () => {
    const data = world(
      { 1: { "game.genres": ["RPG"] }, 2: { "game.genres": ["Puzzle"] }, 3: {} },
      { "game.genres": { kind: "set" } },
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
    const onlySteam: Source = { ...genres(), joinedFilter: { filter: "steamOnly" } } as Source;
    expect(resolve(ask(onlySteam), data).absent).toEqual(["joined-result condition steamOnly"]);
  });
});

describe("the result", () => {
  const s = names([1, "Moon"], [2, "Moon"], [3, "Star"], [4, "Moon"]);
  const shortcuts = world({
    1: { "game.name": "Moon", "game.nonSteam": true },
    2: { "game.name": "moon!", "game.nonSteam": true },
    3: { "game.name": "", "game.nonSteam": true },
    4: { "game.name": "Moon" },
  });

  it("keeps the first shortcut of a name and every Steam app, and lets a Steam app win the name option", () => {
    expect(resolve(ask(list([1, 2, 3, 4], "external")), shortcuts).ids).toEqual([1, 4]);
    expect(resolve(ask(list([1, 2, 4], "list"), { dedupeByName: true }), shortcuts).ids).toEqual([
      4,
    ]);
  });

  it("cuts at the limit and tells the total apart from the page", () => {
    const result = resolve(ask(list([1, 2, 3, 4], "collection"), { limit: 2 }), s);
    expect(result).toMatchObject({ ids: [1, 2], total: 4, state: "ready" });
  });

  it("weighs, prefers and excludes by the conditions a composite type holds", () => {
    const s = world({
      1: { "game.nonSteam": true, "game.hidden": false },
      2: { "game.nonSteam": false, "game.hidden": true },
    });
    const nonSteam: Condition = { field: "game.nonSteam", operator: "equals", value: true };
    const hidden: Condition = { field: "game.hidden", operator: "equals", value: true };
    const passed = (c: Condition) =>
      passing(expandCondition(c, definitions, clock), [1, 2], s, clock);
    const weighted = (weights: number[]): Condition => ({
      filter: "shared",
      options: { threshold: 2, conditions: [nonSteam, hidden], weights },
    });
    expect(passed(weighted([2, 1]))).toEqual([1]);
    expect(passed(weighted([1, 2]))).toEqual([2]);
    expect(passed({ filter: "either", options: { conditions: [nonSteam, hidden] } })).toEqual([
      1, 2,
    ]);
    expect(passed({ filter: "neither", options: { conditions: [nonSteam] } })).toEqual([2]);
    expect(passed({ filter: "either", options: { conditions: [] } })).toEqual([]);
    expect(passed({ filter: "neither", options: { conditions: [] } })).toEqual([1, 2]);
  });

  it("weighs an unknown member as either way, unknown when that decides", () => {
    const s = world({ 1: { "game.nonSteam": true, "game.hidden": { state: "unknown" } } });
    const nonSteam: Condition = { field: "game.nonSteam", operator: "equals", value: true };
    const hidden: Condition = { field: "game.hidden", operator: "equals", value: true };
    const group = (threshold: number): Condition => ({
      match: "weighted",
      conditions: [nonSteam, hidden],
      threshold,
    });
    expect([1, 2, 3].map((t) => evaluate(group(t), 1, s, clock))).toEqual([true, undefined, false]);
  });

  it("names what nothing holds and gives no app rather than widening", () => {
    const source: Source = {
      kind: "filter",
      condition: { match: "any", conditions: [{ filter: "nope" }, { filter: "steamOnly" }] },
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

  it("lays the manual order over the base sort, hidden apps left out", () => {
    const result = resolve(
      ask(list([4, 3, 2, 1]), { sort: { keys: "manual" }, manualOrder: [3, 9, 2], hidden: [2] }),
      s,
    );
    expect(result.ids).toEqual([3, 4, 1, 9]);
  });
});

describe("filter sources and composite filters", () => {
  const s = world({
    1: { "game.name": "C", "game.playtime": 30, "game.nonSteam": false },
    2: { "game.name": "A", "game.playtime": 10, "game.nonSteam": true },
    3: { "game.name": "B", "game.playtime": 20, "game.nonSteam": false },
  });
  const steam: Condition = {
    match: "all",
    conditions: [{ field: "game.nonSteam", operator: "equals", value: false }],
  };

  it("gives every app for a filter without a condition, with a sort of its own or not", () => {
    expect(resolve(ask({ kind: "filter" }), s).ids).toEqual([2, 3, 1]);
    expect(
      resolve(ask({ kind: "filter", condition: { match: "all", conditions: [] } }), s).ids,
    ).toEqual([2, 3, 1]);
    expect(resolve(ask({ kind: "filter", sort: byName }), s).ids).toEqual([2, 3, 1]);
  });

  it("orders a filter by its own sort, else by the sort it is given, else by name", () => {
    const shelf = { sort: { keys: "longest", reverse: true } };
    expect(resolve(ask({ kind: "filter", condition: steam }, shelf), s).ids).toEqual([3, 1]);
    expect(resolve(ask({ kind: "filter", condition: steam }), s).ids).toEqual([3, 1]);
    const own: Source = { kind: "filter", condition: steam, sort: { keys: "longest" } };
    expect(resolve(ask(own, { sort: { keys: "byName", reverse: true } }), s).ids).toEqual([3, 1]);
    const stated: Source = { ...own, sort: { keys: "longest", reverse: false } };
    expect(resolve(ask(stated, { sort: { keys: "byName", reverse: true } }), s).ids).toEqual([
      1, 3,
    ]);
  });

  it("holds a composite's child filter on every child, together with the child's own", () => {
    const online: Source = { kind: "provided", id: "o", family: "online", apps: [1, 2] };
    const same: Source = {
      kind: "provided",
      id: "c",
      family: "collection",
      apps: [3, 2],
      childFilter: steam,
    };
    const other = list([2], "collection");
    const source: Source = {
      kind: "composite",
      combine: "union",
      childFilter: steam,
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

describe("the Engine's boundary", () => {
  it("imports nothing from outside its folder", () => {
    const dir = join(import.meta.dirname, "..", "src");
    for (const name of readdirSync(dir)) {
      const text = readFileSync(join(dir, name), "utf8");
      for (const [, from] of text.matchAll(/from\s+"([^"]+)"/g))
        expect(from, name).toMatch(/^\.\/[a-z-]+$/);
    }
  });
});
