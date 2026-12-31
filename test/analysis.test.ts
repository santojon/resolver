import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  type Clock,
  type Condition,
  type Definitions,
  dependencies,
  expandCondition,
  holdsUntil,
  nextChange,
  type Request,
  resolve,
  type Schema,
  type Snapshot,
} from "../src";
import { request as drawnRequest, snapshot as drawnSnapshot } from "./arbitraries";
import { snapshotOf } from "./snapshot";
import { FAMILIES } from "./families";

type Members = Record<string, unknown>;

const schema: Schema = {
  fields: {
    title: { kind: "string" },
    pages: { kind: "number" },
    read: { kind: "boolean" },
    bought: { kind: "date" },
    opened: { kind: "datetime" },
    hidden: { kind: "boolean" },
    added: { kind: "boolean" },
    app: { kind: "string" },
  },
  roles: { name: "title", hidden: "hidden", added: "added", group: "app" },
};
const bare: Schema = { fields: schema.fields };

const clock: Clock = { now: Date.parse("2026-10-15T12:00:00Z"), offsetMinutes: 0 };
const base = { limit: 10, viewId: "v", seed: 1, clock, families: FAMILIES };
const ask = (part: Members, against: Schema = bare) =>
  dependencies(
    { source: { kind: "provided", id: "p", family: "stock" }, ...base, ...part } as Request,
    against,
  );
const onCondition = (condition: unknown, extra: Members = {}) =>
  ask({ source: { kind: "provided", id: "p", family: "stock", condition }, ...extra });
const all = (...conditions: unknown[]) => ({ match: "all", conditions });
const field = (name: string, operator: string, value?: unknown) => ({
  field: name,
  operator,
  value,
});
const HOUR = 3_600_000;
const NONE = { fields: [], orders: [], filters: [], sorts: [], clock: [] };

