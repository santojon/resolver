import { describe, expect, it } from "vitest";
import { type Condition, type ConditionGroup, evaluate, passing, type Truth } from "../src";
import { noon, snapshotOf } from "./snapshot";

const s = snapshotOf(
  { pages: { kind: "number" } },
  { 1: { pages: 7 }, 2: { pages: 700 }, 3: { pages: { state: "loading" } } },
);
const YES: Condition = { field: "pages", operator: "isKnown" };
const NO: Condition = { field: "pages", operator: "isUnknown" };
const MAYBE: Condition = { field: "nothing", operator: "equals", value: 1 };
const member = (truth: Truth): Condition => (truth === undefined ? MAYBE : truth ? YES : NO);
const group = (match: string, truths: Truth[], rest: Partial<ConditionGroup> = {}) =>
  evaluate({ match, conditions: truths.map(member), ...rest } as Condition, 1, s, noon);

describe("all and any", () => {
  const table: [Truth, Truth, Truth, Truth][] = [
    [true, true, true, true],
    [true, false, false, true],
    [true, undefined, undefined, true],
    [false, false, false, false],
    [false, undefined, false, undefined],
    [undefined, undefined, undefined, undefined],
  ];

  it.each(table)("join %o and %o to %o and %o, in either order", (a, b, all, any) => {
    expect([group("all", [a, b]), group("all", [b, a])]).toEqual([all, all]);
    expect([group("any", [a, b]), group("any", [b, a])]).toEqual([any, any]);
  });

  it.each(table)("negate the join of %o and %o, unknown staying unknown", (a, b, all, any) => {
    const not = (truth: Truth) => (truth === undefined ? undefined : !truth);
    expect(group("all", [a, b], { negate: true })).toBe(not(all));
    expect(group("any", [a, b], { negate: true })).toBe(not(any));
  });

  it("stay unknown for two conditions that split the values of one unknown cell", () => {
    const either: Condition = {
      match: "any",
      conditions: [
        { field: "pages", operator: "greaterThan", value: 5 },
        { field: "pages", operator: "lessThanOrEqual", value: 5 },
      ],
    };
    expect(evaluate(either, 3, s, noon)).toBeUndefined();
  });

  it("join no condition as nothing failing and nothing passing, and negate", () => {
    expect([group("all", []), group("all", [], { negate: true })]).toEqual([true, false]);
    expect([group("any", []), group("any", [], { negate: true })]).toEqual([false, true]);
  });

  it("join as all under a match that is none of the four", () => {
    expect(group("none", [true, false])).toBe(false);
    expect(group("none", [true, true])).toBe(true);
    expect(group("none", [true, undefined])).toBeUndefined();
  });
});

describe("a weighted group", () => {
  it("passes when the weights of its true conditions reach the threshold", () => {
    expect(group("weighted", [true, false], { weights: [2, 1], threshold: 2 })).toBe(true);
    expect(group("weighted", [false, true], { weights: [2, 1], threshold: 2 })).toBe(false);
  });

  it("takes a missing weight or threshold, or one that is no finite number, as 1", () => {
    expect(group("weighted", [false, true])).toBe(true);
    expect(group("weighted", [false, true], { weights: [5] })).toBe(true);
    const odd = { weights: [Number.NaN, "3" as never] };
    expect(group("weighted", [true, true], { ...odd, threshold: 2 })).toBe(true);
    expect(group("weighted", [true, true], { ...odd, threshold: 3 })).toBe(false);
    expect(group("weighted", [true, false], { threshold: Number.POSITIVE_INFINITY })).toBe(true);
  });

  it("counts a weight of zero for nothing and a negative one against", () => {
    expect(group("weighted", [true, false], { weights: [0, 1] })).toBe(false);
    expect(group("weighted", [true, false], { weights: [2, -1], threshold: 2 })).toBe(true);
    expect(group("weighted", [true, true], { weights: [2, -1], threshold: 2 })).toBe(false);
  });

  it("is unknown while an unknown condition could still decide it", () => {
    const reach = (threshold: number) => group("weighted", [true, undefined], { threshold });
    expect([reach(1), reach(2), reach(3)]).toEqual([true, undefined, false]);
  });

  it("takes an unknown condition of negative weight as one that may count against", () => {
    const pull = (threshold: number) =>
      group("weighted", [true, undefined], { weights: [2, -1], threshold });
    expect([pull(1), pull(2), pull(3)]).toEqual([true, undefined, false]);
  });

  it("sums zero without conditions, and negates", () => {
    const none = (threshold: number, negate = false) =>
      group("weighted", [], { threshold, negate });
    expect([none(1), none(0), none(-1)]).toEqual([false, true, true]);
    expect([none(1, true), none(0, true), none(-1, true)]).toEqual([true, false, false]);
  });
});

