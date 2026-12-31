import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  authoring,
  type Condition,
  dependencies,
  evaluate,
  expandCondition,
  explainCondition,
  passing,
  type RequirementsCondition,
  resolve,
  type Truth,
  validateRequest,
} from "../src";
import { condition as anyCondition, definitions as anyDefinitions } from "./arbitraries";
import { snapshot as anySnapshot } from "./arbitraries";
import { noon, snapshotOf } from "./snapshot";

const s = snapshotOf(
  { title: { kind: "string" }, pages: { kind: "number" }, read: { kind: "boolean" } },
  { 1: { title: "a", pages: 7 }, 2: { title: "b", pages: { state: "loading" } } },
);
const YES: Condition = { field: "title", operator: "isKnown" };
const NO: Condition = { field: "read", operator: "isKnown" };
const MAYBE: Condition = { field: "pages", operator: "lessThan", value: 5 };
const TRUTHS: Truth[] = [true, false, undefined];
// Item 2's page count is loading: `MAYBE` is unknown there, and true or false on item 1.
const member = (truth: Truth): Condition => (truth === undefined ? MAYBE : truth ? YES : NO);
const at = (c: Condition) => evaluate(c, 2, s, noon);
const not = (truth: Truth) => (truth === undefined ? undefined : !truth);

function expected(required: Truth, excluded: Truth): Truth {
  if (required === false || excluded === true) return false;
  return required === undefined || excluded === undefined ? undefined : true;
}

describe("a requirements condition", () => {
  const pairs = TRUTHS.flatMap((r) => TRUTHS.map((e) => [r, e] as const));

  it.each(pairs)("joins a required %o and an excluded %o as the table says", (r, e) => {
    const c: Condition = { required: [member(r)], excluded: [member(e)] };
    expect(at(c)).toBe(expected(r, e));
    expect(at({ ...c, negate: true })).toBe(not(expected(r, e)));
  });

  it("joins lists of three as all and any", () => {
    const of = (required: Truth[], excluded: Truth[]) =>
      at({ required: required.map(member), excluded: excluded.map(member) });
    expect(of([true, undefined, true], [false, false, false])).toBeUndefined();
    expect(of([true, true, true], [false, true, undefined])).toBe(false);
    expect(of([true, true, true], [false, false, false])).toBe(true);
    expect(of([undefined, false, true], [false, false, false])).toBe(false);
  });

  it("is true with neither list, and reads one list alone", () => {
    expect(at({ required: [] })).toBe(true);
    expect(at({ excluded: [] })).toBe(true);
    expect(at({ required: [YES] })).toBe(true);
    expect(at({ excluded: [YES] })).toBe(false);
  });

  it("goes wherever a condition goes", () => {
    const c: Condition = { required: [YES], excluded: [MAYBE] };
    expect(passing({ match: "any", conditions: [c, NO] }, [1, 2], s, noon)).toEqual([1]);
    const request = (source: object) =>
      resolve({ source, limit: 5, viewId: "v", seed: 1, clock: noon } as never, s).ids;
    expect(request({ kind: "filter", condition: c })).toEqual([1]);
    const child = { source: { kind: "provided", id: "p", items: [1, 2] } };
    expect(
      request({ kind: "composite", combine: "union", children: [child], childFilter: c }),
    ).toEqual([1]);
  });

  it("counts as one group for depth", () => {
    let deep: Condition = { required: [YES] };
    for (let i = 0; i < 31; i++) deep = { match: "all", conditions: [deep] };
    expect(at(deep)).toBe(true);
    expect(at({ match: "all", conditions: [deep] })).toBeUndefined();
  });

  it("leaves out an item whose exclusion cannot be decided, unless it answers for that", () => {
    const unsure: Condition = { excluded: [{ field: "pages", operator: "greaterThan", value: 5 }] };
    expect(passing(unsure, [1, 2], s, noon)).toEqual([]);
    const shown: Condition = {
      excluded: [{ field: "pages", operator: "greaterThan", value: 5, ifUnknown: false }],
    };
    expect(passing(shown, [1, 2], s, noon)).toEqual([2]);
  });

  it("answers as all of its requirements and of none of its exclusions", () => {
    const list = fc.array(anyCondition, { maxLength: 3 });
    fc.assert(
      fc.property(list, list, fc.boolean(), anySnapshot, (required, excluded, negate, over) => {
        const c = { required, excluded, negate } as RequirementsCondition;
        const group = {
          match: "all",
          negate,
          conditions: [...required, { match: "any", conditions: excluded, negate: true }],
        } as Condition;
        for (const item of [1, 2, 3]) {
          const read = (x: Condition) => answer(x, item, over);
          expect(read(c)).toBe(read(group));
        }
      }),
      { numRuns: 300 },
    );
  });

  it("keeps a group that holds it, and it holding itself, from going round", () => {
    const loop: { required: Condition[] } = { required: [] };
    loop.required.push(loop);
    expect(at(loop)).toBeUndefined();
    expect(validateRequest(filterOf(loop), schema).map((d) => d.code)).toEqual(["condition.cycle"]);
  });
});