describe("what a request reads", () => {
  it("names each thing once, in code-unit order", () => {
    const condition = all(
      field("title", "isKnown"),
      field("pages", "isKnown"),
      field("title", "isKnown"),
    );
    const filters = all({ filter: "b" }, { filter: "a" }, { filter: "b" }, condition);
    expect(onCondition(filters, { sort: { keys: ["zeta", "alpha", "zeta", "pages"] } })).toEqual({
      ...NONE,
      fields: ["pages", "title"],
      orders: ["alpha", "zeta"],
      filters: ["a", "b"],
    });
  });

  it("reads nothing it cannot read, and throws for nothing", () => {
    const deepFrozen = (v: unknown) => Object.freeze(v);
    const values = [
      null,
      { source: { family: "stock" } },
      { source: { kind: "filter", condition: 3 } },
    ];
    for (const value of values.map(deepFrozen)) {
      expect(dependencies(value as Request, bare)).toEqual(NONE);
    }
    expect(
      dependencies({ source: { kind: "filter" } } as Request, null as unknown as Schema),
    ).toEqual(NONE);
  });

  it("reads every place a condition sits, and the fields a definition tests", () => {
    const definitions = {
      filters: { twice: { condition: all(field("pages", "isKnown"), field("read", "isKnown")) } },
    };
    const inner = {
      kind: "provided",
      id: "q",
      family: "stock",
      condition: field("opened", "isKnown"),
    };
    const source = {
      kind: "composite",
      combine: "union",
      childFilter: field("title", "isKnown"),
      joinedFilter: field("bought", "isKnown"),
      children: [
        { source: { kind: "composite", combine: "union", children: [{ source: inner }] } },
        {
          source: { kind: "provided", id: "r", family: "stock", childFilter: { filter: "twice" } },
        },
      ],
    };
    expect(ask({ source, definitions }).fields).toEqual([
      "bought",
      "opened",
      "pages",
      "read",
      "title",
    ]);
  });

  it("reads undeclared fields, fields sorted on and the parts of a sort definition", () => {
    const parts = [{ field: "pages" }, { condition: field("read", "equals", true) }];
    const request = {
      sort: { keys: ["mine", "title"] },
      definitions: { sorts: { mine: { parts } } },
    };
    expect(onCondition(field("author", "isKnown"), request)).toEqual({
      ...NONE,
      fields: ["author", "pages", "read", "title"],
      sorts: ["mine"],
    });
  });

  it.each([
    ["a name dedupe", { dedupeByName: true }, ["added", "title"]],
    ["a filter source", { source: { kind: "filter" } }, ["added", "app", "title"]],
    [
      "an album",
      { source: { kind: "provided", id: "c", family: "album" } },
      ["added", "app", "hidden", "title"],
    ],
    [
      "an album that keeps hidden items",
      { source: { kind: "provided", id: "c", family: "album", keepsHidden: true } },
      ["added", "app", "title"],
    ],
    ["a list", {}, []],
    [
      "a list whose policy leaves hidden items out",
      { source: { kind: "provided", id: "l", family: "stock", policy: { hidden: "leaveOut" } } },
      ["hidden"],
    ],
    [
      "an album that keeps hidden items but whose policy leaves them out",
      {
        source: {
          kind: "provided",
          id: "c",
          family: "album",
          keepsHidden: true,
          policy: { hidden: "leaveOut", dedupe: "none" },
        },
      },
      ["hidden"],
    ],
  ])("reads the role fields the rules of %s read", (_title, part, fields) => {
    expect(ask(part, schema).fields).toEqual(fields);
  });

  it("names the fields a key dedupe reads in by, among and prefer", () => {
    const dedupe = {
      by: ["pages", "shelf"],
      among: field("author", "isKnown"),
      keep: { prefer: field("year", "isKnown") },
    };
    const source = { kind: "provided", id: "p", items: [1], policy: { dedupe } };
    expect(ask({ source }).fields).toEqual(["author", "pages", "shelf", "year"]);
    const filter = { kind: "filter", policy: { dedupe: { by: "pages" }, hidden: "leaveOut" } };
    expect(ask({ source: filter }, schema).fields).toEqual(["hidden", "pages"]);
  });

  it("names as orders only the keys nothing else holds, carried or not", () => {
    const definitions = { sorts: { mine: { parts: [] } } };
    const sort = { keys: ["random", "mine", "pages", "rank"] };
    for (const orders of [undefined, { rank: [1] }]) {
      expect(ask({ sort, definitions, orders })).toEqual({
        ...NONE,
        fields: ["pages"],
        orders: ["rank"],
        sorts: ["mine"],
      });
    }
  });

  it("names filter types at any depth, held or not, those stored under an option included", () => {
    const definitions = {
      filters: { any: { condition: { match: "any", conditions: { option: "list" } } } },
    };
    const stored = {
      filter: "any",
      options: { list: [{ filter: "inner" }, field("pages", "isKnown")] },
    };
    const condition = all(
      { filter: "top" },
      all({ filter: "middle" }, all({ filter: "missing" }, stored)),
    );
    expect(onCondition(condition, { definitions }).filters).toEqual([
      "any",
      "inner",
      "middle",
      "missing",
      "top",
    ]);
  });

  it.each([
    [
      "a clock condition",
      { clock: "hour", operator: "isAnyOf", value: [9] },
      ["now", "offsetMinutes"],
    ],
    ["a day count", field("bought", "withinLastDays", 3), ["now", "offsetMinutes"]],
    ["a day bound on a date", field("bought", "before", "2026-01-01"), ["offsetMinutes"]],
    ["a range of numbers", field("pages", "between", [1, 2]), []],
    ["a time some seconds ago", { filter: "lately" }, ["now"]],
    ["a datetime against a constant", field("opened", "lessThan", 5), []],
  ])("reads the clock members %s reads", (_title, condition, members) => {
    const definitions = {
      filters: { lately: { condition: field("opened", "greaterThan", { secondsAgo: 60 }) } },
    };
    expect(onCondition(condition, { definitions }).clock).toEqual(members);
  });

  it("names an unread type and nothing of it, and every member of a group that fails early", () => {
    const definitions = {
      filters: { needs: { condition: field("pages", "lessThan", { option: "most" }) } },
    };
    const condition = all({ filter: "nowhere" }, { filter: "needs" });
    expect(onCondition(condition, { definitions })).toEqual({
      ...NONE,
      filters: ["needs", "nowhere"],
    });
    const failsFirst = all({ match: "any", conditions: [] }, field("pages", "isKnown"));
    expect(onCondition(failsFirst).fields).toEqual(["pages"]);
  });

  it("reads a sort part's time some seconds ago, and only a joined type on a joined filter", () => {
    const parts = [{ condition: field("opened", "greaterThan", { secondsAgo: 60 }) }];
    expect(
      ask({ sort: { keys: "recent" }, definitions: { sorts: { recent: { parts } } } }).clock,
    ).toEqual(["now"]);
    const definitions = { filters: { loose: { condition: field("read", "isKnown") } } };
    const source = {
      kind: "composite",
      combine: "union",
      children: [],
      joinedFilter: { filter: "loose" },
    };
    expect(ask({ source, definitions })).toEqual({ ...NONE, filters: ["loose"] });
  });
});

