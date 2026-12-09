import { describe, expect, it } from "vitest";
import {
  absentIn,
  type Condition,
  type ConditionGroup,
  type DefinedField,
  type Definition,
  type Definitions,
  definitionCondition,
  dependencies,
  expandCondition,
  type OptionValue,
  passing,
  type Request,
  resolve,
  validateRequest,
} from "../src";
import { invented, world } from "./items";
import { noon, snapshotOf } from "./snapshot";

const s = snapshotOf(
  { title: { kind: "string" }, pages: { kind: "number" }, tags: { kind: "set" } },
  {
    1: { title: "amber road", pages: 90, tags: ["sea"] },
    2: { title: "blue hour", pages: 400, tags: ["war", "sea"] },
    3: { pages: { state: "loading" }, tags: [] },
  },
);
const PASS: Definition = { match: "all", conditions: [] };
const FAIL: Definition = { match: "any", conditions: [] };
const SHORT: DefinedField = { field: "pages", operator: "lessThan", value: 100 };
const LONG: DefinedField = { field: "pages", operator: "greaterThan", value: 300 };

const reading = (condition: Definition, options?: Record<string, unknown>, joined = false) =>
  expandCondition({ filter: "t", options }, { filters: { t: { condition } } }, noon, joined);
const stored = (options?: Record<string, unknown>): Condition => ({ filter: "t", options });
/** What a field definition's value reads as, or `undefined` when the reading leaves it stored. */
const readAs = (value: unknown, options: Record<string, unknown>) =>
  (
    reading({ field: "pages", operator: "equals", value } as Definition, options) as {
      value?: unknown;
    }
  ).value;
const items = (condition: Definition, options?: Record<string, unknown>) =>
  passing(reading(condition, options), s.items, s, noon);

describe("reading a condition", () => {
  const definitions: Definitions = {
    filters: {
      short: {
        condition: { field: "pages", operator: "lessThan", value: { option: "max", default: 100 } },
      },
      tagged: {
        condition: { field: "tags", operator: "has", value: { option: "tag" }, ifUnknown: false },
        joined: true,
      },
    },
  };
  const short = (max: number, negate?: true): Condition => ({
    field: "pages",
    operator: "lessThan",
    value: max,
    ...(negate ? { negate } : {}),
  });

  it("replaces filter conditions at any depth and leaves the rest as they are", () => {
    const title: Condition = { field: "title", operator: "contains", value: "a" };
    const morning: Condition = { clock: "hour", operator: "within", value: [6, 12] };
    const tree = (a: Condition, b: Condition, c: Condition): Condition => ({
      match: "all",
      conditions: [
        a,
        title,
        { match: "any", conditions: [b, morning, { match: "all", negate: true, conditions: [c] }] },
      ],
    });
    const asked = tree(
      { filter: "short" },
      { filter: "short", options: { max: 50 } },
      { filter: "short", options: { max: 10 }, negate: true },
    );
    const read = expandCondition(asked, definitions, noon);
    expect(read).toEqual(tree(short(100), short(50), short(10, true)));
    expect(expandCondition(asked, definitions, noon)).toEqual(read);
  });

  it("leaves a type nothing defines as stored", () => {
    const orphan: Condition = { filter: "gone", options: { a: 1 }, negate: true };
    expect(expandCondition(orphan, definitions, noon)).toEqual(orphan);
  });

  it("reads on a joined result only a type marked for it", () => {
    const short: Condition = { filter: "short" };
    expect(expandCondition(short, definitions, noon, true)).toEqual(short);
    expect(
      expandCondition({ filter: "tagged", options: { tag: "sea" } }, definitions, noon, true),
    ).toEqual({ field: "tags", operator: "has", value: "sea" });
  });

  it("drops the stand-in and the answer on a joined result", () => {
    const standing: Definition = { ...SHORT, unknownAs: 0, ifUnknown: true, matchCase: true };
    const defs = { filters: { t: { condition: standing, joined: true } } };
    expect(expandCondition({ filter: "t" }, defs, noon, true)).toEqual({
      ...SHORT,
      matchCase: true,
    });
  });

  it("negates the whole reading of a negated filter condition", () => {
    const either: Definition = { match: "any", conditions: [SHORT, LONG] };
    const defs = { filters: { t: { condition: either } } };
    expect(expandCondition({ filter: "t", negate: true }, defs, noon)).toEqual({
      ...either,
      negate: true,
    });
    const neither: Definition = { ...either, negate: true };
    expect(
      expandCondition(
        { filter: "t", negate: true },
        { filters: { t: { condition: neither } } },
        noon,
      ),
    ).toEqual({ ...either, negate: false });
  });
});

