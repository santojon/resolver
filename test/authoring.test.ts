import { readFileSync } from "node:fs";
import { join } from "node:path";
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  authoring,
  type Condition,
  evaluate,
  type FieldCondition,
  type Request,
  resolve,
  type Schema,
  snapshotFrom,
} from "../src";
import { noon, snapshotOf } from "./snapshot";

const schema = {
  fields: {
    title: { kind: "string" },
    pages: { kind: "number" },
    finished: { kind: "boolean" },
    shelf: { kind: "enum", values: ["reading", "done"] },
    tags: { kind: "set", values: ["classic", "fantasy"] },
    labels: { kind: "set" },
    bought: { kind: "date" },
    opened: { kind: "datetime" },
  },
} as const satisfies Schema;

const q = authoring(schema);
const short = q.field("pages", "lessThan", 300);
const unfinished = q.field("finished", "equals", false);

describe("what each function gives", () => {
  it("is the data written by hand", () => {
    expect(short).toEqual({ field: "pages", operator: "lessThan", value: 300 });
    expect(q.field("title", "contains", "dune", { matchMarks: false, negate: true })).toEqual({
      field: "title",
      operator: "contains",
      value: "dune",
      matchMarks: false,
      negate: true,
    });
    expect(q.field("pages", "isKnown")).toEqual({ field: "pages", operator: "isKnown" });
    expect(q.field("tags", "isEmpty", { negate: true })).toEqual({
      field: "tags",
      operator: "isEmpty",
      negate: true,
    });
    expect(q.clock("hour", "within", [18, 23])).toEqual({
      clock: "hour",
      operator: "within",
      value: [18, 23],
    });
    expect(q.filter("recent", { days: 7 })).toEqual({ filter: "recent", options: { days: 7 } });
    expect(q.all(short, unfinished)).toEqual({ match: "all", conditions: [short, unfinished] });
    expect(q.any(short)).toEqual({ match: "any", conditions: [short] });
    expect(q.count({ atLeast: 1, atMost: 2 }, short, unfinished)).toEqual({
      match: "count",
      conditions: [short, unfinished],
      atLeast: 1,
      atMost: 2,
    });
  });

  it("gives sources and requests as written by hand", () => {
    const library = q.library(short, { sort: q.sort("title") });
    expect(library).toEqual({ kind: "filter", condition: short, sort: { keys: "title" } });
    expect(q.library()).toEqual({ kind: "filter" });
    const members: Request = { source: library, limit: 10, viewId: "v", seed: 1, clock: noon };
    expect(q.request(members)).toEqual(members);
    expect(q.request(members)).not.toBe(members);
  });

  it("leaves out every member the caller did not state", () => {
    const left = { negate: undefined, matchCase: undefined };
    expect(q.field("title", "contains", "a", left)).toEqual({
      field: "title",
      operator: "contains",
      value: "a",
    });
    expect(q.filter("recent")).toEqual({ filter: "recent" });
    expect(q.filter("recent", {})).toEqual({ filter: "recent" });
    expect(q.sort("title", "pages")).toEqual({ keys: ["title", "pages"] });
    expect(q.pick(q.library(), {})).toEqual({ source: { kind: "filter" } });
    const request = { source: q.library(), limit: 1, viewId: "v", seed: 1, clock: noon };
    expect(Object.keys(q.request({ ...request, sort: undefined }))).not.toContain("sort");
  });

  it("checks nothing, changes nothing given, and gives a new value each call", () => {
    const flags = Object.freeze({ negate: true });
    const items = Object.freeze([1, 2]);
    const loose = authoring();
    expect(loose.field(3 as unknown as string, "equals", true, flags)).toEqual({
      field: 3,
      operator: "equals",
      value: true,
      negate: true,
    });
    expect(q.count({ atLeast: "two" as unknown as number }, short)).toEqual({
      match: "count",
      conditions: [short],
      atLeast: "two",
    });
    expect(q.provided("p", items)).toEqual({ kind: "provided", id: "p", items: [1, 2] });
    expect(q.field("pages", "lessThan", 3)).not.toBe(q.field("pages", "lessThan", 3));
  });
});

const loose = authoring();

// The named counts with what each means for n members, over how many pass.
const NAMED: [
  string,
  (members: Condition[]) => Condition,
  (n: number) => (p: number) => boolean,
][] = [
  ["none", (m) => loose.none(...m), () => (p) => p === 0],
  ["notAll", (m) => loose.notAll(...m), (n) => (p) => p < n],
  ["exactly", (m) => loose.exactly(2, ...m), () => (p) => p === 2],
  ["atLeast", (m) => loose.atLeast(2, ...m), () => (p) => p >= 2],
  ["atMost", (m) => loose.atMost(2, ...m), () => (p) => p <= 2],
  ["majority", (m) => loose.majority(...m), (n) => (p) => p > n / 2],
];

