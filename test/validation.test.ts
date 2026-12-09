import { describe, expect, it } from "vitest";
import {
  type Diagnostic,
  type Schema,
  type ValidationOptions,
  validateRequest,
  validateSnapshot,
} from "../src";
import { noon, snapshotOf } from "./snapshot";

type Members = Record<string, unknown>;

const schema: Schema = {
  fields: {
    title: { kind: "string" },
    pages: { kind: "number" },
    read: { kind: "boolean" },
    genre: { kind: "enum", values: ["novel", "essay"] },
    tags: { kind: "set" },
    published: { kind: "date" },
    opened: { kind: "datetime" },
  },
  roles: { name: "title" },
};

const base = { source: { kind: "filter" }, limit: 10, viewId: "v", seed: 1, clock: noon };

const ask = (part: Members, options?: ValidationOptions, against: Schema = schema) =>
  validateRequest({ ...base, ...part }, against, options);
const pairs = (list: readonly Diagnostic[]) => list.map((d) => [d.code, d.path]);
const where = (part: Members, options?: ValidationOptions) => pairs(ask(part, options));

const filtered = (condition: unknown, extra: Members = {}) => ({
  source: { kind: "filter", condition },
  ...extra,
});
const onCondition = (condition: unknown, extra: Members = {}) => ask(filtered(condition, extra));
const at = (...steps: (string | number)[]) => ["source", "condition", ...steps];
const all = (...conditions: unknown[]) => ({ match: "all", conditions });
const field = (name: string, operator: string, value?: unknown, extra: Members = {}) => ({
  field: name,
  operator,
  value,
  ...extra,
});
const pages = (operator: string, value: unknown) => field("pages", operator, value);

function deepFreeze<T>(value: T, seen = new Set<unknown>()): T {
  if (value === null || typeof value !== "object" || seen.has(value)) return value;
  seen.add(value);
  for (const member of Object.values(value)) deepFreeze(member, seen);
  return Object.freeze(value);
}