describe("a stored option", () => {
  const text = { option: "text", default: "a" };

  it.each([
    [{}, "a"],
    [{ text: null }, "a"],
    [{ text: "b" }, "b"],
    [{ text: 5 }, "a"],
    [{ text: ["b"] }, "a"],
    [{ text: true }, "a"],
  ])("reads %o against a text default as %o", (options, read) => {
    expect(readAs(text, options)).toBe(read);
  });

  it("reads a value of another kind than a list or a flag default as the default", () => {
    expect(readAs({ option: "tags", default: ["x"] }, { tags: "sea" })).toEqual(["x"]);
    expect(readAs({ option: "on", default: false }, { on: "yes" })).toBe(false);
  });

  it("reads as stored without a default, and is unreadable when missing", () => {
    expect(readAs({ option: "text" }, { text: 5 })).toBe(5);
    expect(reading({ ...SHORT, value: { option: "text" } }, {})).toEqual(stored({}));
    expect(readAs({ option: "text" }, { text: null })).toBeUndefined();
  });

  it.each([
    ["20", 20],
    ["", 0],
    [[], 0],
    [true, 1],
    ["abc", 5],
    [Number.POSITIVE_INFINITY, 5],
  ])("converts %o against a numeric default as JavaScript does", (value, read) => {
    expect(readAs({ option: "n", default: 5 }, { n: value })).toBe(read);
  });

  it("reads through a table by the stored value's text, member by member for a list", () => {
    const level = { option: "level", map: { low: 10, high: 100, 2: 20 } };
    expect(readAs(level, { level: "high" })).toBe(100);
    expect(readAs(level, { level: 2 })).toBe(20);
    const names = { option: "tags", map: { a: "sea", b: "war" } };
    expect(readAs(names, { tags: ["a", "b"] })).toEqual(["sea", "war"]);
  });

  it("is unreadable for a value its table does not name", () => {
    const level = { option: "level", map: { low: 10 } };
    expect(reading({ ...SHORT, value: level }, { level: "mid" })).toEqual(stored({ level: "mid" }));
    expect(readAs({ option: "tags", map: { a: "sea" } }, { tags: ["a", "c"] })).toBeUndefined();
    expect(readAs(level, { level: "toString" })).toBeUndefined();
  });

  it("multiplies by its factor a number, numeric text and what its table gives", () => {
    const hours = { option: "hours", times: 60 };
    expect([readAs(hours, { hours: 2 }), readAs(hours, { hours: "2" })]).toEqual([120, 120]);
    expect(readAs({ option: "size", map: { long: 5 }, times: 100 }, { size: "long" })).toBe(500);
  });

  it("is unreadable for a factor on a flag or on what converts to no number", () => {
    const hours = { option: "hours", times: 60 };
    expect(readAs(hours, { hours: true })).toBeUndefined();
    expect(readAs(hours, { hours: "soon" })).toBeUndefined();
  });
});