type Truth = boolean | undefined;

function rowSnapshot(row: readonly Truth[]) {
  const fields = Object.fromEntries(row.map((_, i) => [`m${i}`, { kind: "boolean" as const }]));
  const cell = (truth: Truth) => (truth === undefined ? { state: "unknown" } : truth);
  return snapshotOf(fields, { 1: Object.fromEntries(row.map((t, i) => [`m${i}`, cell(t)])) });
}

// True when every count the unknown members allow holds, false when none does, else unknown.
function countAnswer(row: readonly Truth[], holds: (passing: number) => boolean): Truth {
  const known = row.filter((t) => t === true).length;
  const open = row.filter((t) => t === undefined).length;
  const answers = Array.from({ length: open + 1 }, (_, extra) => holds(known + extra));
  if (answers.every(Boolean)) return true;
  return answers.some(Boolean) ? undefined : false;
}

describe("groups", () => {
  it("weight only the members that carry a weight, a bare one counting 1", () => {
    expect(q.weighted(2, short, unfinished)).toEqual({
      match: "weighted",
      conditions: [short, unfinished],
      threshold: 2,
    });
    expect(q.weighted(2, short, [unfinished, 3], short)).toEqual({
      match: "weighted",
      conditions: [short, unfinished, short],
      weights: [1, 3, 1],
      threshold: 2,
    });
  });

  it("name counts as the bounds they mean", () => {
    const three: Condition[] = [short, unfinished, q.field("title", "contains", "a")];
    expect(q.none(...three)).toEqual({ match: "any", conditions: three, negate: true });
    expect(q.notAll(...three)).toEqual({ match: "all", conditions: three, negate: true });
    expect(q.exactly(2, ...three)).toEqual({
      match: "count",
      conditions: three,
      atLeast: 2,
      atMost: 2,
    });
    expect(q.atLeast(1, ...three)).toEqual({ match: "count", conditions: three, atLeast: 1 });
    expect(q.atMost(1, ...three)).toEqual({ match: "count", conditions: three, atMost: 1 });
    expect(q.majority(...three).atLeast).toBe(2);
    expect(q.majority(...three, short).atLeast).toBe(3);
    expect(q.majority().atLeast).toBe(1);
  });

  it("answer, over every truth of their members, what the named count means", () => {
    const truths = fc.constantFrom(true, false, undefined);
    fc.assert(
      fc.property(fc.array(truths, { maxLength: 4 }), (row) => {
        const s = rowSnapshot(row);
        const members = row.map((_, i) => loose.field(`m${i}`, "equals", true));
        for (const [name, build, holds] of NAMED) {
          const answer = evaluate(build(members), 1, s, noon);
          expect([name, answer]).toEqual([name, countAnswer(row, holds(row.length))]);
        }
      }),
    );
  });

  it("turn negation with not, and back", () => {
    const negated = q.field("pages", "lessThan", 300, { negate: true });
    for (const c of [short, q.clock("month", "isAnyOf", [12]), q.filter("recent"), q.all(short)]) {
      expect(q.not(c)).toEqual({ ...c, negate: true });
      expect(q.not(q.not(c))).toEqual(c);
    }
    expect(q.not(negated)).toEqual(short);
    expect(short).toEqual({ field: "pages", operator: "lessThan", value: 300 });
  });
});

describe("sorts and sources", () => {
  it("write reverse only for a reversed key", () => {
    expect(q.sort("title")).toEqual({ keys: "title" });
    expect(q.sort(q.reversed("bought"))).toEqual({ keys: "bought", reverse: true });
    expect(q.sort("shelf", "title")).toEqual({ keys: ["shelf", "title"] });
    expect(q.sort("shelf", q.reversed("bought"))).toEqual({
      keys: ["shelf", "bought"],
      reverse: [false, true],
    });
  });

  it("build composites of sources and picks", () => {
    const library = q.library(short);
    const page = q.provided("page", [3, 1]);
    expect(q.union([library, q.pick(page, { limit: 2 })])).toEqual({
      kind: "composite",
      combine: "union",
      children: [{ source: library }, { source: page, limit: 2 }],
    });
    expect(
      q.intersection([library, page], { childFilter: short, joinedFilter: unfinished }),
    ).toEqual({
      kind: "composite",
      combine: "intersection",
      children: [{ source: library }, { source: page }],
      childFilter: short,
      joinedFilter: unfinished,
    });
    expect(q.provided("gone", undefined, { state: "error" })).toEqual({
      kind: "provided",
      id: "gone",
      state: "error",
    });
  });
});

