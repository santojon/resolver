import { describe, expect, it } from "vitest";
import { type Clock, type Condition, evaluate, type ItemId, OPERATORS } from "../src";
import { world } from "./items";
import { noon, snapshotOf } from "./snapshot";

const DAY_MS = 86_400_000;
const utc = (iso: string) => Date.parse(`${iso}Z`);

describe("the operators of each field type", () => {
  it("lists exactly the operators each type offers", () => {
    const compare = ["lessThan", "lessThanOrEqual", "greaterThan", "greaterThanOrEqual"];
    const numbers = ["equals", ...compare, "between", "isAnyOf"];
    const days = ["before", "after", "between", "withinLastDays"];
    expect(OPERATORS).toEqual({
      boolean: ["equals"],
      number: numbers,
      percentage: numbers,
      duration: numbers,
      enum: ["isAnyOf"],
      string: ["contains", "startsWith", "matches", "isAnyOf"],
      date: days,
      datetime: [...days, ...compare],
      set: ["has", "hasAnyOf", "hasAllOf", "isEmpty"],
    });
  });
});

describe("text conditions", () => {
  const s = snapshotOf(
    { title: { kind: "string" }, level: { kind: "enum", values: ["low", "high"] } },
    {
      1: { title: "Café-Noir!", level: "high" },
      2: { title: "Война и мир" },
      3: { title: "Οδύσσεια" },
      4: { title: "紅樓夢" },
      5: { title: { state: "loading" } },
    },
  );
  const cafe = (operator: string, value: unknown, flags: object = {}) =>
    evaluate({ field: "title", operator, value, ...flags }, 1, s, noon);
  const passing = (c: Condition) => s.items.filter((item) => evaluate(c, item, s, noon) === true);

  it("compares without case unless the condition matches case", () => {
    expect(cafe("contains", "CAFÉ")).toBe(true);
    expect(cafe("contains", "CAFÉ", { matchCase: true })).toBe(false);
    expect(cafe("startsWith", "Café", { matchCase: true })).toBe(true);
    expect(cafe("isAnyOf", ["café-noir!"])).toBe(true);
    expect(cafe("isAnyOf", ["café-noir!"], { matchCase: true })).toBe(false);
  });

  it("keeps marks and punctuation unless the condition drops them", () => {
    expect(cafe("contains", "cafe")).toBe(false);
    expect(cafe("contains", "cafe", { matchMarks: false })).toBe(true);
    expect(cafe("startsWith", "cafe-noir", { matchMarks: false })).toBe(true);
    expect(cafe("isAnyOf", ["Cafe-Noir"], { matchMarks: false })).toBe(true);
    expect(cafe("isAnyOf", ["cafe noir"], { matchMarks: false })).toBe(false);
  });

  it("ignores case once marks are dropped, whatever the condition says of case", () => {
    expect(cafe("contains", "CAFE", { matchMarks: false, matchCase: true })).toBe(true);
  });

  it("matches a pattern against the text as stored, without case unless asked", () => {
    expect(cafe("matches", "^café")).toBe(true);
    expect(cafe("matches", "^café", { matchCase: true })).toBe(false);
    expect(cafe("matches", "^Café.Noir!$", { matchCase: true })).toBe(true);
    expect(cafe("matches", "^cafe", { matchMarks: false })).toBe(false);
  });

  it("keeps the letters of any script once marks are dropped", () => {
    const plain = { field: "title", matchMarks: false };
    expect(passing({ ...plain, operator: "contains", value: "МИР" })).toEqual([2]);
    expect(passing({ ...plain, operator: "startsWith", value: "οδυσ" })).toEqual([3]);
    expect(passing({ ...plain, operator: "isAnyOf", value: ["紅樓夢"] })).toEqual([4]);
  });

  it("compares an enum value as written", () => {
    const level = (value: string[]) =>
      evaluate({ field: "level", operator: "isAnyOf", value, matchCase: false }, 1, s, noon);
    expect([level(["high"]), level(["HIGH"])]).toEqual([true, false]);
  });
});