describe("what a request is checked for", () => {
  it("finds nothing in a sound request or a sound snapshot", () => {
    const request = filtered(
      all(pages("greaterThan", 100), { clock: "hour", operator: "isAnyOf", value: [9] }),
      {
        sort: { keys: ["title", "pages"], reverse: [false, true] },
        nameSort: { keys: "title" },
        manualOrder: [3, 1],
        dedupeByName: true,
      },
    );
    expect(ask(request)).toEqual([]);
    expect(validateSnapshot(snapshotOf(schema.fields, { 1: { title: "A", pages: 3 } }))).toEqual(
      [],
    );
  });

  it("returns a list for any value, one that holds itself included, and writes nothing", () => {
    const loop: Members = { match: "all", conditions: [] };
    (loop.conditions as unknown[]).push(loop);
    const values = [
      null,
      3,
      "x",
      [1],
      {},
      { ...base, source: { kind: "filter", condition: loop } },
    ];
    for (const value of values.map((v) => deepFreeze(v))) {
      expect(Array.isArray(validateRequest(value, schema))).toBe(true);
      expect(Array.isArray(validateSnapshot(value))).toBe(true);
    }
  });

  it("orders findings by path, a number before a text, then by code", () => {
    const request = {
      ...filtered(field("nope", "isKnown")),
      limit: "x",
      manualOrder: [Number.NaN],
      sort: { keys: ["", "nope"] },
    };
    const expected = [
      ["shape", ["limit"]],
      ["id.invalid", ["manualOrder", 0]],
      ["sort.key.blank", ["sort", "keys", 0]],
      ["sort.key.unheld", ["sort", "keys", 1]],
      ["field.undeclared", ["source", "condition", "field"]],
    ];
    expect(where(request)).toEqual(expected);
    expect(ask(request)).toEqual(ask(request));
    const both = { filter: "nope", clock: "hour" };
    expect(pairs(onCondition(both))).toEqual([
      ["condition.kinds", at()],
      ["filter.undefined", at("filter")],
    ]);
  });

  it("leads the path to the smallest part at fault", () => {
    const deep = all(all(all(pages("equals", "ten"))));
    const source = {
      kind: "composite",
      combine: "union",
      children: [{ source: { kind: "filter", condition: deep } }],
    };
    expect(where({ source })).toEqual([
      [
        "value.unfit",
        [
          "source",
          "children",
          0,
          "source",
          "condition",
          "conditions",
          0,
          "conditions",
          0,
          "conditions",
          0,
          "value",
        ],
      ],
    ]);
  });

  it("gives shape for a member of another kind and checks nothing below it", () => {
    const below = { kind: "feed", condition: field("nope", "isKnown") };
    expect(ask({ limit: "ten", source: below })).toEqual([
      { code: "shape", severity: "error", path: ["limit"], expected: "number", found: "text" },
      {
        code: "shape",
        severity: "error",
        path: ["source", "kind"],
        expected: ["provided", "filter", "composite"],
        found: "feed",
      },
    ]);
    expect(onCondition({ ...pages("equals", 3), note: "kept by an editor" })).toEqual([]);
  });

  it("gives shape wherever a member is of another kind", () => {
    const source = {
      kind: "composite",
      combine: "union",
      children: [3, { source: { kind: "filter", condition: 3 } }],
    };
    const request = {
      source,
      hidden: "x",
      sort: { keys: [3] },
      manualBase: {},
      nameSort: { keys: "title", reverse: "yes" },
      orders: 3,
    };
    expect(ask(request)).toEqual([
      { code: "shape", severity: "error", path: ["hidden"], expected: "list", found: "text" },
      {
        code: "shape",
        severity: "error",
        path: ["manualBase", "keys"],
        expected: "list",
        found: "missing",
      },
      {
        code: "shape",
        severity: "error",
        path: ["nameSort", "reverse"],
        expected: "list",
        found: "text",
      },
      { code: "shape", severity: "error", path: ["orders"], expected: "record", found: "number" },
      {
        code: "shape",
        severity: "error",
        path: ["sort", "keys", 0],
        expected: "text",
        found: "number",
      },
      {
        code: "shape",
        severity: "error",
        path: ["source", "children", 0],
        expected: "record",
        found: "number",
      },
      {
        code: "shape",
        severity: "error",
        path: ["source", "children", 1, "source", "condition"],
        expected: "record",
        found: "number",
      },
    ]);
    expect(where({ sort: 3, manualBase: { keys: "title", reverse: [true] } })).toEqual([
      ["shape", ["sort"]],
    ]);
    expect(where(filtered({ operator: "equals" }))).toEqual([["shape", at("field")]]);
    expect(where(filtered(all({ match: "all", conditions: "x" }, { filter: 3 })))).toEqual([
      ["shape", at("conditions", 0, "conditions")],
      ["shape", at("conditions", 1, "filter")],
    ]);
    const composite = { kind: "composite", combine: "union", children: "x" };
    expect(where({ source: composite })).toEqual([["shape", ["source", "children"]]]);
  });

  it("names a value by its kind when it is no text, finite number or flag", () => {
    const odd = all(
      { clock: "hour", operator: "isAnyOf", value: [Symbol("x"), new Map(), -0] },
      field("title", "isAnyOf", ["a"]),
      field("published", "between", ["2026-02-30", "2026-01-01"]),
    );
    expect(ask(filtered(odd, { limit: Number.NEGATIVE_INFINITY }))).toEqual([
      { code: "limit.nothing", severity: "warning", path: ["limit"], found: "number" },
      {
        code: "clock.outOfRange",
        severity: "warning",
        path: at("conditions", 0, "value", 0),
        found: "other",
      },
      {
        code: "clock.outOfRange",
        severity: "warning",
        path: at("conditions", 0, "value", 1),
        found: "map",
      },
      { code: "range.reversed", severity: "warning", path: at("conditions", 2, "value") },
      {
        code: "day.outOfCalendar",
        severity: "warning",
        path: at("conditions", 2, "value", 0),
        found: "2026-02-30",
      },
    ]);
  });

  it("looks names up among a table's own members", () => {
    const names = ["constructor", "toString", "__proto__"];
    for (const name of names) {
      const request = filtered(all({ filter: name }, field(name, "isKnown")), {
        sort: { keys: [name] },
        definitions: { filters: {} },
        orders: {},
      });
      expect(pairs(ask(request))).toEqual([
        ["sort.key.unheld", ["sort", "keys", 0]],
        ["filter.undefined", at("conditions", 0, "filter")],
        ["field.undeclared", at("conditions", 1, "field")],
      ]);
    }
  });

  it("finds nothing once each table holds the name as its own", () => {
    for (const name of ["constructor", "toString", "__proto__"]) {
      const own = (value: unknown) => ({ [name]: value });
      const fields = { ...schema.fields, ...own({ kind: "number" }) };
      const request = filtered(all({ filter: name }, field(name, "isKnown")), {
        sort: { keys: [name] },
        definitions: { filters: own({ condition: pages("isKnown", undefined) }) },
        orders: own([1]),
      });
      expect(ask(request, undefined, { fields } as Schema)).toEqual([]);
    }
  });
});

