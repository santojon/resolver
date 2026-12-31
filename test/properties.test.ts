import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { type Condition, type Definition, evaluate, expandCondition, type Truth } from "../src";
import { plainText } from "../src/cells";
import { noon, snapshotOf } from "./snapshot";

const TRUTHS: Truth[] = [true, false, undefined];
const upTo = (n: number) => Array.from({ length: n + 1 }, (_, i) => i);
const flags = (count: number) => upTo(count - 1).map((i) => `f${i}`);
const FLAGS = flags(4);
const truth = fc.constantFrom(...TRUTHS);
const optional = <T>(arbitrary: fc.Arbitrary<T>) => fc.option(arbitrary, { nil: undefined });
const weights = optional(fc.array(fc.integer({ min: -3, max: 3 }), { maxLength: 3 }));
const threshold = optional(fc.integer({ min: -2, max: 4 }));
const bound = optional(fc.integer({ min: -1, max: 4 }));

/** One item whose flags are true, false or not known. */
const flagged = (cells: readonly Truth[]) =>
  snapshotOf(Object.fromEntries(flags(cells.length).map((flag) => [flag, { kind: "boolean" }])), {
    1: Object.fromEntries(
      flags(cells.length).map((flag, i) => [flag, cells[i] ?? { state: "unknown" }]),
    ),
  });
const at = (condition: Condition, cells: readonly Truth[]) =>
  evaluate(condition, 1, flagged(cells), noon);

/** Every way the cells that are not known can turn out. */
const completions = (cells: readonly Truth[]): boolean[][] =>
  cells.reduce<boolean[][]>(
    (done, cell) =>
      done.flatMap((head) =>
        (cell === undefined ? [true, false] : [cell]).map((v) => [...head, v]),
      ),
    [[]],
  );

const isSet = (field: string): Condition => ({ field, operator: "equals", value: true });
const flag = fc
  .record({ field: fc.constantFrom(...FLAGS), negate: fc.boolean() })
  .map(({ field, negate }): Condition => ({ ...isSet(field), negate }));
const groupOf = (members: fc.Arbitrary<Condition>) =>
  fc.record(
    {
      match: fc.constantFrom("all", "any", "weighted", "count"),
      conditions: fc.array(members, { maxLength: 3 }),
      weights,
      threshold,
      atLeast: bound,
      atMost: bound,
      negate: optional(fc.boolean()),
    },
    { requiredKeys: ["match", "conditions"] },
  ) as fc.Arbitrary<Condition>;

const { tree } = fc.letrec<{ tree: Condition }>((tie) => ({
  tree: fc.oneof({ depthSize: "small" }, flag, groupOf(tie("tree"))),
}));

const not = (condition: Condition): Condition => ({
  match: "all",
  conditions: [condition],
  negate: true,
});
const flipped = (answer: Truth): Truth => (answer === undefined ? undefined : !answer);

/** What the outcomes agree on: true when every one holds, false when none does. */
function agreed(held: readonly boolean[]): Truth {
  if (held.every(Boolean)) return true;
  return held.some(Boolean) ? undefined : false;
}

describe("groups over cells that are not known", () => {
  const cells = fc.array(truth, { minLength: FLAGS.length, maxLength: FLAGS.length });

  it("never give a true or a false that some completion of the cells contradicts", () => {
    fc.assert(
      fc.property(tree, cells, (condition, cells) => {
        const answer = at(condition, cells);
        fc.pre(answer !== undefined);
        for (const completion of completions(cells)) expect(at(condition, completion)).toBe(answer);
      }),
    );
  });

  it("give their answer back when negated twice", () => {
    fc.assert(
      fc.property(tree, cells, (condition, cells) => {
        const answer = at(condition, cells);
        expect(at(not(condition), cells)).toBe(flipped(answer));
        expect(at(not(not(condition)), cells)).toBe(answer);
      }),
    );
  });
});

