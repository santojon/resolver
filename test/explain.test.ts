import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  type Condition,
  type ConditionGroup,
  createEngine,
  type Definitions,
  evaluate,
  expandCondition,
  type ExplainStep,
  explain,
  explainCondition,
  type Request,
  resolve,
  type Snapshot,
  type Source,
  type TruthNode,
  validateRequest,
  validateSnapshot,
} from "../src";
import { condition as anyCondition, definitions as anyDefinitions } from "./arbitraries";
import { request as anyRequest, snapshot as anySnapshot } from "./arbitraries";
import { truthTree } from "../src/truth-tree";
import { noon, snapshotOf } from "./snapshot";

const defs = anyDefinitions as unknown as Definitions;
const books = snapshotOf(
  {
    title: { kind: "string" },
    pages: { kind: "number" },
    read: { kind: "boolean" },
    added: { kind: "boolean" },
  },
  {
    1: { title: "amber road", pages: 120 },
    2: { title: "blue hour", pages: { state: "loading", value: 90 } },
    3: { title: "cold river", pages: 700, read: true },
    4: { title: "amber road", pages: { state: "stale", value: 210 } },
    5: { title: "dark sea", pages: 40 },
  },
  { name: "title", hidden: "read", added: "added" },
);
const definitions: Definitions = {
  filters: {
    short: {
      condition: { field: "pages", operator: "lessThan", value: { option: "max", default: 300 } },
      joined: true,
    },
    picky: { condition: { field: "pages", operator: "lessThan", value: { option: "max" } } },
    any: { condition: { match: "any", conditions: { option: "conditions" } } },
  },
};
const field = (operator: string, value?: unknown, rest: object = {}): Condition =>
  ({ field: "pages", operator, ...(value === undefined ? {} : { value }), ...rest }) as Condition;
const tree = (c: Condition, item: number, s: Snapshot = books) =>
  explainCondition(c, item, s, noon, definitions);
const nodes = (c: Condition, item: number) =>
  (tree(c, item) as Extract<TruthNode, { kind: "group" }>).members;

const ask = (source: Source, rest: Partial<Request> = {}): Request => ({
  source,
  limit: 10,
  viewId: "row",
  seed: 1,
  clock: noon,
  definitions,
  ...rest,
});
const list = (items: number[], rest: object = {}): Source => ({
  kind: "provided",
  id: `p${items.join("")}`,
  items,
  ...rest,
});
const stepsOf = (request: Request, item: number, s: Snapshot = books) =>
  explain(request, s, item).steps.map(({ step, kept }) => [step, kept]);
const stepNamed = (request: Request, item: number, name: string, s: Snapshot = books) =>
  explain(request, s, item).steps.find((step) => step.step === name) as ExplainStep;