function answer(c: Condition, item: number, over: typeof s) {
  try {
    return evaluate(expandCondition(c, anyDefinitions as never, noon), item, over, noon);
  } catch {
    return "throws";
  }
}

const schema = {
  fields: { title: { kind: "string" }, pages: { kind: "number" }, read: { kind: "boolean" } },
} as const;
const filterOf = (condition: unknown) => ({
  source: { kind: "filter", condition },
  limit: 5,
  viewId: "v",
  seed: 1,
  clock: noon,
});

describe("a requirements condition read through definitions", () => {
  const definitions = {
    filters: { short: { condition: { field: "pages", operator: "lessThan", value: 10 } } },
  } as const;

  it("reads its members and keeps its lists", () => {
    const c: Condition = { required: [{ filter: "short" }], negate: true };
    expect(expandCondition(c, definitions, noon)).toEqual({
      required: [{ field: "pages", operator: "lessThan", value: 10 }],
      negate: true,
    });
    expect(evaluate(expandCondition(c, definitions, noon), 1, s, noon)).toBe(false);
  });

  it("names what its members read", () => {
    const c: Condition = {
      required: [{ filter: "short" }],
      excluded: [{ clock: "hour", operator: "isAnyOf", value: [1] }],
    };
    const found = dependencies({ ...filterOf(c), definitions } as never, schema);
    expect([found.fields, found.filters, found.clock]).toEqual([
      ["pages"],
      ["short"],
      ["now", "offsetMinutes"],
    ]);
  });
});

describe("the truth tree of a requirements condition", () => {
  const tree = (c: Condition, item = 2) => explainCondition(c, item, s, noon);

  it("holds both lists and the member that decided a false or an unknown", () => {
    expect(tree({ required: [YES], excluded: [NO, YES] })).toMatchObject({
      kind: "requirements",
      truth: false,
      required: [{ truth: true }],
      excluded: [{ truth: false }, { truth: true }],
      decided: ["excluded", 1],
    });
    expect(tree({ required: [MAYBE, NO], excluded: [MAYBE] })).toMatchObject({
      truth: false,
      decided: ["required", 1],
    });
    expect(tree({ required: [MAYBE], excluded: [MAYBE] })).toMatchObject({
      truth: "unknown",
      decided: ["required", 0],
    });
    expect(tree({ required: [YES], excluded: [NO, MAYBE] })).toMatchObject({
      decided: ["excluded", 1],
    });
    expect(tree({ required: [YES], negate: true })).toMatchObject({ truth: false, negated: true });
    expect(tree({ required: [YES] })).not.toHaveProperty("decided");
  });
});

describe("validating a requirements condition", () => {
  const codes = (condition: unknown) =>
    validateRequest(filterOf(condition), schema).map((d) => [d.code, d.path.join("/")]);

  it("walks both lists and warns of one with no member", () => {
    expect(codes({ required: [], excluded: [] })).toEqual([
      ["requirements.empty", "source/condition"],
    ]);
    expect(codes({ required: [{ field: "weight", operator: "isKnown" }] })).toEqual([
      ["field.undeclared", "source/condition/required/0/field"],
    ]);
    expect(codes({ excluded: [YES, { field: "weight", operator: "isKnown" }] })).toEqual([
      ["field.undeclared", "source/condition/excluded/1/field"],
    ]);
    expect(codes({ required: YES })).toEqual([
      ["requirements.empty", "source/condition"],
      ["shape", "source/condition/required"],
    ]);
  });

  it("reports a group that also carries a list as a group", () => {
    const found = validateRequest(filterOf({ match: "all", conditions: [], required: [] }), schema);
    expect(found.find((d) => d.code === "condition.kinds")).toMatchObject({
      expected: "group",
      found: ["group", "requirements"],
    });
  });

  it("counts its depth as one group", () => {
    let deep: unknown = { required: [YES] };
    for (let i = 0; i < 32; i++) deep = { match: "all", conditions: [deep] };
    expect(codes(deep).map(([code]) => code)).toEqual(["condition.depth"]);
  });
});

describe("authoring a requirements condition", () => {
  it("builds the same data as written by hand", () => {
    const q = authoring(schema);
    const short = q.field("pages", "lessThan", 10);
    expect(q.requirements({ required: [short], excluded: [YES] })).toEqual({
      required: [short],
      excluded: [YES],
    });
    expect(q.requirements({ excluded: [YES] })).toEqual({ excluded: [YES] });
    expect(q.not(q.requirements({ required: [short] }))).toEqual({
      required: [short],
      negate: true,
    });
  });
});