describe("text without marks, in any script", () => {
  // Each title beside what is left of it without case, accents and punctuation.
  const titles: [string, string][] = [
    ["Война и мир!", "воина и мир"],
    ["Οδύσσεια", "οδυσσεια"],
    ["«कमल»", "कमल"],
    ["कमाल", "कमाल"],
    ["《紅樓夢》", "紅樓夢"],
    ["ガンダム", "カンタム"],
  ];
  const s = snapshotOf(
    { title: { kind: "string" } },
    Object.fromEntries(titles.map(([title], i) => [i + 1, { title }])),
  );
  const passing = (operator: string, value: unknown) =>
    s.items.filter((item) => {
      const condition = { field: "title", operator, value, matchMarks: false };
      return evaluate(condition, item, s, noon) === true;
    });

  it.each(titles.map(([title, plain], i) => [title, plain, i + 1] as const))(
    "matches %s with itself and with %s",
    (title, plain, id) => {
      expect(passing("isAnyOf", [title])).toEqual([id]);
      expect(passing("isAnyOf", [plain])).toEqual([id]);
      expect(passing("startsWith", plain)).toEqual([id]);
      expect(passing("contains", plain)).toEqual([id]);
    },
  );

  it("tells apart two texts that differ in a vowel sign", () => {
    expect(passing("isAnyOf", ["कमल", "कमाल"])).toEqual([3, 4]);
    expect(passing("contains", "कम")).toEqual([3, 4]);
  });

  it("keeps a letter no accent comes off, and a number of any script", () => {
    const one = snapshotOf({ title: { kind: "string" } }, { 1: { title: "Straße ٣" } });
    const held = (value: string) =>
      evaluate(
        { field: "title", operator: "isAnyOf", value: [value], matchMarks: false },
        1,
        one,
        noon,
      );
    expect([held("STRASSE ٣"), held("strae ٣"), held("straße"), held("straße ٣")]).toEqual([
      false,
      false,
      false,
      true,
    ]);
  });
});

describe("set conditions on an empty list", () => {
  const s = snapshotOf({ tags: { kind: "set" } }, { 1: { tags: ["a"] }, 2: { tags: [] } });
  const on = (operator: string) =>
    [1, 2].map((item) => evaluate({ field: "tags", operator, value: [] }, item, s, noon));

  it("passes every set for all of none, and no set for any of none", () => {
    expect(on("hasAllOf")).toEqual([true, true]);
    expect(on("hasAnyOf")).toEqual([false, false]);
  });
});