describe("a truth tree", () => {
  const conditions = fc.tuple(anyCondition, fc.constantFrom(1, 2, 3));

  it("gives every node the answer evaluation gives", () => {
    fc.assert(
      fc.property(conditions, anySnapshot, ([written, item], s) => {
        const c = written as Condition;
        const expected = answerOf(c, item, s);
        if (expected === "throws") return;
        const root = explainCondition(c, item, s, noon, defs);
        expect(truthOf(root)).toBe(expected);
        agrees(c, root, item, s);
      }),
      { numRuns: 400 },
    );
  });

  it("holds every member of a group, those after the one that settles it too", () => {
    const fails = field("lessThan", 10);
    const passes = field("lessThan", 500);
    const all = nodes({ match: "all", conditions: [fails, passes, passes] }, 1);
    const any = nodes({ match: "any", conditions: [passes, fails] }, 1);
    const weighed = nodes({ match: "weighted", conditions: [passes, fails], threshold: 1 }, 1);
    expect([all, any, weighed].map((members) => members.map((m) => m.truth))).toEqual([
      [false, true, true],
      [true, false],
      [true, false],
    ]);
  });

  it("shows the state and the value seen of the cell a field condition reads", () => {
    const of = (item: number, f = "pages") =>
      tree({ field: f, operator: "lessThan", value: 300 }, item);
    expect(of(1)).toEqual({
      kind: "field",
      truth: true,
      field: "pages",
      operator: "lessThan",
      expected: 300,
      state: "known",
      seen: 120,
    });
    expect(of(4)).toMatchObject({ state: "stale", seen: 210, truth: true });
    expect(of(2)).toMatchObject({ state: "loading", truth: "unknown", why: "cell" });
    expect(of(2)).not.toHaveProperty("seen");
    expect(of(1, "read")).toMatchObject({ state: "missing", why: "operator" });
  });

  it("says why a field condition is unknown, the first reason that applies", () => {
    const why = (c: Condition, item = 1, s = books) => (tree(c, item, s) as { why?: string }).why;
    const holes = snapshotOf(
      { pages: { kind: "number" }, title: { kind: "string" } },
      { 1: { pages: { state: "known" }, title: "x" } },
    );
    expect(why({ field: "weight", operator: "lessThan", value: 3 })).toBe("undeclared");
    expect(why(field("contains", "x"))).toBe("operator");
    expect(why(field("lessThan", 3), 2)).toBe("cell");
    expect(why(field("lessThan", "3"))).toBe("operand");
    expect(why({ field: "title", operator: "matches", value: "(" })).toBe("pattern");
    expect(why(field("lessThan", 3), 1, holes)).toBe("value");
    expect(why(field("contains", "("), 2)).toBe("operator");
  });

  it("says a registered test that answers nothing", () => {
    const { engine } = createEngine({
      operators: [
        {
          name: "near",
          types: ["number"],
          operand: "number",
          summary: "Passes nothing it can tell.",
          examples: [],
          test: () => undefined,
        },
      ],
    });
    const node = engine?.explainCondition(field("near", 3), 1, books, noon);
    expect(node).toMatchObject({ truth: "unknown", why: "test" });
  });

  it("names what answered for a cell that is not known", () => {
    const by = (rest: object) =>
      tree(field("lessThan", 300, rest), 2) as unknown as unknown as Record<string, unknown>;
    expect(by({ ifUnknown: false })).toMatchObject({ truth: false, answeredBy: "ifUnknown" });
    expect(by({ unknownAs: 0 })).toMatchObject({ truth: true, answeredBy: "unknownAs" });
    expect(by({ ifUnknown: false, unknownAs: 0 })).toMatchObject({ answeredBy: "ifUnknown" });
    expect(by({ unknownAs: 0 })).not.toHaveProperty("why");
    expect(tree(field("isUnknown"), 2)).not.toHaveProperty("answeredBy");
  });

  it("reads the clock part a clock condition tests", () => {
    const at14 = { now: Date.parse("2026-10-15T14:00:00Z"), offsetMinutes: 0 };
    const of = (c: Condition) => explainCondition(c, 1, books, at14);
    expect(of({ clock: "hour", operator: "within", value: [12, 18] })).toEqual({
      kind: "clock",
      truth: true,
      part: "hour",
      operator: "within",
      expected: [12, 18],
      seen: 14,
    });
    expect(of({ clock: "hour", operator: "equals", value: 14 } as never)).toMatchObject({
      why: "operator",
    });
    expect(of({ clock: "hour", operator: "isAnyOf" })).toMatchObject({ why: "operand" });
  });

  it("sums a weighted group and counts a count group", () => {
    const yes: Condition = { field: "title", operator: "isKnown" };
    const no: Condition = { field: "read", operator: "isKnown" };
    const maybe = field("lessThan", 100);
    const weighed = { match: "weighted", conditions: [yes, no, maybe], weights: [2, 1, -1] };
    expect(tree({ ...weighed, threshold: 2 } as ConditionGroup, 2)).toMatchObject({
      least: 1,
      most: 2,
      threshold: 2,
      members: [
        { weight: 2, contribution: [2, 2] },
        { weight: 1, contribution: [0, 0] },
        { weight: -1, contribution: [-1, 0] },
      ],
    });
    const counted: Condition = { match: "count", conditions: [yes, yes, maybe, no], atLeast: 3 };
    expect(tree(counted, 2)).toMatchObject({ passed: 2, unknown: 1, atLeast: 3, atMost: 4 });
    const odd = tree({ ...counted, atMost: 1.5 } as Condition, 2);
    expect(odd).not.toHaveProperty("atMost");
  });

  it("shows a filter condition with its options and the tree it reads as", () => {
    expect(tree({ filter: "short", options: { max: 200 } }, 1)).toEqual({
      kind: "filter",
      truth: true,
      type: "short",
      options: { max: 200 },
      reading: {
        kind: "field",
        truth: true,
        field: "pages",
        operator: "lessThan",
        expected: 200,
        state: "known",
        seen: 120,
      },
    });
    const why = (c: Condition, joined = false) =>
      truthTree(c, 1, books, noon, definitions, joined) as unknown as unknown as Record<
        string,
        unknown
      >;
    expect(why({ filter: "nowhere" })).toMatchObject({ truth: "unknown", why: "undefined" });
    expect(why({ filter: "picky" })).toMatchObject({ truth: "unknown", why: "unreadable" });
    expect(why({ filter: "picky", options: { max: 3 } }, true)).toMatchObject({
      why: "notJoined",
    });
  });

  it("marks a negated condition and turns its answer, unknown staying unknown", () => {
    expect(tree(field("lessThan", 300, { negate: true }), 1)).toMatchObject({
      negated: true,
      truth: false,
    });
    const group: Condition = { match: "all", conditions: [field("lessThan", 300)], negate: true };
    expect(tree(group, 1)).toMatchObject({ negated: true, truth: false });
    expect(tree(field("lessThan", 300, { negate: true }), 2)).toMatchObject({
      negated: true,
      truth: "unknown",
    });
    const filter = tree({ filter: "short", negate: true }, 1) as unknown as unknown as Record<
      string,
      unknown
    >;
    expect(filter).toMatchObject({ negated: true, truth: false, reading: { truth: true } });
  });

  it("ends in a cut past the depth and where a group comes up again", () => {
    let deep: Condition = field("lessThan", 300);
    for (let i = 0; i < 33; i++) deep = { match: "all", conditions: [deep] };
    let node = tree(deep, 1);
    while (node.kind === "group") node = node.members[0] as TruthNode;
    expect(node).toEqual({ kind: "cut", truth: "unknown", why: "depth" });
    const loop = { match: "all", conditions: [] as Condition[] };
    loop.conditions.push(loop as Condition);
    expect(nodes(loop as Condition, 1)[0]).toEqual({ kind: "cut", truth: "unknown", why: "cycle" });
    const inside = { filter: "any", options: { conditions: [] as Condition[] } };
    inside.options.conditions.push(inside);
    const read = tree(inside, 1) as unknown as { reading: { members: TruthNode[] } };
    expect(read.reading.members[0]).toMatchObject({ kind: "cut", why: "cycle" });
  });

  it("survives JSON as it is", () => {
    const c: Condition = {
      match: "weighted",
      conditions: [
        field("lessThan", 300),
        { filter: "short" },
        { clock: "hour", operator: "isAnyOf", value: [1] },
      ],
    };
    const node = tree(c, 2);
    expect(JSON.parse(JSON.stringify(node))).toEqual(node);
  });
});