describe("the budgets", () => {
  const leaves = (n: number, name = "nope") =>
    all(...Array.from({ length: n }, () => field(name, "isKnown")));

  it("stops the walk past the nodes it may read, keeping what came before", () => {
    const found = where(filtered(leaves(50)), { limits: { nodes: 20 } });
    expect(found.at(-1)).toEqual(["budget.nodes", at("conditions", 18)]);
    expect(found).toHaveLength(19);
    const big = where(filtered(leaves(10_001, "pages")));
    expect(big.filter(([code]) => code === "budget.nodes")).toHaveLength(1);
  });

  it("stops at the findings it may keep, with one more saying so", () => {
    const column = new Map(
      Array.from({ length: 2000 }, (_, i) => [i, { state: "known", value: "x" }]),
    );
    const snapshot = {
      items: [],
      fields: { pages: { kind: "number" } },
      cells: new Map([["pages", column]]),
    };
    const many = validateSnapshot(snapshot);
    expect(many).toHaveLength(1001);
    expect(many.filter((d) => d.code === "budget.diagnostics")).toEqual([
      { code: "budget.diagnostics", severity: "error", path: [], expected: 1000 },
    ]);
    expect(validateSnapshot(snapshot, { limits: { diagnostics: 10 } })).toHaveLength(11);
  });
});

describe("cycles and depth", () => {
  it("reports a group or a composite that holds itself where it comes up again", () => {
    const inner: Members = { match: "any", conditions: [] };
    const outer = all(inner);
    (inner.conditions as unknown[]).push(outer);
    expect(where(filtered(outer))).toEqual([
      ["condition.cycle", at("conditions", 0, "conditions", 0)],
    ]);
    const composite: Members = { kind: "composite", combine: "union", children: [] };
    (composite.children as unknown[]).push({ source: composite });
    expect(where({ source: composite })).toEqual([
      ["composite.cycle", ["source", "children", 0, "source"]],
    ]);
  });

  it("stops at the thirty-third group, checking nothing below it", () => {
    let condition: unknown = field("nope", "isKnown");
    for (let i = 0; i < 33; i++) condition = all(condition);
    const thirtyThird = at(...Array.from({ length: 32 }, () => ["conditions", 0]).flat());
    expect(ask(filtered(condition))).toEqual([
      { code: "condition.depth", severity: "error", path: thirtyThird, expected: 32 },
    ]);
  });

  it("stops at the fifth composite", () => {
    let source: unknown = { kind: "filter" };
    for (let i = 0; i < 5; i++)
      source = { kind: "composite", combine: "union", children: [{ source }] };
    const fifth = ["source", ...Array.from({ length: 4 }, () => ["children", 0, "source"]).flat()];
    expect(ask({ source })).toEqual([
      { code: "composite.depth", severity: "error", path: fifth, expected: 4 },
    ]);
  });
});