describe("days and times", () => {
  const start = utc("2026-10-14T00:00:00");
  const s = snapshotOf(
    { seen: { kind: "datetime" }, due: { kind: "date" } },
    {
      1: { seen: start - 1 },
      2: { seen: start },
      3: { seen: start + DAY_MS - 1 },
      4: { seen: start + DAY_MS },
      5: { seen: "2026-10-14", due: "2026-10-14" },
    },
  );
  const seen = (operator: string, value: unknown, clock: Clock = noon) =>
    [1, 2, 3, 4].filter(
      (item) => evaluate({ field: "seen", operator, value }, item, s, clock) === true,
    );
  const west: Clock = { ...noon, offsetMinutes: -180 };

  it("passes a time before a day's first millisecond and after its last", () => {
    expect(seen("before", "2026-10-14")).toEqual([1]);
    expect(seen("after", "2026-10-14")).toEqual([4]);
  });

  it("passes a range from the first day's start through the last day's end", () => {
    expect(seen("between", ["2026-10-14", "2026-10-14"])).toEqual([2, 3]);
    expect(seen("between", ["2026-10-13", "2026-10-15"])).toEqual([1, 2, 3, 4]);
  });

  it("reads a day as local at the clock's offset", () => {
    expect(seen("before", "2026-10-14", west)).toEqual([1, 2]);
    expect(seen("after", "2026-10-13", west)).toEqual([3, 4]);
  });

  it("counts the last days back from the clock's local day, that day included", () => {
    const at = (iso: string, offsetMinutes = 0): Clock => ({ now: utc(iso), offsetMinutes });
    expect(seen("withinLastDays", 0, at("2026-10-14T12:00:00"))).toEqual([2, 3]);
    expect(seen("withinLastDays", 0, at("2026-10-15T01:00:00", -180))).toEqual([3, 4]);
    expect(seen("withinLastDays", 1, at("2026-10-15T12:00:00"))).toEqual([2, 3, 4]);
    expect(seen("withinLastDays", 7, at("2026-10-22T12:00:00"))).toEqual([4]);
  });

  it("compares a day value as that day's start, and never as a time", () => {
    const on = (field: string, operator: string, value: unknown) =>
      evaluate({ field, operator, value }, 5, s, noon);
    expect(on("due", "before", "2026-10-15")).toBe(true);
    expect(on("due", "after", "2026-10-14")).toBe(false);
    expect(on("seen", "after", "2026-10-13")).toBe(true);
    expect(on("seen", "between", ["2026-10-14", "2026-10-14"])).toBe(true);
    expect(on("seen", "greaterThan", 0)).toBeUndefined();
  });

  it("rolls a day's month and day numbers over instead of checking them", () => {
    const rolled = utc("2027-02-14T00:00:00");
    const days = snapshotOf(
      { seen: { kind: "datetime" } },
      { 1: { seen: rolled - 1 }, 2: { seen: rolled } },
    );
    const before = (item: number) =>
      evaluate({ field: "seen", operator: "before", value: "2026-13-45" }, item, days, noon);
    expect([before(1), before(2)]).toEqual([true, false]);
  });

  it.each(["2026-1-5", "tomorrow", "2026-10-14T00:00"])("is unknown for the day %o", (day) => {
    expect(seen("before", day)).toEqual([]);
    expect(evaluate({ field: "seen", operator: "after", value: day }, 4, s, noon)).toBeUndefined();
  });
});

describe("a condition that does not fit", () => {
  const s = snapshotOf(
    { pages: { kind: "number" }, title: { kind: "string" }, due: { kind: "date" } },
    { 1: { pages: 5, title: "amber", due: "2026-10-14" }, 2: {} },
  );
  const misfits: [string, object][] = [
    ["a field the snapshot lacks", { field: "nothing", operator: "equals", value: 5 }],
    ["an operator the type does not offer", { field: "pages", operator: "contains", value: "5" }],
    ["a value of another kind", { field: "pages", operator: "lessThan", value: "9" }],
    ["a pair with one end", { field: "pages", operator: "between", value: [1] }],
    ["a number that is not finite", { field: "pages", operator: "equals", value: Number.NaN }],
    ["a list with a member of another kind", { field: "title", operator: "isAnyOf", value: [5] }],
    [
      "a list of numbers that holds a text",
      { field: "pages", operator: "isAnyOf", value: [5, "a"] },
    ],
    [
      "a list of numbers that holds one not finite",
      { field: "pages", operator: "isAnyOf", value: [5, Number.NaN] },
    ],
    ["a pattern that does not compile", { field: "title", operator: "matches", value: "(" }],
    ["a day with one end", { field: "due", operator: "between", value: ["2026-10-14"] }],
  ];

  it.each(misfits)("is unknown for %s, negated or not", (_, condition) => {
    const plain = condition as Condition;
    expect(evaluate(plain, 1, s, noon)).toBeUndefined();
    expect(evaluate({ ...plain, negate: true }, 1, s, noon)).toBeUndefined();
  });

  it("gives its answer for a value not known, before the stand-in and the negation", () => {
    const short = {
      field: "pages",
      operator: "lessThan",
      value: 9,
      unknownAs: 0,
      ifUnknown: false,
    };
    expect(evaluate(short, 2, s, noon)).toBe(false);
    expect(evaluate({ ...short, negate: true }, 2, s, noon)).toBe(true);
  });

  it("gives its answer for a value not known even where its form does not fit", () => {
    const lacking = { field: "nothing", operator: "equals", value: 5, ifUnknown: true };
    const unoffered = { field: "pages", operator: "contains", value: "5", ifUnknown: true };
    expect(evaluate(lacking, 2, s, noon)).toBe(true);
    expect(evaluate(unoffered, 2, s, noon)).toBe(true);
    expect(evaluate(unoffered, 1, s, noon)).toBeUndefined();
  });

  it("tests no stand-in where its form does not fit", () => {
    const lacking = { field: "nothing", operator: "equals", value: 5, unknownAs: 5 };
    const unoffered = { field: "pages", operator: "contains", value: "5", unknownAs: "5" };
    expect(evaluate(lacking, 2, s, noon)).toBeUndefined();
    expect(evaluate(unoffered, 2, s, noon)).toBeUndefined();
  });
});