// A definition not shaped as its types state may stop the reading; such a case is left out.
function answerOf(c: Condition, item: number, s: Snapshot) {
  try {
    return evaluate(expandCondition(c, defs, noon), item, s, noon);
  } catch {
    return "throws";
  }
}

const truthOf = (node: TruthNode) => (node.truth === "unknown" ? undefined : node.truth);

// Every member of a stored group answers as evaluating it alone does.
function agrees(c: Condition, node: TruthNode, item: number, s: Snapshot): void {
  if (node.kind !== "group" || !("conditions" in c) || !Array.isArray(c.conditions)) return;
  node.members.forEach((member, i) => {
    const sub = (c as ConditionGroup).conditions[i] as Condition;
    if (member.kind === "cut") return;
    const read = expandCondition(sub, defs, noon);
    expect(truthOf(member)).toBe(evaluate(read, item, s, noon));
    agrees(sub, member, item, s);
  });
}

function placesAgree(request: Request, s: Snapshot): void {
  const result = resolve(request, s);
  for (const item of [1, 2, 3, 9]) {
    const told = explain(request, s, item);
    const position = result.ids.indexOf(item);
    expect([told.included, told.position]).toEqual([
      position >= 0,
      position >= 0 ? position : undefined,
    ]);
    expect([told.state, told.absent]).toEqual([result.state, result.absent]);
  }
}