describe("the types", () => {
  it("accept only declared fields, offered operators and operands of their shape", () => {
    // @ts-expect-error: the schema declares no `author`
    q.field("author", "contains", "a");
    // @ts-expect-error: a number does not offer `contains`
    q.field("pages", "contains", "a");
    // @ts-expect-error: `lessThan` takes a number
    q.field("pages", "lessThan", "300");
    q.field("pages", "between", [1, 2]);
    q.field("pages", "isAnyOf", [1, 2]);
    q.field("finished", "equals", true);
    q.field("title", "matches", "^d");
    q.field("title", "isAnyOf", ["a"]);
    q.field("bought", "before", "2026-01-05");
    q.field("bought", "between", ["2026-01-01", "2026-01-31"]);
    q.field("opened", "withinLastDays", 7);
    q.field("opened", "greaterThan", 0);
    q.field("tags", "has", "classic");
    q.field("labels", "hasAnyOf", ["x", 3]);
    q.field("shelf", "isAnyOf", ["done"]);
    expect(true).toBe(true);
  });

  it("take declared values as members, no operand where the shape is none, and the field's stand-in", () => {
    // @ts-expect-error: `lost` is no value of the enum
    q.field("shelf", "isAnyOf", ["lost"]);
    // @ts-expect-error: the set states its values
    q.field("tags", "has", "horror");
    // @ts-expect-error: `isEmpty` takes no operand
    q.field("tags", "isEmpty", ["a"]);
    // @ts-expect-error: the stand-in of a number is a number
    q.field("pages", "lessThan", 3, { unknownAs: "3" });
    q.field("pages", "lessThan", 3, { unknownAs: 0 });
    expect(true).toBe(true);
  });

  it("take the values each part of the clock takes", () => {
    // @ts-expect-error: hours are numbers
    q.clock("hour", "isAnyOf", ["18"]);
    // @ts-expect-error: days are texts
    q.clock("day", "isAnyOf", [1225]);
    // @ts-expect-error: `within` takes a pair
    q.clock("month", "within", 12);
    q.clock("day", "within", ["12-01", "12-31"]);
    expect(true).toBe(true);
  });

  it("take anything without a schema or with a loose one, and give the data as given", () => {
    const loose = authoring();
    const plain: Schema = { fields: { pages: { kind: "number" } } };
    const typed = authoring(plain);
    expect(loose.field("anything", "contains", 3)).toEqual({
      field: "anything",
      operator: "contains",
      value: 3,
    });
    expect(typed.field("other", "lessThan", "x")).toEqual({
      field: "other",
      operator: "lessThan",
      value: "x",
    });
  });

  it("leave filter types, sort keys and registered operators as plain texts", () => {
    const registered: FieldCondition = { field: "pages", operator: "sameDecade", value: 1994 };
    expect(q.all(q.filter("anyType"), registered).conditions).toHaveLength(2);
    expect(q.sort("anyKey")).toEqual({ keys: "anyKey" });
  });
});

describe("the README's example, written with these functions", () => {
  it("gives the result the README states", () => {
    const schema = {
      fields: { title: { kind: "string" }, pages: { kind: "number" } },
      roles: { name: "title" },
    } as const;
    const books = [
      { id: 1, title: "Dune", pages: 612 },
      { id: 2, title: "Emma", pages: 474 },
      { id: 3, title: "Beloved", pages: 324 },
    ];
    const { snapshot, diagnostics } = snapshotFrom(books, schema);
    if (!snapshot) throw new Error(`the books do not build: ${diagnostics[0]?.code}`);

    const q = authoring(schema);
    const result = resolve(
      q.request({
        source: q.library(q.field("pages", "lessThan", 500)),
        sort: q.sort("title"),
        limit: 20,
        viewId: "short-reads",
        seed: 1,
        clock: { now: Date.now(), offsetMinutes: 0 },
      }),
      snapshot,
    );

    expect(result.ids).toEqual([3, 2]);
  });

  it("is the code the README shows", () => {
    const readme = readFileSync(join(import.meta.dirname, "..", "README.md"), "utf8");
    const own = readFileSync(import.meta.filename, "utf8");
    const block = readme.slice(
      readme.indexOf("```ts") + 5,
      readme.indexOf("```", readme.indexOf("```ts") + 5),
    );
    const lines = block.split("\n").map((line) => line.trim());
    const shown = lines.filter(
      (line) => line !== "" && !line.startsWith("import") && !line.startsWith("result.ids"),
    );
    expect(shown.filter((line) => !own.includes(line))).toEqual([]);
  });
});