describe("field conditions", () => {
  const s = world(
    {
      1: {
        "item.playtime": 30,
        "item.genres": ["RPG"],
        "item.lastPlayed": Date.parse("2026-10-14T08:00:00Z"),
      },
      2: { "item.playtime": { state: "stale", value: 300 }, "item.genres": [] },
      3: { "item.playtime": { state: "unknown" }, "item.genres": [] },
    },
    { "item.genres": { kind: "set" }, "item.lastPlayed": { kind: "datetime" } },
  );
  const at = (c: Condition, item: ItemId) => evaluate(c, item, s, noon);

  it("compares known and stale values, and leaves the rest unknown, negated or not", () => {
    const short: Condition = { field: "item.playtime", operator: "lessThan", value: 60 };
    expect([at(short, 1), at(short, 2), at(short, 3)]).toEqual([true, false, undefined]);
    expect(at({ ...short, negate: true }, 3)).toBeUndefined();
    expect(at({ field: "item.playtime", operator: "isUnknown" }, 3)).toBe(true);
  });

  it("joins unknowns with three-valued logic", () => {
    const unknown: Condition = { field: "item.playtime", operator: "greaterThan", value: 1 };
    const no: Condition = { field: "item.genres", operator: "has", value: "Puzzle" };
    expect(at({ match: "all", conditions: [unknown, no] }, 3)).toBe(false);
    expect(at({ match: "any", conditions: [unknown, no] }, 3)).toBeUndefined();
    expect(at({ match: "any", conditions: [], negate: true }, 3)).toBe(true);
  });

  it("makes a wrong operator or value unknown", () => {
    expect(at({ field: "item.playtime", operator: "contains", value: "3" }, 1)).toBeUndefined();
    expect(at({ field: "item.playtime", operator: "lessThan", value: "60" }, 1)).toBeUndefined();
  });

  it("offers lists on numbers and text, patterns, every member of a set and times in ms", () => {
    const t = world(
      {
        1: { "item.name": "Moon Racer", "item.tags": ["Co-op", "RPG"], "item.seen": 1000 },
        2: { "item.name": "star", "item.tags": ["rpg"], "item.seen": 3000 },
      },
      {
        "item.tags": { kind: "set" },
        "item.seen": { kind: "datetime" },
        "item.id": { kind: "number" },
      },
    );
    const on = (c: Condition) => [1, 2].filter((item) => evaluate(c, item, t, noon) === true);
    expect(on({ field: "item.name", operator: "isAnyOf", value: ["STAR"] })).toEqual([2]);
    expect(on({ field: "item.name", operator: "matches", value: "racer$" })).toEqual([1]);
    expect(
      on({ field: "item.name", operator: "matches", value: "Racer$", matchCase: true }),
    ).toEqual([1]);
    expect(on({ field: "item.tags", operator: "hasAllOf", value: ["co-op", "rpg"] })).toEqual([1]);
    expect(on({ field: "item.tags", operator: "has", value: "RPG", matchCase: true })).toEqual([1]);
    expect(on({ field: "item.seen", operator: "greaterThan", value: 2000 })).toEqual([2]);
    expect(evaluate({ field: "item.name", operator: "matches", value: "(" }, 1, t, noon)).toBe(
      undefined,
    );
  });

  it("tests a stand-in or gives an answer for a value not known, before its negation", () => {
    const stand: Condition = {
      field: "item.playtime",
      operator: "lessThan",
      value: 60,
      unknownAs: 0,
    };
    expect(at(stand, 3)).toBe(true);
    expect(at({ ...stand, negate: true }, 3)).toBe(false);
    const answer: Condition = {
      field: "item.playtime",
      operator: "lessThan",
      value: 60,
      ifUnknown: false,
    };
    expect(at(answer, 3)).toBe(false);
    expect(at({ ...answer, negate: true }, 3)).toBe(true);
  });

  it("counts days in local time", () => {
    const yesterday: Condition = { field: "item.lastPlayed", operator: "withinLastDays", value: 1 };
    expect(at(yesterday, 1)).toBe(true);
    const west = { ...noon, offsetMinutes: -600 };
    expect(
      evaluate({ field: "item.lastPlayed", operator: "before", value: "2026-10-14" }, 1, s, west),
    ).toBe(true);
    expect(
      evaluate({ field: "item.lastPlayed", operator: "before", value: "2026-10-14" }, 1, s, noon),
    ).toBe(false);
    expect(
      evaluate({ field: "item.lastPlayed", operator: "after", value: "2026-10-13" }, 1, s, west),
    ).toBe(false);
  });
});