describe("an item explained in a request", () => {
  const errorFree = (s: Snapshot, r: unknown) =>
    [...validateSnapshot(s), ...validateRequest(r, s)].every((d) => d.severity === "warning");

  it("is included exactly where the result holds it, at its place", () => {
    fc.assert(
      fc.property(anyRequest, anySnapshot, (written, s) => {
        if (errorFree(s, written)) placesAgree(written as unknown as Request, s);
      }),
      { numRuns: 300 },
    );
  });

  it("lists the steps of a filter source up to the condition that left it out", () => {
    const request = ask({ kind: "filter", condition: field("lessThan", 300) });
    expect(stepsOf(request, 3)).toEqual([
      ["given", true],
      ["condition", false],
    ]);
    expect(stepNamed(request, 3, "condition").tree).toMatchObject({ truth: false, seen: 700 });
    expect(stepNamed(request, 3, "condition").at).toEqual([]);
  });

  it("stops at the hidden role of a source that leaves hidden items out", () => {
    const request = ask({ kind: "filter", policy: { hidden: "leaveOut" } });
    expect(stepsOf(request, 3)).toEqual([
      ["given", true],
      ["hidden", false],
    ]);
  });

  it("keeps every step but the limit for an item past it", () => {
    const request = ask(list([1, 5, 3], { policy: { membership: "library", order: "given" } }), {
      limit: 2,
    });
    expect(stepsOf(request, 3)).toEqual([
      ["given", true],
      ["membership", true],
      ["limit", false],
    ]);
    expect(stepNamed(request, 3, "limit")).toMatchObject({ place: 2, limit: 2 });
    expect(stepNamed(request, 1, "limit")).toMatchObject({ kept: true, place: 0 });
  });

  it("names the item that stayed in a dedupe, and the hidden list", () => {
    const keyed = ask(list([1, 4], { policy: { dedupe: { by: "title" } } }));
    expect(stepNamed(keyed, 4, "dedupe")).toMatchObject({ kept: false, by: 1 });
    const named = ask(list([1, 4]), { dedupeByName: true });
    expect(stepNamed(named, 4, "nameDedupe")).toMatchObject({ kept: false, by: 1 });
    expect(stepNamed(named, 1, "nameDedupe")).toMatchObject({ kept: true });
    expect(stepNamed(ask(list([1, 4]), { hidden: [4] }), 4, "hiddenList").kept).toBe(false);
  });

  it("tells a child's own limit, a pinned item and a bounded cut", () => {
    const limited: Source = {
      kind: "composite",
      combine: "union",
      children: [{ source: list([1, 5]), limit: 1 }],
    };
    expect(stepNamed(ask(limited), 5, "ownLimit")).toMatchObject({
      at: [0],
      kept: false,
      place: 1,
      limit: 1,
    });
    const manual = { sort: { keys: "manual" }, manualOrder: [5], pinned: [5] };
    expect(stepNamed(ask(list([1]), manual), 5, "pinned")).toMatchObject({ kept: true, at: [] });
    const many = snapshotOf(
      { n: { kind: "number" } },
      Object.fromEntries(Array.from({ length: 30 }, (_, i) => [i + 1, { n: i }])),
    );
    const all = Array.from({ length: 30 }, (_, i) => i + 1);
    const bounded = ask(list(all), {
      bounded: true,
      limit: 2,
      sort: { keys: "manual" },
      manualOrder: [30],
    });
    expect(stepNamed(bounded, 30, "cut", many)).toMatchObject({
      kept: false,
      stage: "manualOrder",
    });
    expect(stepNamed(bounded, 30, "pinned", many).kept).toBe(true);
    const past = ask(list(all), { bounded: true, limit: 2 });
    expect(stepNamed(past, 30, "limit", many)).toMatchObject({ kept: false, place: 29 });
  });

  it("tells a cut in a child's read and in an own limit above the cap", () => {
    const many = snapshotOf(
      { n: { kind: "number" } },
      Object.fromEntries(Array.from({ length: 900 }, (_, i) => [i + 1, { n: i }])),
    );
    const all = Array.from({ length: 900 }, (_, i) => i + 1);
    const wide: Source = {
      kind: "composite",
      combine: "union",
      children: [{ source: list(all) }],
      childFilter: { field: "n", operator: "isKnown" },
    };
    const bounded = { bounded: true, limit: 2, sort: { keys: "source_order" } };
    expect(stepNamed(ask(wide, bounded), 800, "cut", many)).toMatchObject({ stage: "children" });
    const capped: Source = {
      kind: "composite",
      combine: "union",
      children: [{ source: list(all), limit: 150 }],
    };
    expect(stepNamed(ask(capped, bounded), 120, "cut", many)).toMatchObject({ stage: "ownLimit" });
    const short: Source = {
      kind: "composite",
      combine: "union",
      children: [{ source: list(all), limit: 2 }],
    };
    expect(stepNamed(ask(short, bounded), 800, "ownLimit", many)).toMatchObject({ kept: false });
  });

  it("follows an item through each child of a composite and its join", () => {
    const union: Source = {
      kind: "composite",
      combine: "union",
      children: [{ source: list([1]) }, { source: list([5]) }, { source: list([1, 5]) }],
    };
    const told = explain(ask(union), books, 1).steps.map(({ step, at }) => [step, at]);
    expect(told).toEqual([
      ["given", [0]],
      ["given", [1]],
      ["given", [2]],
      ["join", []],
      ["limit", []],
    ]);
    expect(stepNamed(ask(union), 1, "join").from).toEqual([0, 2]);
    const both: Source = { ...union, combine: "intersection" } as Source;
    expect(stepNamed(ask(both), 1, "join")).toMatchObject({ kept: false, from: [0, 2] });
    const nested: Source = {
      kind: "composite",
      combine: "union",
      children: [{ source: list([5]) }, { source: union }],
    };
    const deep = explain(ask(nested), books, 1).steps.map(({ at }) => at);
    expect(deep).toContainEqual([1, 0]);
    const filtered: Source = {
      ...union,
      joinedFilter: { filter: "short", options: { max: 50 } },
    } as Source;
    expect(stepNamed(ask(filtered), 1, "joinedFilter")).toMatchObject({
      kept: false,
      tree: { kind: "filter", truth: false },
    });
  });

  it("runs no step for a loading or absent result, and one given step where none gives it", () => {
    const loading = explain(ask(list([1])), { ...books, loading: true }, 1);
    expect(loading).toEqual({ item: 1, included: false, state: "loading", absent: [], steps: [] });
    const absent = explain(ask({ kind: "filter", condition: { filter: "nowhere" } }), books, 1);
    expect(absent).toMatchObject({ state: "absent", absent: ["condition nowhere"], steps: [] });
    expect(stepsOf(ask(list([1])), 5)).toEqual([["given", false]]);
  });

  it("answers for the snapshot it is given", () => {
    const request = ask({ kind: "filter", condition: field("lessThan", 300) });
    const later = snapshotOf(
      { title: { kind: "string" }, pages: { kind: "number" } },
      { 2: { title: "blue hour", pages: 90 } },
    );
    expect(stepNamed(request, 2, "condition").tree).toMatchObject({ truth: "unknown" });
    expect(stepNamed(request, 2, "condition", later).tree).toMatchObject({ truth: true });
  });

  it("changes nothing, and resolve gives the same before and after", () => {
    const request = ask(
      {
        kind: "composite",
        combine: "union",
        childFilter: { filter: "short" },
        children: [{ source: list([1, 2, 3, 4, 5]), limit: 3 }, { source: { kind: "filter" } }],
      },
      { dedupeByName: true, hidden: [5] },
    );
    const frozen = structuredClone(request);
    const before = resolve(request, books);
    for (const item of [1, 2, 3, 4, 5]) {
      const told = explain(Object.freeze(request), books, item);
      expect(JSON.parse(JSON.stringify(told))).toEqual(told);
    }
    expect(resolve(request, books)).toEqual(before);
    expect(request).toEqual(frozen);
  });
});