describe("the values of a definition", () => {
  const second = Math.floor(noon.now / 1000);

  it("reads a time some seconds ago from the clock's current second", () => {
    const late = { ...noon, now: noon.now + 999 };
    const ago = (secondsAgo: unknown, options = {}) =>
      (
        expandCondition(
          { filter: "t", options },
          { filters: { t: { condition: { ...SHORT, value: { secondsAgo } } as Definition } } },
          late,
        ) as { value?: unknown }
      ).value;
    expect(ago(90)).toBe((second - 90) * 1000);
    expect(ago(90.9)).toBe((second - 90) * 1000);
    expect(ago({ option: "s", default: 30 }, { s: "60" })).toBe((second - 60) * 1000);
    expect(ago({ option: "s" }, { s: "60" })).toBeUndefined();
  });

  it("is unreadable for a list that holds an unreadable option", () => {
    const pair = [{ option: "low", default: 1 }, { option: "high" }];
    expect(readAs(pair, { high: 9 })).toEqual([1, 9]);
    expect(readAs(pair, {})).toBeUndefined();
  });

  it("reads one value given to a list operator as a list of one", () => {
    const among = (operator: string, value: unknown) =>
      (
        definitionCondition({ field: "tags", operator, value } as Definition, noon) as {
          value: unknown;
        }
      ).value;
    expect(among("hasAnyOf", "sea")).toEqual(["sea"]);
    expect(among("hasAllOf", 7)).toEqual([7]);
    expect(among("isAnyOf", ["sea"])).toEqual(["sea"]);
    expect(among("has", "sea")).toBe("sea");
  });

  it("keeps a field definition's flags, stand-in and answer", () => {
    const flagged: Definition = {
      field: "title",
      operator: "contains",
      value: "a",
      negate: true,
      matchCase: true,
      matchMarks: false,
      unknownAs: "",
      ifUnknown: false,
    };
    expect(definitionCondition(flagged, noon)).toEqual(flagged);
  });

  it("reads a clock definition with its value and its negation", () => {
    const window: Definition = {
      clock: "hour",
      operator: "within",
      value: [{ option: "from", default: 9 }, 17],
      negate: true,
    };
    expect(reading(window, { from: 12 })).toEqual({ ...window, value: [12, 17] });
    expect(reading({ clock: "hour", operator: "isAnyOf", value: { option: "hours" } }, {})).toEqual(
      stored({}),
    );
  });

  it("keeps a pattern that does not compile as stored, and no item passes it", () => {
    const named: Definition = { field: "title", operator: "matches", value: { option: "pattern" } };
    expect(reading(named, { pattern: "(" })).toEqual({ ...named, value: "(" });
    expect(items(named, { pattern: "(" })).toEqual([]);
    expect(items({ ...named, unknownAs: "" }, { pattern: "(" })).toEqual([]);
    expect(items({ ...named, negate: true }, { pattern: "(" })).toEqual([]);
    expect(items({ ...named, unknownAs: "", negate: true }, { pattern: "(" })).toEqual([]);
    expect(items(named, { pattern: "^blue" })).toEqual([2]);
  });
});

describe("a group definition", () => {
  it("reads its members from a list of definitions", () => {
    expect(reading({ match: "any", conditions: [SHORT, LONG] })).toEqual({
      match: "any",
      conditions: [SHORT, LONG],
    });
  });

  it("reads the conditions stored under an option, each through the definitions", () => {
    const group: Definition = { match: "all", conditions: { option: "rules" } };
    const defs: Definitions = { filters: { t: { condition: group }, short: { condition: SHORT } } };
    const rules = [{ filter: "short" }, LONG, "not a condition", null];
    expect(expandCondition({ filter: "t", options: { rules } }, defs, noon)).toEqual({
      match: "all",
      conditions: [SHORT, LONG],
    });
  });

  it("applies a template to each member of a stored list, the member as its value", () => {
    const tagged: Definition = {
      match: "any",
      conditions: { option: "tags", each: { field: "tags", operator: "has" } },
    };
    expect(reading(tagged, { tags: ["sea", "war"] })).toEqual({
      match: "any",
      conditions: [
        { field: "tags", operator: "has", value: "sea" },
        { field: "tags", operator: "has", value: "war" },
      ],
    });
  });

  it("reads a member's properties in a template, and fails a member that lacks one", () => {
    const ranges: Definition = {
      match: "any",
      conditions: {
        option: "ranges",
        each: {
          field: "pages",
          operator: "between",
          value: [{ member: "min" }, { member: "max" }],
        },
      },
    };
    const within = (min: number, max: number) => ({
      field: "pages",
      operator: "between",
      value: [min, max],
    });
    const lacking = [{ min: 1, max: 99 }, { min: 300 }, "text", { min: 350, max: 500 }];
    expect(reading(ranges, { ranges: lacking })).toEqual({
      match: "any",
      conditions: [within(1, 99), within(350, 500)],
    });
    expect(items({ ...ranges, match: "all" }, { ranges: lacking })).toEqual([]);
  });

  it("has no member for an option that holds no list", () => {
    const tagged: Definition = {
      match: "all",
      conditions: { option: "tags", each: { field: "tags", operator: "has" } },
    };
    expect(items(tagged, { tags: "sea" })).toEqual([1, 2, 3]);
    expect(items({ match: "any", conditions: { option: "rules" } }, { rules: SHORT })).toEqual([]);
  });

  it("reads a stored option inside a template as missing", () => {
    const under = (value: OptionValue): Definition => ({
      match: "any",
      conditions: { option: "shelves", each: { field: "pages", operator: "lessThan", value } },
    });
    const options = { shelves: ["a"], max: 500 };
    expect(items(under({ option: "max", default: 100 }), options)).toEqual([1]);
    expect(items(under({ option: "max" }), options)).toEqual([]);
  });

  it("settles a member that always passes or always fails", () => {
    expect(reading({ match: "all", conditions: [PASS, SHORT] })).toEqual({
      match: "all",
      conditions: [SHORT],
    });
    expect(reading({ match: "any", conditions: [FAIL, SHORT] })).toEqual({
      match: "any",
      conditions: [SHORT],
    });
    expect(items({ match: "all", conditions: [SHORT, FAIL] })).toEqual([]);
    expect(items({ match: "any", conditions: [SHORT, PASS] })).toEqual([1, 2, 3]);
  });

  it("is unreadable with an unreadable member", () => {
    const needy: Definition = { ...SHORT, value: { option: "max" } };
    expect(reading({ match: "any", conditions: [PASS, needy] })).toEqual(stored());
  });

  it("passes as all and fails as any without members, and negates", () => {
    expect([items(PASS), items(FAIL)]).toEqual([[1, 2, 3], []]);
    expect(items({ ...PASS, negate: true })).toEqual([]);
    expect(items({ ...FAIL, negate: true })).toEqual([1, 2, 3]);
    expect(items({ match: "any", conditions: [FAIL, FAIL] })).toEqual([]);
  });

  it("reads one that always passes or always fails as the empty group of that answer", () => {
    expect([reading(PASS), reading({ ...FAIL, negate: true })]).toEqual([PASS, PASS]);
    expect([reading(FAIL), reading({ ...PASS, negate: true })]).toEqual([FAIL, FAIL]);
  });
});