describe("a count group", () => {
  // A row is the truths of its conditions: T true, F false, ? unknown. Each letter of its answers
  // is for one pair of bounds, `atLeast` then `atMost`, from 0 and 0 to the number of conditions.
  const TABLES: Record<string, string> = {
    T: "FTFT",
    "?": "?TF?",
    F: "TTFF",
    TT: "FFTFFTFFT",
    "T?": "F?TF?TFF?",
    TF: "FTTFTTFFF",
    "??": "??TF??FF?",
    "?F": "?TTF??FFF",
    FF: "TTTFFFFFF",
    TTT: "FFFTFFFTFFFTFFFT",
    "TT?": "FF?TFF?TFF?TFFF?",
    TTF: "FFTTFFTTFFTTFFFF",
    "T??": "F??TF??TFF??FFF?",
    "T?F": "F?TTF?TTFF??FFFF",
    TFF: "FTTTFTTTFFFFFFFF",
    "???": "???TF???FF??FFF?",
    "??F": "??TTF???FF??FFFF",
    "?FF": "?TTTF???FFFFFFFF",
    FFF: "TTTTFFFFFFFFFFFF",
  };
  const LETTERS = "T?F";
  const truthOf = (letter: string): Truth => (letter === "?" ? undefined : letter === "T");
  const letterOf = (truth: Truth) => (truth === undefined ? "?" : truth ? "T" : "F");
  const upTo = (n: number) => Array.from({ length: n + 1 }, (_, i) => i);
  /** Every way to write the truths of so many conditions, in every order. */
  const written = (size: number): string[] =>
    size === 0 ? [""] : written(size - 1).flatMap((head) => [...LETTERS].map((l) => head + l));
  const rowOf = (truths: string) =>
    [...truths].sort((a, b) => LETTERS.indexOf(a) - LETTERS.indexOf(b)).join("");
  const answers = (truths: string, negate = false) =>
    upTo(truths.length)
      .flatMap((atLeast) => upTo(truths.length).map((atMost) => ({ atLeast, atMost, negate })))
      .map((bounds) => letterOf(group("count", [...truths].map(truthOf), bounds)))
      .join("");

  it.each([1, 2, 3])("answers every truth of %i conditions by its table", (size) => {
    for (const truths of written(size)) expect(answers(truths)).toBe(TABLES[rowOf(truths)]);
  });

  it.each([1, 2, 3])("negates each answer over %i conditions, unknown staying unknown", (size) => {
    const flipped = (row: string) => row.replace(/[TF]/g, (l) => (l === "T" ? "F" : "T"));
    for (const truths of written(size))
      expect(answers(truths, true)).toBe(flipped(TABLES[rowOf(truths)] ?? ""));
  });

  it("takes a bound left out or null as no bound", () => {
    expect(group("count", [true, undefined, false])).toBe(true);
    expect(group("count", [true, true], { atLeast: 2 })).toBe(true);
    expect(group("count", [false, false], { atMost: 0 })).toBe(true);
    expect(group("count", [true, undefined], { atLeast: null as never, atMost: 2 })).toBe(true);
    expect(
      group("count", [true, undefined], { atLeast: 2, atMost: null as never }),
    ).toBeUndefined();
  });

  it.each([1.5, "2", Number.NaN, Number.POSITIVE_INFINITY])(
    "is unknown, negated or not, under the bound %o",
    (odd) => {
      const under = (rest: object) => group("count", [true, false], rest);
      expect([under({ atLeast: odd }), under({ atLeast: odd, negate: true })]).toEqual([
        undefined,
        undefined,
      ]);
      expect([under({ atMost: odd }), under({ atMost: odd, negate: true })]).toEqual([
        undefined,
        undefined,
      ]);
    },
  );

  it("reads a bound as written when it is negative, above its conditions or above the other", () => {
    expect(group("count", [true, false], { atLeast: -1 })).toBe(true);
    expect(group("count", [false, false], { atMost: -1 })).toBe(false);
    expect(group("count", [true, undefined], { atLeast: 3 })).toBe(false);
    expect(group("count", [true, undefined], { atLeast: 2, atMost: 1 })).toBe(false);
    expect(group("count", [true, undefined], { atLeast: 2, atMost: 1, negate: true })).toBe(true);
  });

  it("counts a condition once for each place it takes", () => {
    const twice = (rest: object) =>
      evaluate({ match: "count", conditions: [YES, YES], ...rest }, 1, s, noon);
    expect([twice({ atLeast: 2 }), twice({ atMost: 1 })]).toEqual([true, false]);
  });

  it("reads no weight and no threshold", () => {
    const loaded = { weights: [0, 5], threshold: 9 };
    expect(group("count", [true, false], { atLeast: 1, atMost: 1, ...loaded })).toBe(true);
    expect(group("count", [true, false], loaded)).toBe(true);
  });

  it("passes without conditions when zero is within its bounds", () => {
    expect([group("count", []), group("count", [], { negate: true })]).toEqual([true, false]);
    expect([group("count", [], { atLeast: 1 }), group("count", [], { atMost: 0 })]).toEqual([
      false,
      true,
    ]);
  });

  it("stays unknown for two conditions that split the values of one unknown cell", () => {
    const split: Condition[] = [
      { field: "pages", operator: "greaterThan", value: 5 },
      { field: "pages", operator: "lessThanOrEqual", value: 5 },
    ];
    const one: Condition = { match: "count", conditions: split, atLeast: 1 };
    expect([evaluate(one, 3, s, noon), evaluate(one, 1, s, noon)]).toEqual([undefined, true]);
  });
});