describe("field conditions", () => {
  it("reports a field the schema lacks whatever answers it", () => {
    for (const extra of [{}, { ifUnknown: true }]) {
      expect(onCondition(field("nope", "isKnown", undefined, extra))).toEqual([
        { code: "field.undeclared", severity: "error", path: at("field"), found: "nope" },
      ]);
    }
  });

  it("lists the operators a type offers when it lacks the one asked for", () => {
    expect(onCondition(field("read", "contains", "x"))).toEqual([
      {
        code: "operator.notOffered",
        severity: "error",
        path: at("operator"),
        expected: ["equals", "isKnown", "isUnknown"],
        found: "contains",
      },
    ]);
  });

  it.each([
    ["read", "equals", 1, "flag", "number"],
    ["pages", "equals", "3", "number", "text"],
    ["pages", "between", [1], "numberPair", "list"],
    ["pages", "isAnyOf", [1, "2"], "numberList", "list"],
    ["title", "contains", 3, "text", "number"],
    ["title", "isAnyOf", "a", "textList", "text"],
    ["title", "matches", null, "pattern", "null"],
    ["published", "before", "2026-1-1", "day", "text"],
    ["published", "between", ["2026-01-01"], "dayPair", "list"],
    ["published", "withinLastDays", -1, "dayCount", "number"],
    ["tags", "has", true, "member", "flag"],
    ["tags", "hasAnyOf", [{}], "memberList", "list"],
  ])("names the shape %s %s wants", (name, operator, value, expected, found) => {
    expect(onCondition(field(name, operator, value))).toEqual([
      { code: "value.unfit", severity: "error", path: at("value"), expected, found },
    ]);
  });

  it("reads no value for an operator that takes none", () => {
    expect(onCondition(field("tags", "isEmpty", 1))).toEqual([]);
  });

  it("checks a stand-in against the type and an unknown answer as a flag", () => {
    expect(onCondition(field("pages", "equals", 3, { unknownAs: "0", ifUnknown: "no" }))).toEqual([
      { code: "shape", severity: "error", path: at("ifUnknown"), expected: "flag", found: "text" },
      {
        code: "value.unfit",
        severity: "error",
        path: at("unknownAs"),
        expected: "number",
        found: "text",
      },
    ]);
  });

  it("reports a pattern that does not compile, or one longer than the limit", () => {
    const long = "a".repeat(300);
    expect(onCondition(field("title", "matches", "("))).toEqual([
      { code: "pattern.invalid", severity: "error", path: at("value") },
    ]);
    expect(onCondition(field("title", "matches", long))).toEqual([]);
    const limits = { limits: { patternLength: 200 } };
    expect(ask(filtered(field("title", "matches", long)), limits)).toEqual([
      { code: "pattern.tooLong", severity: "error", path: at("value"), expected: 200, found: 300 },
    ]);
  });

  it("warns of values that fit but say nothing", () => {
    const conditions = all(
      field("genre", "isAnyOf", ["novel", "poem"]),
      field("genre", "isKnown", undefined, { unknownAs: "poem" }),
      field("published", "after", "2026-13-45"),
      pages("between", [300, 100]),
      field("published", "between", ["2026-05-01", "2026-04-01"]),
    );
    expect(onCondition(conditions)).toEqual([
      {
        code: "enum.undeclared",
        severity: "warning",
        path: at("conditions", 0, "value", 1),
        found: "poem",
      },
      {
        code: "enum.undeclared",
        severity: "warning",
        path: at("conditions", 1, "unknownAs"),
        found: "poem",
      },
      {
        code: "day.outOfCalendar",
        severity: "warning",
        path: at("conditions", 2, "value"),
        found: "2026-13-45",
      },
      { code: "range.reversed", severity: "warning", path: at("conditions", 3, "value") },
      { code: "range.reversed", severity: "warning", path: at("conditions", 4, "value") },
    ]);
  });

  it("offers only the state operators on a field of a kind it does not know", () => {
    const fields = { odd: { kind: "colour" } } as unknown as Schema["fields"];
    expect(pairs(ask(filtered(field("odd", "equals", 1)), undefined, { fields }))).toEqual([
      ["operator.notOffered", at("operator")],
    ]);
    expect(ask(filtered(field("odd", "isKnown")), undefined, { fields })).toEqual([]);
  });
});