describe("a group without conditions", () => {
  const table: [ConditionGroup["match"], boolean, boolean][] = [
    ["all", false, true],
    ["all", true, false],
    ["any", false, false],
    ["any", true, true],
    ["weighted", false, false],
    ["weighted", true, true],
    ["count", false, true],
    ["count", true, false],
  ];

  it.each(table)(
    "of match %s, negated %o, gives %o stored and as a definition",
    (match, negate, answer) => {
      const empty = { match, conditions: [], negate };
      const passed = answer ? [1, 2, 3] : [];
      expect(passing(empty, s.items, s, noon)).toEqual(passed);
      expect(items(empty)).toEqual(passed);
    },
  );
});

describe("a weighted group definition", () => {
  const weighted = (conditions: Definition[], rest: object = {}): Definition => ({
    match: "weighted",
    conditions,
    weights: { option: "weights" },
    threshold: { option: "min", default: 1 },
    ...rest,
  });

  it("reads its weights and threshold from the options, numeric text counting", () => {
    expect(reading(weighted([SHORT, LONG]), { weights: [2, "3"], min: 4 })).toEqual({
      match: "weighted",
      conditions: [SHORT, LONG],
      weights: [2, 3],
      threshold: 4,
    });
  });

  it("takes a weight or a threshold that is no finite number as 1", () => {
    const odd = weighted([SHORT, LONG], { threshold: { option: "min" } });
    expect(reading(odd, { weights: ["heavy"], min: "2" })).toMatchObject({
      weights: [1, 1],
      threshold: 1,
    });
    expect(reading(weighted([SHORT], { weights: [7] }), {})).toMatchObject({ weights: [7] });
  });

  it("lowers the threshold by a passing member's weight and drops a failing one", () => {
    const options = { weights: [2, 3, 4, 5], min: 6 };
    expect(reading(weighted([SHORT, FAIL, PASS, LONG]), options)).toEqual({
      match: "weighted",
      conditions: [SHORT, LONG],
      weights: [2, 5],
      threshold: 2,
    });
  });

  it("passes with no member left when nothing of the threshold is left", () => {
    expect(items(weighted([PASS, FAIL]), { min: 1 })).toEqual([1, 2, 3]);
    expect(items(weighted([PASS, FAIL]), { min: 2 })).toEqual([]);
    expect(items(weighted([PASS], { negate: true }), { min: 1 })).toEqual([]);
  });

  it("is unreadable when its threshold is", () => {
    const needy = weighted([SHORT], { threshold: { option: "min" } });
    expect(reading(needy, {})).toEqual(stored({}));
  });
});

