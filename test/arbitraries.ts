// Requests and snapshots drawn at random over one schema: mostly what a careful caller writes,
// sometimes what a careless one does.
import * as fc from "fast-check";
import { OPERATORS, type Snapshot } from "../src";
import { FAMILIES } from "./families";
import { noon, snapshotOf } from "./snapshot";

export const fields = {
  title: { kind: "string" },
  pages: { kind: "number" },
  read: { kind: "boolean" },
  genre: { kind: "enum", values: ["novel", "essay"] },
  tags: { kind: "set" },
  published: { kind: "date" },
  opened: { kind: "datetime" },
  added: { kind: "boolean" },
  app: { kind: "string" },
} as const;

export const roles = { name: "title", hidden: "read", added: "added", group: "app" };

export const definitions = {
  filters: {
    short: { condition: { field: "pages", operator: "lessThan", value: { option: "pages" } } },
    pattern: {
      condition: {
        field: "title",
        operator: "matches",
        value: { option: "pattern", default: "a" },
      },
    },
    lacking: { condition: { field: "nope", operator: "isKnown" } },
    nested: { condition: { match: "all", conditions: { option: "conditions" } } },
    broken: { condition: { match: "all", conditions: 3 } },
    always: { condition: { match: "all", conditions: [] } },
    joined: { condition: { field: "read", operator: "equals", value: true }, joined: true },
    lately: {
      condition: {
        field: "opened",
        operator: "greaterThan",
        value: { secondsAgo: { option: "age", default: 3600 } },
      },
    },
    sized: {
      condition: {
        option: "size",
        cases: { small: { field: "pages", operator: "lessThan", value: 100 } },
        otherwise: { clock: "weekday", operator: "isAnyOf", value: [6] },
      },
    },
  },
  sorts: {
    mine: { parts: [{ field: "pages" }] },
    partial: {
      parts: [{ condition: { field: "pages", operator: "lessThan", value: { option: "n" } } }],
    },
    loose: { parts: 3 },
    recent: {
      parts: [
        { condition: { field: "opened", operator: "greaterThan", value: { secondsAgo: 86400 } } },
      ],
    },
  },
};

const VALUES = [
  0,
  1,
  5,
  -1,
  1.5,
  1e300,
  Number.NaN,
  "a",
  "(",
  "2026-01-01",
  "2026-13-45",
  "novel",
  "12-24",
  true,
  null,
  {},
  [],
  [1, 2],
  [2, 1],
  ["a"],
  ["novel", "poem"],
  ["2026-01-01", "2026-02-01"],
  [9, 17],
  ["12-24", "01-02"],
];
const value = fc.constantFrom(...VALUES);
const ALL_OPERATORS = [
  ...new Set(Object.values(OPERATORS).flat()),
  "isKnown",
  "isUnknown",
  "bogus",
];
// Mostly what a careful caller writes, sometimes what a careless one does, so that both clean
// and faulty requests come up often.
const rarely = (sound: fc.Arbitrary<unknown>, odd: fc.Arbitrary<unknown>) =>
  fc.oneof({ arbitrary: sound, weight: 6 }, { arbitrary: odd, weight: 1 });
const ids = fc.array(rarely(fc.constantFrom(1, 2, 3, 9), fc.constantFrom("a", Number.NaN, -0)), {
  maxLength: 3,
});

const SOUND_FIELDS = [
  { field: "pages", operator: "greaterThan", value: 5 },
  { field: "pages", operator: "between", value: [300, 100] },
  { field: "pages", operator: "isUnknown" },
  { field: "title", operator: "matches", value: "a" },
  { field: "title", operator: "contains", value: "A", matchMarks: false },
  { field: "genre", operator: "isAnyOf", value: ["poem"] },
  { field: "tags", operator: "has", value: "a" },
  { field: "published", operator: "withinLastDays", value: 3 },
  { field: "published", operator: "withinLastDays", value: 1e15 },
  { field: "published", operator: "after", value: "2026-13-45" },
  { field: "opened", operator: "lessThan", value: 5 },
  { field: "opened", operator: "before", value: "2026-10-15" },
  { field: "read", operator: "equals", value: true, unknownAs: false },
];
const SOUND_CLOCKS = [
  { clock: "hour", operator: "isAnyOf", value: [9, 25] },
  { clock: "day", operator: "within", value: ["12-24", "01-02"] },
  { clock: "weekday", operator: "within", value: [5, 1] },
  { clock: "month", operator: "isAnyOf", value: [] },
];