describe("clock conditions and groups", () => {
  const clock = (part: string, operator: string, value: unknown) => ({
    clock: part,
    operator,
    value,
  });

  it("checks the operator, the value and what the part takes", () => {
    const conditions = all(
      clock("hour", "equals", 3),
      clock("hour", "isAnyOf", 3),
      clock("day", "within", [1, 2]),
      clock("hour", "isAnyOf", [24, "9"]),
      clock("weekday", "within", [7, 1]),
      clock("month", "isAnyOf", [0]),
      clock("day", "isAnyOf", ["13-01", "02-29"]),
    );
    expect(onCondition(conditions)).toEqual([
      {
        code: "operator.notOffered",
        severity: "error",
        path: at("conditions", 0, "operator"),
        expected: ["isAnyOf", "within"],
        found: "equals",
      },
      {
        code: "value.unfit",
        severity: "error",
        path: at("conditions", 1, "value"),
        expected: "list",
        found: "number",
      },
      {
        code: "value.unfit",
        severity: "error",
        path: at("conditions", 2, "value"),
        expected: "textPair",
        found: "list",
      },
      {
        code: "clock.outOfRange",
        severity: "warning",
        path: at("conditions", 3, "value", 0),
        found: 24,
      },
      {
        code: "clock.outOfRange",
        severity: "warning",
        path: at("conditions", 3, "value", 1),
        found: "9",
      },
      {
        code: "clock.outOfRange",
        severity: "warning",
        path: at("conditions", 4, "value", 0),
        found: 7,
      },
      {
        code: "clock.outOfRange",
        severity: "warning",
        path: at("conditions", 5, "value", 0),
        found: 0,
      },
      {
        code: "clock.outOfRange",
        severity: "warning",
        path: at("conditions", 6, "value", 0),
        found: "13-01",
      },
    ]);
  });

  it("warns of a group without conditions and of a match none of the four", () => {
    expect(onCondition(all(all(), { match: "some", conditions: [pages("equals", 1)] }))).toEqual([
      { code: "group.empty", severity: "warning", path: at("conditions", 0) },
      {
        code: "group.match",
        severity: "warning",
        path: at("conditions", 1, "match"),
        expected: ["all", "any", "weighted", "count"],
        found: "some",
      },
    ]);
  });

  it("warns of weights and thresholds that cannot be read", () => {
    const weighted = (extra: Members) => ({
      match: "weighted",
      conditions: [pages("equals", 1)],
      ...extra,
    });
    const conditions = all(
      weighted({ weights: "1" }),
      weighted({ weights: [1, 2] }),
      weighted({ weights: [Number.POSITIVE_INFINITY] }),
      weighted({ threshold: "1" }),
    );
    expect(onCondition(conditions)).toEqual([
      { code: "group.weights", severity: "warning", path: at("conditions", 0, "weights") },
      { code: "group.weights", severity: "warning", path: at("conditions", 1, "weights") },
      { code: "group.weights", severity: "warning", path: at("conditions", 2, "weights") },
      {
        code: "group.threshold",
        severity: "warning",
        path: at("conditions", 3, "threshold"),
        found: "text",
      },
    ]);
  });

  it("reports count bounds that are no whole number, and bounds no count meets", () => {
    const count = (extra: Members) => ({
      match: "count",
      conditions: [pages("equals", 1), pages("equals", 2), pages("equals", 3)],
      ...extra,
    });
    const conditions = all(
      count({ atLeast: 1.5 }),
      count({ atLeast: "2" }),
      count({ atLeast: null }),
      count({ atLeast: 3, atMost: 2 }),
      count({ atLeast: 4 }),
      count({ atMost: -1 }),
    );
    expect(onCondition(conditions)).toEqual([
      {
        code: "count.bound.invalid",
        severity: "error",
        path: at("conditions", 0, "atLeast"),
        found: 1.5,
      },
      {
        code: "count.bound.invalid",
        severity: "error",
        path: at("conditions", 1, "atLeast"),
        found: "text",
      },
      { code: "count.unreachable", severity: "warning", path: at("conditions", 3) },
      { code: "count.unreachable", severity: "warning", path: at("conditions", 4) },
      { code: "count.unreachable", severity: "warning", path: at("conditions", 5) },
    ]);
  });

  it("warns of a condition carrying two kinds and checks it as the kind read", () => {
    const definitions = { filters: { fine: { condition: pages("isKnown", undefined) } } };
    const conditions = all(
      { filter: "fine", clock: "hour" },
      { clock: "hour", operator: "isAnyOf", value: [25], match: "all" },
      { filter: "fine", match: "all", field: "pages" },
    );
    expect(onCondition(conditions, { definitions })).toEqual([
      {
        code: "condition.kinds",
        severity: "warning",
        path: at("conditions", 0),
        expected: "filter",
        found: ["filter", "clock"],
      },
      {
        code: "condition.kinds",
        severity: "warning",
        path: at("conditions", 1),
        expected: "clock",
        found: ["clock", "group"],
      },
      {
        code: "clock.outOfRange",
        severity: "warning",
        path: at("conditions", 1, "value", 0),
        found: 25,
      },
      {
        code: "condition.kinds",
        severity: "warning",
        path: at("conditions", 2),
        expected: "filter",
        found: ["filter", "group", "field"],
      },
    ]);
  });
});