describe("a count group definition", () => {
  const counting = (conditions: Definition[], rest: object = {}): Definition => ({
    match: "count",
    conditions,
    atLeast: { option: "min" },
    atMost: { option: "max", default: 2 },
    ...rest,
  });

  it("reads its bounds as values, and leaves out one that is left out or null", () => {
    const read = { match: "count", conditions: [SHORT, LONG], atLeast: 1, atMost: 2 };
    expect(reading(counting([SHORT, LONG]), { min: 1 })).toEqual(read);
    const least: Definition = { match: "count", conditions: [SHORT, LONG], atLeast: 1 };
    expect(reading(least)).toStrictEqual(least);
    expect(reading({ ...least, atMost: null as never })).toStrictEqual(least);
  });

  it("passes the items whose count is within its bounds", () => {
    expect(items(counting([SHORT, LONG]), { min: 1, max: 1 })).toEqual([1, 2]);
    expect(items(counting([SHORT, LONG]), { min: 0, max: 0 })).toEqual([]);
    expect(items(counting([SHORT, LONG], { negate: true }), { min: 2 })).toEqual([1, 2]);
  });

  it("lowers both bounds for a member that always passes and drops one that always fails", () => {
    const members = [SHORT, FAIL, PASS, LONG, PASS];
    expect(reading(counting(members), { min: 3, max: 4 })).toEqual({
      match: "count",
      conditions: [SHORT, LONG],
      atLeast: 1,
      atMost: 2,
    });
    const most: Definition = { match: "count", conditions: [PASS, SHORT], atMost: 1 };
    expect(reading(most)).toStrictEqual({ match: "count", conditions: [SHORT], atMost: 0 });
  });

  it("passes with no member left when zero is within what is left of its bounds", () => {
    const settled = (min: number, max: number, rest?: object) =>
      items(counting([PASS, FAIL], rest), { min, max });
    expect([settled(1, 1), settled(0, 3), settled(2, 2), settled(0, 0)]).toEqual([
      [1, 2, 3],
      [1, 2, 3],
      [],
      [],
    ]);
    expect(settled(1, 1, { negate: true })).toEqual([]);
    expect(reading(counting([PASS, FAIL]), { min: 1, max: 1 })).toEqual(PASS);
  });

  it("is unreadable when one of its bounds is", () => {
    expect(reading(counting([SHORT]), {})).toEqual(stored({}));
    const needy = counting([SHORT], { atLeast: 0, atMost: { option: "max" } });
    expect(reading(needy, {})).toEqual(stored({}));
  });

  it("counts numeric text against a numeric default, and not without one", () => {
    const options = { min: "1", max: "1" };
    expect(reading(counting([SHORT, LONG]), options)).toMatchObject({ atLeast: "1", atMost: 1 });
    expect(items(counting([SHORT, LONG]), options)).toEqual([]);
  });

  it.each([1.5, "one", true])(
    "is unknown, negated or not, under a stored bound of %o, with members left or none",
    (min) => {
      for (const members of [[SHORT, PASS], [PASS]]) {
        expect(items(counting(members), { min })).toEqual([]);
        expect(items(counting(members, { negate: true }), { min })).toEqual([]);
      }
    },
  );
});

describe("a choice", () => {
  const branches = {
    option: "size",
    cases: { short: SHORT, 2: LONG },
    ifMissing: PASS,
    ifEmpty: FAIL,
  };
  const choice: Definition = { ...branches, otherwise: LONG };

  it.each([
    [{ size: "short" }, [1]],
    [{ size: 2 }, [2]],
    [{}, [1, 2, 3]],
    [{ size: null }, [1, 2, 3]],
    [{ size: "" }, []],
    [{ size: [] }, []],
    [{ size: "other" }, [2]],
    [{ size: ["short"] }, [2]],
    [{ size: { short: true } }, [2]],
  ])("reads the options %o as the branch that passes %o", (options, passed) => {
    expect(items(choice, options)).toEqual(passed);
  });

  it("passes when no branch applies", () => {
    expect(items(branches, { size: "other" })).toEqual([1, 2, 3]);
    expect(items({ option: "size" }, {})).toEqual([1, 2, 3]);
  });
});