describe("a weighted group", () => {
  const members = fc.array(fc.tuple(truth, fc.integer({ min: -3, max: 3 })), {
    maxLength: FLAGS.length,
  });
  const reached = (given: readonly number[], truths: readonly boolean[]) =>
    given.reduce((sum, weight, i) => sum + (truths[i] ? weight : 0), 0);

  it("is true when every completion reaches the threshold, false when none does", () => {
    fc.assert(
      fc.property(members, fc.integer({ min: -4, max: 6 }), (members, threshold) => {
        const cells = members.map(([cell]) => cell);
        const given = members.map(([, weight]) => weight);
        const group: Condition = {
          match: "weighted",
          conditions: FLAGS.slice(0, members.length).map((field) => isSet(field)),
          weights: given,
          threshold,
        };
        const sums = completions(cells).map((truths) => reached(given, truths));
        expect(at(group, cells)).toBe(agreed(sums.map((sum) => sum >= threshold)));
      }),
    );
  });
});

describe("a count group", () => {
  type Bounds = [atLeast: number, atMost: number];
  /** What a form says of how many conditions pass, and the bounds it is over that many. */
  interface Form {
    readonly bounds: Bounds;
    holds(count: number): boolean;
  }
  const between = ([atLeast, atMost]: Bounds): Form => ({
    bounds: [atLeast, atMost],
    holds: (count) => atLeast <= count && count <= atMost,
  });
  const pairs = (n: number): Bounds[] =>
    upTo(n).flatMap((a) => upTo(n - a).map((more): Bounds => [a, a + more]));
  const counting = (size: number, [atLeast, atMost]: Bounds, rest: object = {}): Condition => ({
    match: "count",
    conditions: flags(size).map(isSet),
    atLeast,
    atMost,
    ...rest,
  });
  /** Every truth of so many conditions. */
  const every = (size: number): Truth[][] =>
    size === 0 ? [[]] : every(size - 1).flatMap((head) => TRUTHS.map((t) => [...head, t]));
  /** How many conditions pass in each way the unknown ones can turn out. */
  const counts = (cells: readonly Truth[]) =>
    completions(cells).map((truths) => truths.filter(Boolean).length);
  /** The cases of so many conditions in which the group and the outcomes disagree. */
  const disagreeing = (size: number, forms: (n: number) => Form[], rest: object = {}) =>
    every(size).flatMap((cells) => {
      const outcomes = counts(cells);
      return forms(size)
        .map((form) => ({
          cells,
          bounds: form.bounds,
          group: at(counting(size, form.bounds, rest), cells),
          outcomes: agreed(outcomes.map(form.holds)),
        }))
        .filter((got) => got.group !== got.outcomes);
    });
  const SIZES = upTo(6);

  it.each(SIZES)("answers as the outcomes of %i conditions do, whatever its bounds", (size) => {
    expect(disagreeing(size, (n) => pairs(n).map(between))).toEqual([]);
  });

  it("is checked for every truth and every pair of bounds of up to six conditions", () => {
    const cases = SIZES.map((size) => every(size).length * pairs(size).length);
    expect(cases).toEqual([1, 9, 54, 270, 1215, 5103, 20412]);
  });

  it("answers as the outcomes of more conditions do", () => {
    const cells = fc.array(truth, { minLength: 7, maxLength: 12 });
    fc.assert(
      fc.property(cells, fc.nat(12), fc.nat(12), (cells, atLeast, atMost) => {
        const form = between([atLeast, atMost]);
        const group = counting(cells.length, form.bounds);
        expect(at(group, cells)).toBe(agreed(counts(cells).map(form.holds)));
      }),
    );
  });

  // The forms people name: each is bounds worked out from the number of conditions.
  const FORMS: Record<string, (n: number) => Form[]> = {
    all: (n) => [{ bounds: [n, n], holds: (count) => count === n }],
    any: (n) => [{ bounds: [1, n], holds: (count) => count > 0 }],
    none: () => [{ bounds: [0, 0], holds: (count) => count === 0 }],
    "not all": (n) => [{ bounds: [0, n - 1], holds: (count) => count < n }],
    "exactly one": () => [{ bounds: [1, 1], holds: (count) => count === 1 }],
    "at least k": (n) => upTo(n).map((k) => ({ bounds: [k, n], holds: (count) => count >= k })),
    "at most k": (n) => upTo(n).map((k) => ({ bounds: [0, k], holds: (count) => count <= k })),
    "exactly k": (n) => upTo(n).map((k) => ({ bounds: [k, k], holds: (count) => count === k })),
    majority: (n) => [{ bounds: [Math.floor(n / 2) + 1, n], holds: (count) => 2 * count > n }],
  };

  it.each(Object.keys(FORMS))("answers %s as the outcomes do, by its bounds", (name) => {
    const forms = FORMS[name] ?? (() => []);
    for (const size of SIZES) expect(disagreeing(size, forms)).toEqual([]);
  });

  it.each(SIZES)("answers all, any and unit weights over %i conditions as their bounds", (n) => {
    const conditions = flags(n).map(isSet);
    for (const cells of every(n)) {
      const as = (bounds: Bounds) => at(counting(n, bounds), cells);
      const least = (threshold: number) => at({ match: "weighted", conditions, threshold }, cells);
      expect(at({ match: "all", conditions }, cells)).toBe(as([n, n]));
      expect(at({ match: "any", conditions }, cells)).toBe(as([1, n]));
      expect(upTo(n + 1).map(least)).toEqual(upTo(n + 1).map((k) => as([k, n])));
    }
  });

  it("negated, answers as the outcomes outside its bounds do", () => {
    const outside = (n: number) =>
      pairs(n).map((bounds): Form => ({ bounds, holds: (count) => !between(bounds).holds(count) }));
    for (const size of SIZES) expect(disagreeing(size, outside, { negate: true })).toEqual([]);
  });

  it("negates at least k as at most one less", () => {
    const cells = fc.array(truth, { maxLength: 8 });
    fc.assert(
      fc.property(cells, fc.integer({ min: -1, max: 9 }), (cells, k) => {
        const n = cells.length;
        const most = { match: "count", conditions: flags(n).map(isSet), atMost: k - 1 } as const;
        expect(at(counting(n, [k, n], { negate: true }), cells)).toBe(at(most, cells));
      }),
    );
  });

  it("is unknown for a condition or its negation while the condition is unknown", () => {
    const either = [isSet("f0"), { ...isSet("f0"), negate: true }];
    const one: Condition = { match: "count", conditions: either, atLeast: 1 };
    expect([at(one, [undefined]), at(one, [true]), at(one, [false])]).toEqual([
      undefined,
      true,
      true,
    ]);
    expect(at({ match: "any", conditions: either }, [undefined])).toBeUndefined();
  });
});