describe("filter conditions and definitions", () => {
  const definitions = {
    filters: {
      short: { condition: pages("lessThan", { option: "pages" }) },
      pattern: { condition: field("title", "matches", { option: "pattern", default: "x" }) },
      lacking: { condition: field("nope", "isKnown") },
      loose: { condition: pages("isKnown", undefined) },
      nested: { condition: { match: "all", conditions: { option: "conditions" } } },
      broken: { condition: { match: "all", conditions: 3 } },
      always: { condition: { match: "all", conditions: [] } },
      unread: { condition: field("nope", "isKnown", undefined, { ifUnknown: "x" }) },
    },
  };
  const filter = (type: string, options?: Members) => ({ filter: type, options });

  it("reports a type nothing defines, one off a joined filter, and readings that stop", () => {
    let nested: unknown = filter("loose");
    for (let i = 0; i < 40; i++) nested = filter("nested", { conditions: [nested] });
    const conditions = all(filter("missing"), filter("short"), filter("broken"), nested);
    expect(pairs(onCondition(conditions, { definitions }))).toEqual([
      ["filter.undefined", at("conditions", 0, "filter")],
      ["filter.unreadable", at("conditions", 1, "options", "pages")],
      ["filter.unreadable", at("conditions", 2)],
      ["filter.unreadable", at("conditions", 3)],
    ]);
    const joinedFilter = filter("loose");
    const source = {
      kind: "composite",
      combine: "union",
      children: [{ source: base.source }],
      joinedFilter,
    };
    expect(ask({ source, definitions })).toEqual([
      {
        code: "filter.notJoined",
        severity: "error",
        path: ["source", "joinedFilter", "filter"],
        found: "loose",
      },
    ]);
  });

  it("checks a reading at the stored filter condition, and nothing the request never names", () => {
    const conditions = all(
      filter("lacking"),
      filter("pattern", { pattern: "(" }),
      filter("always"),
    );
    expect(pairs(onCondition(conditions, { definitions }))).toEqual([
      ["field.undeclared", at("conditions", 0)],
      ["pattern.invalid", at("conditions", 1)],
    ]);
    expect(onCondition(filter("loose"), { definitions })).toEqual([]);
  });
});