describe("depth", () => {
  const nestedDefinition = (groups: number): Definition =>
    groups === 0 ? SHORT : { match: "all", conditions: [nestedDefinition(groups - 1)] };
  const nestedStored = (groups: number): Condition =>
    groups === 0 ? { filter: "t" } : { match: "all", conditions: [nestedStored(groups - 1)] };
  const bottom = (c: Condition): Condition =>
    "match" in c ? bottom(c.conditions[0] as Condition) : c;
  const defs: Definitions = { filters: { t: { condition: SHORT } } };

  it("reads a definition nested 32 deep and none deeper", () => {
    expect(definitionCondition(nestedDefinition(32), noon)).toBeDefined();
    expect(definitionCondition(nestedDefinition(33), noon)).toBeUndefined();
    expect(reading(nestedDefinition(33))).toEqual(stored());
  });

  it("leaves a stored condition unread below 32 groups", () => {
    expect(bottom(expandCondition(nestedStored(32), defs, noon))).toEqual(SHORT);
    expect(bottom(expandCondition(nestedStored(33), defs, noon))).toEqual({ filter: "t" });
  });
});

describe("a stored group that holds itself", () => {
  const conditions: Condition[] = [{ filter: "t" }];
  const holding: Condition = { match: "all", conditions };
  conditions.push(holding);
  const defs: Definitions = { filters: { t: { condition: SHORT } } };
  const request = (definitions: Definitions): Request => ({
    source: { kind: "filter", condition: holding },
    limit: 5,
    viewId: "row",
    seed: 7,
    clock: noon,
    definitions,
  });

  it("is left as stored where it comes up again, with the rest read", () => {
    const read = expandCondition(holding, defs, noon) as ConditionGroup;
    expect(read.conditions[0]).toEqual(SHORT);
    expect(read.conditions[1]).toBe(holding);
  });

  it("names a filter type nothing defines once among what is absent", () => {
    expect(absentIn(request({}), s)).toEqual(["condition t"]);
  });

  it("keeps its filter type unread where it was left as stored", () => {
    expect(absentIn(request(defs), s)).toEqual(["condition t"]);
  });
});

describe("a filter condition stored in its own options", () => {
  const options: Record<string, unknown> = {};
  const looping: Condition = { filter: "t", options };
  options.list = [looping, looping];
  const defs: Definitions = {
    filters: { t: { condition: { match: "any", conditions: { option: "list" } } } },
  };
  const request: Request = {
    source: { kind: "filter", condition: looping },
    limit: 5,
    viewId: "row",
    seed: 7,
    clock: noon,
    definitions: defs,
  };

  it("is left as stored where it comes up again", () => {
    const read = expandCondition(looping, defs, noon) as ConditionGroup;
    expect(read.conditions).toEqual([looping, looping]);
    expect(read.conditions[0]).toBe(looping);
  });

  it("reads as unknown, and is found unreadable", () => {
    expect(resolve(request, s).ids).toEqual([]);
    const codes = validateRequest(request, s).map((d) => d.code);
    expect(codes).toEqual(["filter.unreadable", "filter.unreadable"]);
  });

  it("reads its filter type once", () => {
    expect(dependencies(request, s).filters).toEqual(["t"]);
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
  const read = (filter: string, options: Record<string, unknown>, defs = invented) =>
    expandCondition({ filter, options }, defs, noon);
  const on = (c: Condition) => passing(c, [1, 2, 3], s, noon);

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
      on(expandCondition({ filter: "mode", options: { mode: "other" }, negate: true }, defs, noon)),
    ).toEqual([]);
  });

  it("holds one condition for each member of a stored list, and passes no item on a broken pattern", () => {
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
    const broken: Condition = { filter: "named", options: { pattern: "(" } };
    const named = (c: Condition) => passing(expandCondition(c, defs, noon), [1, 2], names, noon);
    expect([named(broken), named({ ...broken, negate: true })]).toEqual([[], []]);
  });
});