const fieldCondition = fc.record(
  {
    field: fc.constantFrom(...Object.keys(fields), "nope"),
    operator: fc.constantFrom(...ALL_OPERATORS),
    value,
    unknownAs: value,
    ifUnknown: fc.constantFrom(true, false, "x"),
    negate: fc.boolean(),
  },
  { requiredKeys: ["field", "operator"] },
);

const clockCondition = fc.record({
  clock: fc.constantFrom("hour", "weekday", "month", "day", "year"),
  operator: fc.constantFrom("isAnyOf", "within", "equals"),
  value,
});

export const { condition } = fc.letrec<{ condition: unknown; group: unknown; filter: unknown }>(
  (tie) => ({
    condition: fc.oneof(
      { depthSize: "small", withCrossShrink: true },
      rarely(fc.constantFrom(...SOUND_FIELDS), fieldCondition),
      rarely(fc.constantFrom(...SOUND_CLOCKS), clockCondition),
      tie("group"),
      tie("filter"),
    ),
    group: fc.record(
      {
        match: rarely(fc.constantFrom("all", "any", "weighted", "count"), fc.constant("some")),
        conditions: fc.array(tie("condition"), { maxLength: 3 }),
        weights: fc.oneof(value, fc.array(fc.integer({ min: -2, max: 3 }), { maxLength: 3 })),
        threshold: rarely(fc.constantFrom(0, 1, 2), value),
        atLeast: rarely(fc.constantFrom(null, 0, 1, 4), value),
        atMost: rarely(fc.constantFrom(null, -1, 1, 2), value),
      },
      { requiredKeys: ["match", "conditions"] },
    ),
    filter: fc.record(
      {
        filter: rarely(
          fc.constantFrom("pattern", "always", "nested", "joined", "short", "lately", "sized"),
          fc.constantFrom("lacking", "broken", "missing", "toString"),
        ),
        options: fc.record(
          {
            pages: rarely(fc.constantFrom(5, "7"), value),
            pattern: rarely(fc.constantFrom("b", "("), value),
            size: fc.constantFrom("small", "large"),
            conditions: fc.array(tie("condition"), { maxLength: 2 }),
          },
          { requiredKeys: [] },
        ),
      },
      { requiredKeys: ["filter"] },
    ),
  }),
);

const KEYS = [
  "title",
  "pages",
  "random",
  "manual",
  "source_order",
  "",
  "nope",
  "mine",
  "partial",
  "loose",
  "recent",
  "own",
];
const key = rarely(
  fc.constantFrom("title", "pages", "random", "source_order", "mine", "own", "recent"),
  fc.constantFrom(...KEYS),
);
const sort = fc.record(
  { keys: fc.oneof(key, fc.array(key, { minLength: 1, maxLength: 3 })), reverse: fc.boolean() },
  { requiredKeys: ["keys"] },
);