describe("count groups over conditions on one field that is not known", () => {
  const fields = { pages: { kind: "number" } } as const;
  const unread = snapshotOf(fields, { 1: { pages: { state: "unknown" } } });
  // A value on each number the conditions name and one in each gap between them.
  const VALUES = upTo(16).map((i) => i / 2 - 1);
  const test = fc.record({
    field: fc.constant("pages"),
    operator: fc.constantFrom(
      "equals",
      "lessThan",
      "lessThanOrEqual",
      "greaterThan",
      "greaterThanOrEqual",
    ),
    value: fc.integer({ min: 0, max: 6 }),
    negate: fc.boolean(),
  }) as fc.Arbitrary<Condition>;
  const over = (conditions: Condition[], atLeast: number, atMost: number): Condition => ({
    match: "count",
    conditions,
    atLeast,
    atMost,
  });
  /** What the values the field could have agree on. */
  const byValue = (group: Condition) =>
    agreed(
      VALUES.map(
        (pages) => evaluate(group, 1, snapshotOf(fields, { 1: { pages } }), noon) === true,
      ),
    );

  it("never give a true or a false that a value of the field contradicts", () => {
    const members = fc.array(test, { minLength: 2, maxLength: 3 });
    fc.assert(
      fc.property(members, fc.nat(3), fc.nat(3), (conditions, atLeast, atMost) => {
        const group = over(conditions, atLeast, atMost);
        expect([undefined, byValue(group)]).toContain(evaluate(group, 1, unread, noon));
      }),
    );
  });

  // Whatever the value, one of the first two passes and the other fails.
  const above: Condition = { field: "pages", operator: "greaterThan", value: 5 };
  const upToFive: Condition = { field: "pages", operator: "lessThanOrEqual", value: 5 };
  const four: Condition = { field: "pages", operator: "equals", value: 4 };
  const MEMBERS = { two: [above, upToFive], three: [above, upToFive, four] };
  const split: [keyof typeof MEMBERS, number, number, Truth, Truth][] = [
    ["two", 0, 0, undefined, false],
    ["two", 0, 1, undefined, true],
    ["two", 0, 2, true, true],
    ["two", 1, 1, undefined, true],
    ["two", 1, 2, undefined, true],
    ["two", 2, 2, undefined, false],
    ["three", 0, 0, undefined, false],
    ["three", 1, 2, undefined, true],
    ["three", 2, 3, undefined, undefined],
    ["three", 3, 3, undefined, false],
  ];

  it.each(split)(
    "answer %s conditions that split its values, from %i to %i, as %o where the values give %o",
    (members, atLeast, atMost, answer, values) => {
      const group = over(MEMBERS[members], atLeast, atMost);
      expect([evaluate(group, 1, unread, noon), byValue(group)]).toEqual([answer, values]);
    },
  );
});