// A result written whole; nothing for a request whose definitions are not shaped as the types
// state, whose resolution may throw.
function outcome(r: Members, s: Snapshot): string | undefined {
  try {
    const result = resolve(r as unknown as Request, s);
    return JSON.stringify([result, [...result.from]]);
  } catch {
    return undefined;
  }
}

const kept = <T>(table: Readonly<Record<string, T>> | undefined, names: readonly string[]) =>
  Object.fromEntries(Object.entries(table ?? {}).filter(([name]) => names.includes(name)));
const moved = (read: boolean, by: number) => (read ? 0 : by);

// What a request does not read, changed: cells of the other fields left out, orders under the
// other keys swapped, definitions of the other names dropped, and the clock members it does not
// read moved.
function unread(r: Members, s: Snapshot): [Members, Snapshot] {
  const read = dependencies(r as unknown as Request, s);
  const cells = new Map([...s.cells].filter(([name]) => read.fields.includes(name)));
  const { now, offsetMinutes } = r.clock as Clock;
  const definitions = (r.definitions ?? {}) as Definitions;
  const changed = {
    ...r,
    clock: {
      now: now + moved(read.clock.includes("now"), 5 * HOUR),
      offsetMinutes: offsetMinutes + moved(read.clock.includes("offsetMinutes"), 120),
    },
    orders: { ...kept(r.orders as Members, read.orders), elsewhere: [3, 2, 1] },
    definitions: {
      filters: kept(definitions.filters, read.filters),
      sorts: kept(definitions.sorts, read.sorts),
    },
  };
  return [changed, { ...s, cells }];
}

describe("what the lists leave out", () => {
  it("changes no result when it changes", () => {
    fc.assert(
      fc.property(drawnRequest, drawnSnapshot, (written, over) => {
        const before = outcome(written as Members, over);
        if (before === undefined) return;
        const [changed, other] = unread(written as Members, over);
        expect(outcome(changed, other)).toBe(before);
      }),
      { numRuns: 3000 },
    );
  });
});

const library = snapshotOf(schema.fields, {
  1: { pages: 3, bought: "2026-10-12", opened: Date.parse("2026-10-15T11:00:00Z") },
});
const hours = (value: number[]): Condition => ({ clock: "hour", operator: "isAnyOf", value });