describe("depth", () => {
  const nested = (groups: number): Condition =>
    groups === 0 ? YES : { match: "all", conditions: [nested(groups - 1)] };

  it("reads a condition 32 groups deep and is unknown one deeper", () => {
    expect(evaluate(nested(32), 1, s, noon)).toBe(true);
    expect(evaluate(nested(33), 1, s, noon)).toBeUndefined();
  });
});

describe("a group that holds itself", () => {
  const holding = (match: "all" | "any", ...beside: Condition[]): Condition => {
    const conditions = [...beside];
    const group: Condition = { match, conditions };
    conditions.push(group);
    return group;
  };

  it("is unknown where it comes up again", () => {
    expect(evaluate(holding("all"), 1, s, noon)).toBeUndefined();
    expect(evaluate(holding("all", YES), 1, s, noon)).toBeUndefined();
    expect(evaluate(holding("all", NO), 1, s, noon)).toBe(false);
  });

  it("is not walked again, however many of its members it is", () => {
    const conditions: Condition[] = [];
    const twice: Condition = { match: "all", conditions };
    conditions.push(twice, twice);
    expect(evaluate(twice, 1, s, noon)).toBeUndefined();
  });

  it("leaves a true condition beside it to decide under any", () => {
    expect(evaluate({ match: "any", conditions: [holding("all"), YES] }, 1, s, noon)).toBe(true);
    expect(evaluate(holding("any", YES), 1, s, noon)).toBe(true);
  });

  it("passes no item when nothing beside it decides", () => {
    expect(passing(holding("all", YES), s.items, s, noon)).toEqual([]);
  });

  it("is not a group that only comes twice, which is read both times", () => {
    const shared: Condition = { match: "all", conditions: [YES] };
    expect(evaluate({ match: "all", conditions: [shared, shared] }, 1, s, noon)).toBe(true);
  });
});

describe("a filter condition nothing read", () => {
  const unread: Condition = { filter: "short" };

  it("is unknown, alone and negated", () => {
    expect(evaluate(unread, 1, s, noon)).toBeUndefined();
    expect(evaluate({ ...unread, negate: true }, 1, s, noon)).toBeUndefined();
  });

  it("passes no item, alone or beside a true condition", () => {
    expect(passing(unread, s.items, s, noon)).toEqual([]);
    expect(passing({ match: "all", conditions: [YES, unread] }, s.items, s, noon)).toEqual([]);
  });
});

describe("the items a condition passes", () => {
  const short: Condition = { field: "pages", operator: "lessThan", value: 100 };

  it("are the ones it is true for, in the order given", () => {
    expect(passing({ ...short, negate: true }, [3, 2, 1], s, noon)).toEqual([2]);
    expect(passing({ field: "pages", operator: "isKnown" }, [2, 3, 1], s, noon)).toEqual([2, 1]);
  });

  it("are every item when there is no condition", () => {
    expect(passing(undefined, [3, 9, 1], s, noon)).toEqual([3, 9, 1]);
  });
});