const keyDedupe = fc.record(
  {
    by: rarely(
      fc.constantFrom("title", ["title", "app"], "genre", "tags", "pages"),
      fc.constantFrom([], 3, "nope"),
    ),
    matchCase: fc.boolean(),
    matchMarks: fc.boolean(),
    keep: fc.oneof(fc.constantFrom("first", "last"), fc.record({ prefer: condition })),
    unkeyed: fc.constantFrom("keep", "leaveOut"),
    among: condition,
  },
  { requiredKeys: ["by"] },
);
const policy = fc.record(
  {
    membership: rarely(fc.constantFrom("library", "given", "libraryIfFiltered"), value),
    hidden: fc.constantFrom("leaveOut", "keep", "leaveOutUnlessAsked"),
    order: fc.constantFrom("sorted", "given", "givenIfManual"),
    condition: fc.constantFrom("read", "skip"),
    dedupe: fc.oneof(fc.constantFrom("none", "added"), keyDedupe),
    total: fc.constantFrom("counted", "given", "none"),
    slack: rarely(fc.constantFrom(0, 4, { ofLimit: 0.5, atLeast: 2 }, { ofLimit: 2 }), value),
    failure: fc.constantFrom("noItems", "items"),
  },
  { requiredKeys: [] },
);

const { source } = fc.letrec<{ source: unknown; child: unknown }>((tie) => ({
  source: fc.oneof(
    { depthSize: "small", withCrossShrink: true },
    fc.record({ kind: fc.constant("filter"), condition, sort, policy }, { requiredKeys: ["kind"] }),
    fc.record(
      {
        kind: fc.constant("provided"),
        id: fc.constantFrom("p", "q"),
        family: fc.constantFrom(...Object.keys(FAMILIES), "undeclared"),
        policy,
        keepsHidden: fc.boolean(),
        items: ids,
        state: fc.constantFrom("error", "offline"),
        total: fc.constantFrom(5, -1),
        condition,
        childFilter: condition,
      },
      { requiredKeys: ["kind", "id"] },
    ),
    fc.record(
      {
        kind: fc.constant("composite"),
        combine: fc.constantFrom("union", "intersection"),
        children: fc.array(tie("child"), { maxLength: 3 }),
        childFilter: condition,
        joinedFilter: condition,
      },
      { requiredKeys: ["kind", "combine", "children"] },
    ),
  ),
  child: fc.record(
    { source: tie("source"), sort, limit: fc.constantFrom(0, 2, -1), placed: ids },
    { requiredKeys: ["source"] },
  ),
}));

const CLOCKS = [noon, { now: 8.64e15, offsetMinutes: 60 }, { now: -1e20, offsetMinutes: 0 }];

export const request = fc.record(
  {
    source,
    limit: fc.constantFrom(10, 3, 0, -1, 1.5),
    viewId: fc.constant("v"),
    seed: fc.constant(1),
    clock: fc.constantFrom(...CLOCKS),
    sort,
    manualOrder: ids,
    manualBase: sort,
    hidden: ids,
    dedupeByName: fc.boolean(),
    pinned: ids,
    bounded: fc.boolean(),
    nameSort: sort,
    orders: fc.record({ own: ids }),
    definitions: fc.constant(definitions),
    families: fc.constant(FAMILIES),
  },
  { requiredKeys: ["source", "limit", "viewId", "seed", "clock"] },
);

const FITTING: Record<string, readonly unknown[]> = {
  title: ["A", "b"],
  pages: [3, 300],
  read: [true, false],
  genre: ["novel", "poem"],
  tags: [["a"], []],
  published: ["2026-01-01", 0],
  opened: [Date.parse("2026-10-15T08:00:00Z"), Date.parse("2026-10-14T23:00:00Z"), "2026-10-14"],
  added: [true, false],
  app: ["x", "y"],
};
const cell = (name: string) =>
  rarely(
    fc.constantFrom(...(FITTING[name] ?? [])),
    fc.constantFrom({ state: "unknown" }, { state: "error" }),
  );
const row = fc.record(Object.fromEntries(Object.keys(fields).map((name) => [name, cell(name)])), {
  requiredKeys: [],
});
export const snapshot = fc.tuple(row, row, row, fc.boolean()).map(
  ([a, b, c, loading]): Snapshot => ({
    ...snapshotOf(fields, { 1: a, 2: b, 3: c }, roles),
    ...(loading ? { loading } : {}),
  }),
);