describe("sorts", () => {
  const sortsAt = (keys: unknown) => ({
    sort: { keys },
    manualBase: { keys },
    nameSort: { keys },
    source: {
      kind: "composite",
      combine: "union",
      children: [{ source: { kind: "filter", sort: { keys } }, sort: { keys } }],
    },
  });
  const places = [
    ["sort"],
    ["manualBase"],
    ["nameSort"],
    ["source", "children", 0, "source", "sort"],
    ["source", "children", 0, "sort"],
  ];

  it("reports blank keys and keys nothing holds in each of the five places", () => {
    const found = where(sortsAt(["", "nope"]));
    for (const place of places) {
      expect(found).toContainEqual(["sort.key.blank", [...place, "keys", 0]]);
      expect(found).toContainEqual(["sort.key.unheld", [...place, "keys", 1]]);
    }
    expect(found).toHaveLength(10);
  });

  it("holds a key as a field, a provider order or a definition", () => {
    const definitions = { sorts: { mine: { parts: [{ field: "pages" }] } } };
    expect(
      ask({ ...sortsAt(["title", "mine", "own"]), orders: { own: [1] }, definitions }),
    ).toEqual([]);
  });

  it("refuses manual in the name sort and warns of order-only keys in a chain", () => {
    expect(where({ nameSort: { keys: "manual" } })).toEqual([
      ["sort.name.manual", ["nameSort", "keys"]],
    ]);
    expect(where({ nameSort: { keys: ["title", "manual"] } })).toEqual([
      ["sort.name.manual", ["nameSort", "keys", 1]],
    ]);
    expect(ask({ sort: { keys: ["title", "random"] } })).toEqual([
      {
        code: "sort.chain.orderOnly",
        severity: "warning",
        path: ["sort", "keys", 1],
        found: "random",
      },
    ]);
  });

  it("checks the parts of a sort definition the request reads at its key", () => {
    const parts = [{ field: "nope" }, { condition: pages("lessThan", { option: "pages" }) }];
    const definitions = { sorts: { mixed: { parts }, never: { parts: 3 } } };
    expect(ask({ sort: { keys: "mixed" }, definitions })).toEqual([
      { code: "field.undeclared", severity: "error", path: ["sort", "keys"], found: "nope" },
      { code: "sort.part.unreadable", severity: "warning", path: ["sort", "keys"] },
    ]);
  });

  it("gives shape for parts that are no list, a part that is no record, or one that cannot run", () => {
    const definitions = {
      sorts: { list: { parts: 3 }, part: { parts: [3] }, run: { parts: [{ condition: 3 }] } },
    };
    expect(ask({ sort: { keys: ["list", "part", "run"] }, definitions })).toEqual([
      {
        code: "shape",
        severity: "error",
        path: ["sort", "keys", 0],
        expected: "list",
        found: "number",
      },
      {
        code: "shape",
        severity: "error",
        path: ["sort", "keys", 1],
        expected: "record",
        found: "number",
      },
      {
        code: "shape",
        severity: "error",
        path: ["sort", "keys", 2],
        expected: "definition",
        found: "number",
      },
    ]);
  });
});