describe("field operators at their edges", () => {
  const t = world(
    {
      1: {
        "item.n": 5,
        "item.day": "2026-10-14",
        "item.seen": Date.parse("2026-10-14T08:00:00Z"),
        "item.name": "Moon Racer",
        "item.tags": ["Co-op", "RPG"],
        "item.ids": ["24", "37"],
        "item.level": "high",
        "item.flag": true,
      },
      2: { "item.day": "not a day", "item.seen": "later", "item.tags": [], "item.name": 7 },
      3: { "item.n": { state: "unknown" }, "item.flag": { state: "unknown" } },
    },
    {
      "item.n": { kind: "number" },
      "item.day": { kind: "date" },
      "item.seen": { kind: "datetime" },
      "item.tags": { kind: "set" },
      "item.ids": { kind: "set" },
      "item.level": { kind: "enum", values: ["low", "high"] },
      "item.flag": { kind: "boolean" },
    },
  );
  const check = (field: string, operator: string, value?: unknown, item = 1) =>
    evaluate({ field, operator, value } as Condition, item, t, noon);

  it("compares numbers by range, equality and membership, and refuses malformed values", () => {
    expect(check("item.n", "between", [1, 10])).toBe(true);
    expect(check("item.n", "between", [6, 10])).toBe(false);
    expect(check("item.n", "between", [1])).toBeUndefined();
    expect(check("item.n", "between", "1-10")).toBeUndefined();
    expect(check("item.n", "equals", 5)).toBe(true);
    expect(check("item.n", "greaterThan", 5)).toBe(false);
    expect(check("item.n", "greaterThanOrEqual", 5)).toBe(true);
    expect(check("item.n", "lessThanOrEqual", 4)).toBe(false);
    expect(check("item.n", "isAnyOf", [1, 5])).toBe(true);
    expect(check("item.n", "isAnyOf", 5)).toBeUndefined();
  });

  it("compares days before, after, between and within the last days", () => {
    expect(check("item.day", "before", "2026-10-15")).toBe(true);
    expect(check("item.day", "after", "2026-10-13")).toBe(true);
    expect(check("item.day", "after", "2026-10-14")).toBe(false);
    expect(check("item.day", "between", ["2026-10-10", "2026-10-20"])).toBe(true);
    expect(check("item.day", "between", ["2026-10-15", "2026-10-20"])).toBe(false);
    expect(check("item.day", "withinLastDays", 3)).toBe(true);
    expect(check("item.day", "withinLastDays", 0)).toBe(false);
  });

  it("is unknown for days it cannot read", () => {
    expect(check("item.day", "between", "2026-10-10")).toBeUndefined();
    expect(check("item.day", "between", [1, 2])).toBeUndefined();
    expect(check("item.day", "before", "last week")).toBeUndefined();
    expect(check("item.day", "withinLastDays", -1)).toBeUndefined();
    expect(check("item.day", "withinLastDays", 1.5)).toBeUndefined();
    expect(check("item.day", "withinLastDays", "3")).toBeUndefined();
    expect(check("item.day", "equals", "2026-10-14")).toBeUndefined();
    expect(check("item.day", "before", "2026-10-15", 2)).toBeUndefined();
  });

  it("compares a time against day bounds, and refuses a time given as text", () => {
    expect(check("item.seen", "after", "2026-10-13")).toBe(true);
    expect(check("item.seen", "after", "2026-10-14")).toBe(false);
    expect(check("item.seen", "greaterThan", 0)).toBe(true);
    expect(check("item.seen", "greaterThan", 0, 2)).toBeUndefined();
  });

  it("matches text by prefix and part, and refuses what is not text", () => {
    expect(check("item.name", "startsWith", "moon")).toBe(true);
    expect(check("item.name", "startsWith", "racer")).toBe(false);
    expect(check("item.name", "contains", "RACER")).toBe(true);
    expect(check("item.name", "contains", 3)).toBeUndefined();
    expect(check("item.name", "isAnyOf", "Moon Racer")).toBeUndefined();
    expect(check("item.name", "contains", "moon", 2)).toBeUndefined();
  });

  it("tests sets for being empty, a member, any of and all of, and refuses malformed values", () => {
    expect(check("item.tags", "isEmpty")).toBe(false);
    expect(check("item.tags", "isEmpty", undefined, 2)).toBe(true);
    expect(check("item.tags", "has", "rpg")).toBe(true);
    expect(check("item.tags", "has", true)).toBeUndefined();
    expect(check("item.tags", "hasAnyOf", ["x", "rpg"])).toBe(true);
    expect(check("item.tags", "hasAnyOf", ["x"])).toBe(false);
    expect(check("item.tags", "hasAllOf", ["x", "rpg"])).toBe(false);
    expect(check("item.tags", "hasAnyOf", "rpg")).toBeUndefined();
    expect(check("item.n", "isEmpty")).toBeUndefined();
  });

  it("reads a number among the members asked for as its text", () => {
    expect(check("item.ids", "has", 24)).toBe(true);
    expect(check("item.ids", "has", 2)).toBe(false);
    expect(check("item.ids", "hasAnyOf", [2, 37])).toBe(true);
    expect(check("item.ids", "hasAllOf", [24, 37])).toBe(true);
    expect(check("item.ids", "hasAllOf", [24, "37"])).toBe(true);
    expect(check("item.ids", "hasAllOf", ["24", 39])).toBe(false);
    expect(check("item.ids", "has", Number.NaN)).toBeUndefined();
    expect(check("item.ids", "hasAnyOf", [24, true])).toBeUndefined();
  });

  it("tests an enum against its listed values and a flag against a flag", () => {
    expect(check("item.level", "isAnyOf", ["high"])).toBe(true);
    expect(check("item.level", "isAnyOf", ["low"])).toBe(false);
    expect(check("item.level", "isAnyOf", "high")).toBeUndefined();
    expect(check("item.flag", "equals", true)).toBe(true);
    expect(check("item.flag", "equals", false)).toBe(false);
    expect(check("item.flag", "equals", "yes")).toBeUndefined();
  });

  it("says known or unknown for any field, and unknown for a field the snapshot lacks", () => {
    expect(check("item.n", "isKnown")).toBe(true);
    expect(check("item.n", "isKnown", undefined, 3)).toBe(false);
    expect(check("item.nothing", "equals", 1)).toBeUndefined();
    expect(check("item.nothing", "isUnknown")).toBe(true);
  });

  it("gives no stand-in an operator the field does not offer", () => {
    const stand = { field: "item.flag", operator: "contains", value: "x", unknownAs: "x" };
    expect(evaluate(stand as Condition, 3, t, noon)).toBeUndefined();
    expect(check("item.n", "equals", 1, 3)).toBeUndefined();
  });
});