describe("how long an answer holds", () => {
  it("gives the start of the local hour the answer changes at, or the last hour compared", () => {
    const india = { ...clock, offsetMinutes: 330 };
    expect(holdsUntil(hours([17, 18, 19]), 1, library, india)).toEqual({
      kind: "changes",
      at: Date.parse("2026-10-15T14:30:00Z"),
    });
    const inNineDays: Condition = { clock: "day", operator: "isAnyOf", value: ["10-24"] };
    expect(holdsUntil(inNineDays, 1, library, clock)).toEqual({
      kind: "horizon",
      at: clock.now + 192 * HOUR,
    });
  });

  it("holds always for what does not read now, or repeats every week", () => {
    const every = hours(Array.from({ length: 24 }, (_, i) => i));
    for (const c of [field("pages", "equals", 3), field("bought", "before", "2026-11-01"), every]) {
      expect(holdsUntil(c as Condition, 1, library, clock)).toEqual({ kind: "always" });
    }
    const firstOfMonth = { now: Date.parse("2026-10-01T12:00:00Z"), offsetMinutes: 0 };
    const month: Condition = { clock: "month", operator: "isAnyOf", value: [10] };
    expect(holdsUntil(month, 1, library, firstOfMonth)).toEqual({
      kind: "horizon",
      at: firstOfMonth.now + 192 * HOUR,
    });
  });

  it("follows a day count to the local midnight it ends at, at each offset", () => {
    const week = field("bought", "withinLastDays", 7) as Condition;
    expect(holdsUntil(week, 1, library, clock)).toEqual({
      kind: "changes",
      at: Date.parse("2026-10-20T00:00:00Z"),
    });
    const ahead = { ...clock, offsetMinutes: 600 };
    expect(holdsUntil(week, 1, library, ahead)).toEqual({
      kind: "changes",
      at: Date.parse("2026-10-19T14:00:00Z"),
    });
  });

  const lately: Definitions = {
    filters: {
      lately: { condition: field("opened", "greaterThan", { secondsAgo: 5400 }) as never },
    },
  };

  it("reads a filter condition through the definitions at each hour, and leaves it unread without", () => {
    const played: Condition = { filter: "lately" };
    expect(holdsUntil(played, 1, library, clock, lately)).toEqual({
      kind: "changes",
      at: clock.now + HOUR,
    });
    expect(holdsUntil(played, 1, library, clock)).toEqual({ kind: "always" });
    expect(holdsUntil(expandCondition(played, lately, clock), 1, library, clock)).toEqual({
      kind: "always",
    });
  });

  it("gives the next change only for an answer that changes", () => {
    expect(nextChange({ filter: "lately" }, 1, library, clock, lately)).toBe(clock.now + HOUR);
    expect(nextChange({ filter: "lately" }, 1, library, clock)).toBeUndefined();
    expect(nextChange(field("pages", "equals", 3) as Condition, 1, library, clock)).toBeUndefined();
    expect(
      nextChange({ clock: "day", operator: "isAnyOf", value: ["10-24"] }, 1, library, clock),
    ).toBeUndefined();
    const evening = hours([18]);
    expect(nextChange(evening, 1, library, clock)).toBe(nextChange(evening, 1, library, clock, {}));
    expect(nextChange(evening, 1, library, clock)).toBe(Date.parse("2026-10-15T18:00:00Z"));
  });

  it("sees no change that comes and goes within an hour", () => {
    const window: Condition = all(
      field("opened", "lessThan", { secondsAgo: 600 }),
      field("opened", "greaterThan", { secondsAgo: 2400 }),
    ) as Condition;
    const now = { filters: { window: { condition: window as never } } };
    const opened = snapshotOf(schema.fields, { 1: { opened: clock.now } });
    expect(holdsUntil({ filter: "window" }, 1, opened, clock, now)).toEqual({
      kind: "horizon",
      at: clock.now + 192 * HOUR,
    });
  });

  it("keeps the offset it is given over the whole span", () => {
    const summer = { now: Date.parse("2026-10-25T00:30:00Z"), offsetMinutes: 60 };
    expect(holdsUntil(hours([3]), 1, library, summer)).toEqual({
      kind: "changes",
      at: Date.parse("2026-10-25T02:00:00Z"),
    });
  });
});