describe("a definition", () => {
  const s = snapshotOf(
    { pages: { kind: "number" }, title: { kind: "string" }, tags: { kind: "set" } },
    {
      1: { pages: 90, title: "Amber Road", tags: ["sea"] },
      2: { pages: 400, title: "blue hour", tags: [] },
      3: { pages: { state: "loading" }, tags: ["sea", "war"] },
      4: {},
    },
  );
  const pages = fc.integer({ min: 0, max: 500 });
  const flags = { negate: optional(fc.boolean()), ifUnknown: optional(fc.boolean()) };
  const leaf = fc.oneof(
    fc.record(
      {
        field: fc.constant("pages"),
        operator: fc.constantFrom("equals", "lessThan", "greaterThanOrEqual"),
        value: pages,
        unknownAs: optional(pages),
        ...flags,
      },
      { requiredKeys: ["field", "operator", "value"] },
    ),
    fc.record(
      {
        field: fc.constant("title"),
        operator: fc.constantFrom("contains", "startsWith"),
        value: fc.constantFrom("a", "Blue", "road", ""),
        matchCase: optional(fc.boolean()),
        matchMarks: optional(fc.boolean()),
        ...flags,
      },
      { requiredKeys: ["field", "operator", "value"] },
    ),
    fc.record(
      {
        field: fc.constant("tags"),
        operator: fc.constantFrom("hasAnyOf", "hasAllOf"),
        value: fc.subarray(["sea", "war", "home"]),
        ...flags,
      },
      { requiredKeys: ["field", "operator", "value"] },
    ),
    fc.record({
      clock: fc.constant("hour"),
      operator: fc.constant("within"),
      value: fc.tuple(fc.integer({ min: 0, max: 23 }), fc.integer({ min: 0, max: 23 })),
    }),
  ) as fc.Arbitrary<Condition>;
  const { definition } = fc.letrec<{ definition: Condition }>((tie) => ({
    definition: fc.oneof({ depthSize: "small" }, leaf, groupOf(tie("definition"))),
  }));

  it("reads as the condition it is written as", () => {
    fc.assert(
      fc.property(definition, (written) => {
        const filters = { t: { condition: written as Definition } };
        const read = expandCondition({ filter: "t" }, { filters }, noon);
        for (const item of s.items)
          expect(evaluate(read, item, s, noon)).toBe(evaluate(written, item, s, noon));
      }),
    );
  });
});

describe("text without marks", () => {
  // Marks that stay and marks that go, the signs that go from between them, and letters.
  const marks = [
    "\u05b8",
    "\u05b4",
    "\u064e",
    "\u0651",
    "\u093e",
    "\u094d",
    "\u0e38",
    "\u0e48",
    "\u0301",
    "\u0327",
  ];
  const piece = fc.oneof(
    fc.constantFrom(...marks),
    fc.constantFrom(..."._-/ !"),
    fc.constantFrom(..."aÉßİΣйが가\u05d1"),
    fc.string({ unit: "binary", maxLength: 2 }),
  );
  const text = fc.array(piece, { maxLength: 8 }).map((pieces) => pieces.join(""));

  it("folds to itself once folded", () => {
    fc.assert(
      fc.property(text, (written) => {
        const folded = plainText(written);
        expect(plainText(folded)).toBe(folded);
      }),
      // A sign dropped from between two marks leaves them out of their canonical order.
      { examples: [["\u05d1\u05b8.\u05b4"]] },
    );
  });
});