describe("the rest of a request", () => {
  it("warns of an empty composite, a limit that gives nothing and a name role missing", () => {
    expect(where({ source: { kind: "composite", combine: "union", children: [] } })).toEqual([
      ["composite.empty", ["source"]],
    ]);
    for (const limit of [0, -1]) {
      expect(ask({ limit })).toEqual([
        { code: "limit.nothing", severity: "warning", path: ["limit"], found: limit },
      ]);
    }
    expect(ask({ dedupeByName: true }, undefined, { fields: schema.fields })).toEqual([
      { code: "role.missing", severity: "warning", path: ["dedupeByName"], expected: "name" },
    ]);
  });

  it("reads a source's policy member by member", () => {
    const provided = (policy: unknown) => ({ source: { kind: "provided", id: "p", policy } });
    const policy = ["source", "policy"];
    expect(where(provided({ membership: "all", slack: -1, failure: "items" }))).toEqual([
      ["shape", [...policy, "membership"]],
      ["shape", [...policy, "slack"]],
    ]);
    expect(where(provided({ slack: 2.5, dedupe: "first" }))).toEqual([
      ["shape", [...policy, "dedupe"]],
      ["shape", [...policy, "slack"]],
    ]);
    const dedupe = [...policy, "dedupe"];
    const keyed = (rule: Members) => where(provided({ dedupe: rule }));
    expect(keyed({ by: [] })).toEqual([["shape", [...dedupe, "by"]]]);
    expect(keyed({ by: 3, keep: "best", unkeyed: "drop", matchCase: 1 })).toEqual([
      ["shape", [...dedupe, "by"]],
      ["shape", [...dedupe, "keep"]],
      ["shape", [...dedupe, "matchCase"]],
      ["shape", [...dedupe, "unkeyed"]],
    ]);
    expect(keyed({ by: ["title", "nope"], among: pages("has", 3) })).toEqual([
      ["operator.notOffered", [...dedupe, "among", "operator"]],
      ["field.undeclared", [...dedupe, "by", 1]],
    ]);
    expect(keyed({ by: "title", keep: { prefer: field("nope", "isKnown") } })).toEqual([
      ["field.undeclared", [...dedupe, "keep", "prefer", "field"]],
    ]);
    const filter = { source: { kind: "filter", policy: { hidden: "drop", total: "given" } } };
    expect(where(filter)).toEqual([["shape", [...policy, "hidden"]]]);
    expect(where({ source: { kind: "provided", id: "p", family: 3, total: "4" } })).toEqual([
      ["shape", ["source", "family"]],
      ["shape", ["source", "total"]],
    ]);
  });

  it("reads a slack that grows with the limit member by member", () => {
    const slack = (value: unknown) =>
      where({ source: { kind: "provided", id: "p", policy: { slack: value } } });
    const at = ["source", "policy", "slack"];
    expect(slack({ ofLimit: 0.5, atLeast: 10 })).toEqual([]);
    expect(slack({ ofLimit: 2 })).toEqual([]);
    expect(slack({ ofLimit: -1, atLeast: 2.5 })).toEqual([
      ["shape", [...at, "atLeast"]],
      ["shape", [...at, "ofLimit"]],
    ]);
    expect(slack({})).toEqual([["shape", [...at, "ofLimit"]]]);
    expect(slack("x")).toEqual([["shape", at]]);
  });

  it("warns of a family the request does not declare, and reads each declared one's policy", () => {
    const source = { kind: "provided", id: "p", family: "toString" };
    expect(ask({ source })).toEqual([
      {
        code: "family.undeclared",
        severity: "warning",
        path: ["source", "family"],
        found: "toString",
      },
    ]);
    const families = { toString: { hidden: "maybe" }, other: 3, keyed: { dedupe: { by: "nope" } } };
    expect(where({ source, families })).toEqual([
      ["field.undeclared", ["families", "keyed", "dedupe", "by"]],
      ["shape", ["families", "other"]],
      ["shape", ["families", "toString", "hidden"]],
    ]);
    expect(where({ source, families: [] })).toEqual([
      ["shape", ["families"]],
      ["family.undeclared", ["source", "family"]],
    ]);
  });

  it("reports ids no item can have, and one mix of numbers and texts", () => {
    const request = {
      manualOrder: [Number.NaN, -0, "", 4],
      hidden: [1, 2],
      orders: { own: ["a", "b"] },
    };
    expect(ask(request)).toEqual([
      { code: "id.invalid", severity: "error", path: ["manualOrder", 0], found: "number" },
      { code: "id.invalid", severity: "error", path: ["manualOrder", 1], found: "number" },
      { code: "id.invalid", severity: "error", path: ["manualOrder", 2], found: "" },
      { code: "id.mixed", severity: "error", path: ["orders", "own", 0] },
    ]);
  });

  it("reads the pinned items as ids and bounded as a flag", () => {
    expect(where({ pinned: [1, Number.NaN], bounded: "yes" })).toEqual([
      ["shape", ["bounded"]],
      ["id.invalid", ["pinned", 1]],
    ]);
    expect(ask({ pinned: [], bounded: true })).toEqual([]);
  });
});
