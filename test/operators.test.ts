import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  type ClockMember,
  type Condition,
  createEngine,
  type Definitions,
  dependencies,
  type Engine,
  evaluate,
  OPERATOR_DESCRIPTORS,
  OPERATORS,
  type OperatorContext,
  type OperatorDescriptor,
  type Request,
  resolve,
  validateRequest,
} from "../src";
import { exampleAnswer } from "../src/check-operators";
import { fits, SHAPES } from "../src/operands";
import { noon, snapshotOf } from "./snapshot";

const KINDS = Object.keys(OPERATORS);

const sameDecade: OperatorDescriptor = {
  name: "sameDecade",
  types: ["number"],
  operand: "number",
  summary: "Passes a year of the same decade as the operand.",
  examples: [
    { have: 1999, want: 1994, gives: true },
    { have: 2001, want: 1994, gives: false },
  ],
  test: (have: number, want: number) => Math.floor(have / 10) === Math.floor(want / 10),
};

function engineWith(...operators: OperatorDescriptor[]): Engine {
  const { engine, diagnostics } = createEngine({ operators });
  if (!engine) throw new Error(`no engine: ${JSON.stringify(diagnostics)}`);
  return engine;
}

const years = snapshotOf(
  { year: { kind: "number" }, title: { kind: "string" } },
  {
    1: { year: 1994, title: "Dune" },
    2: { year: 2003, title: "Emma" },
    3: { year: { state: "loading" }, title: "Beloved" },
  },
);
const decade = (value: unknown, extra: object = {}): Condition => ({
  field: "year",
  operator: "sameDecade",
  value,
  ...extra,
});

describe("the built-in descriptors", () => {
  it("each hold the members of a descriptor, with each name once for each type", () => {
    const pairs = new Set<string>();
    for (const d of OPERATOR_DESCRIPTORS) {
      expect(typeof d.name).toBe("string");
      expect(d.types.length).toBeGreaterThan(0);
      expect(SHAPES).toContain(d.operand);
      expect(typeof d.summary).toBe("string");
      expect(typeof d.test).toBe("function");
      for (const kind of d.types) {
        expect(pairs.has(`${d.name}/${kind}`)).toBe(false);
        pairs.add(`${d.name}/${kind}`);
      }
    }
  });

  it("are the only list the operators of each type are read from", () => {
    for (const kind of KINDS) {
      const named = OPERATOR_DESCRIPTORS.filter(
        (d) => d.types.includes(kind as never) && d.reads !== "state",
      ).map((d) => d.name);
      expect(OPERATORS[kind as keyof typeof OPERATORS]).toEqual(named);
    }
  });

  it("offer each type the operators validation lists for it", () => {
    for (const kind of KINDS) {
      const found = validateRequest(
        {
          source: { kind: "filter", condition: { field: "f", operator: "nothing" } },
          limit: 1,
          viewId: "v",
          seed: 1,
          clock: noon,
        },
        { fields: { f: kind === "enum" ? { kind, values: [] } : ({ kind } as never) } },
      );
      const listed = found.find((d) => d.code === "operator.notOffered")?.expected;
      expect(listed).toEqual([
        ...OPERATORS[kind as keyof typeof OPERATORS],
        "isKnown",
        "isUnknown",
      ]);
    }
  });

  it("match the operators' table of the README, row by row", () => {
    const readme = readFileSync(join(import.meta.dirname, "..", "README.md"), "utf8");
    const rows = readme
      .split("\n")
      .filter((line) => line.startsWith("| `"))
      .map((line) => line.slice(2, -2).split(" | "));
    const written = (d: OperatorDescriptor) => [
      `\`${d.name}\``,
      d.types.length === KINDS.length ? "every type" : d.types.map((t) => `\`${t}\``).join(", "),
      `\`${d.operand}\``,
      (d.clock ?? []).map((m) => `\`${m}\``).join(", "),
      d.summary,
    ];
    expect(rows).toEqual(OPERATOR_DESCRIPTORS.map(written));
  });

  it("give every example the answer it states, with one true and one false each", () => {
    const answers = OPERATOR_DESCRIPTORS.flatMap((d) =>
      d.examples.map((example) => [d.name, exampleAnswer(d, example) ?? "unknown"]),
    );
    const stated = OPERATOR_DESCRIPTORS.flatMap((d) => d.examples.map((e) => [d.name, e.gives]));
    expect(answers).toEqual(stated);
    for (const d of OPERATOR_DESCRIPTORS) {
      expect(d.examples.map((e) => e.gives)).toEqual(expect.arrayContaining([true, false]));
    }
  });
});

describe("the shape of an operand", () => {
  const CASES: [string, unknown[], unknown[]][] = [
    ["none", [undefined, 3, "a"], []],
    ["flag", [true, false], [1, "true"]],
    ["number", [0, -2.5], [Number.NaN, Number.POSITIVE_INFINITY, "1"]],
    [
      "numberPair",
      [
        [1, 2],
        [1, 2, 3],
      ],
      [[1], [1, Number.NaN], 3],
    ],
    ["numberList", [[], [1, 2]], [[1, "2"], 1]],
    ["text", ["", "a"], [1, ["a"]]],
    ["textList", [[], ["a"]], [["a", 1], "a"]],
    ["pattern", ["^a"], [1]],
    ["day", ["2026-01-05"], ["2026-1-5", 20260105]],
    ["dayPair", [["2026-01-05", "2026-01-06"]], [["2026-01-05"], ["2026-01-05", "2026-1-6"]]],
    ["dayCount", [0, 7], [-1, 2.5, "7"]],
    ["member", ["a", 3], [Number.NaN, true]],
    ["memberList", [["a", 3]], [["a", Number.NaN], "a"]],
  ];

  it("fits as its row says", () => {
    expect(CASES.map(([shape]) => shape)).toEqual(SHAPES);
    const answers = CASES.map(([shape, fitting, unfit]) => [
      fitting.map((v) => fits(shape as never, v)),
      unfit.map((v) => fits(shape as never, v)),
    ]);
    const stated = CASES.map(([, fitting, unfit]) => [
      fitting.map(() => true),
      unfit.map(() => false),
    ]);
    expect(answers).toEqual(stated);
  });

  it("leaves a condition unknown, and its test uncalled, when the operand or the value does not fit", () => {
    let calls = 0;
    const counting = engineWith({
      ...sameDecade,
      examples: [],
      test: () => {
        calls += 1;
        return true;
      },
    });
    const wrongValue = snapshotOf({ year: { kind: "number" } }, { 1: { year: "1994" } });
    for (const negate of [false, true]) {
      expect(counting.evaluate(decade("1994", { negate }), 1, years, noon)).toBeUndefined();
      expect(counting.evaluate(decade(1994, { negate }), 1, wrongValue, noon)).toBeUndefined();
    }
    expect(calls).toBe(0);
  });

  it("does not fit a pattern that does not compile, for any operator that takes one", () => {
    let calls = 0;
    const like = engineWith({
      name: "like",
      types: ["string"],
      operand: "pattern",
      summary: "Passes a text the pattern matches.",
      examples: [],
      test: () => {
        calls += 1;
        return true;
      },
    });
    const c: Condition = { field: "title", operator: "like", value: "(" };
    expect(like.evaluate(c, 1, years, noon)).toBeUndefined();
    expect(calls).toBe(0);
  });
});

describe("a registered operator", () => {
  const engine = engineWith(sameDecade);

  it("answers like a built-in one over a value not known", () => {
    expect(engine.evaluate(decade(1994), 1, years, noon)).toBe(true);
    expect(engine.evaluate(decade(1994), 2, years, noon)).toBe(false);
    expect(engine.evaluate(decade(1994, { ifUnknown: true }), 3, years, noon)).toBe(true);
    expect(engine.evaluate(decade(1994, { unknownAs: 1990 }), 3, years, noon)).toBe(true);
    expect(engine.evaluate(decade(1994), 3, years, noon)).toBeUndefined();
    const known: Condition = { field: "year", operator: "isKnown" };
    expect(engine.evaluate(known, 3, years, noon)).toBe(false);
  });

  it("receives only the clock members it states", () => {
    const seen: unknown[] = [];
    const recording = (name: string, clock?: ("now" | "offsetMinutes")[]): OperatorDescriptor => ({
      ...sameDecade,
      name,
      examples: [],
      ...(clock ? { clock } : {}),
      test: (_: number, __: number, context: OperatorContext) => {
        seen.push(context.clock);
        return true;
      },
    });
    const clocked = engineWith(
      recording("none"),
      recording("offset", ["offsetMinutes"]),
      recording("both", ["now", "offsetMinutes"]),
    );
    const at = { now: 5, offsetMinutes: -180 };
    for (const operator of ["none", "offset", "both"]) {
      clocked.evaluate({ field: "year", operator, value: 1 }, 1, years, at);
    }
    expect(seen).toEqual([undefined, { offsetMinutes: -180 }, { now: 5, offsetMinutes: -180 }]);
  });

  it("receives the type, the two flags and the folding they ask for", () => {
    const seen: [boolean, boolean, string][] = [];
    const folding = engineWith({
      name: "folded",
      types: ["string"],
      operand: "text",
      summary: "Passes any text.",
      examples: [],
      test: (have: string, _: string, context: OperatorContext) => {
        expect(context.type).toEqual({ kind: "string" });
        seen.push([context.matchCase, context.matchMarks, context.fold(have)]);
        return true;
      },
    });
    const accented = snapshotOf({ title: { kind: "string" } }, { 1: { title: "Émile, Ça" } });
    for (const matchCase of [false, true]) {
      for (const matchMarks of [false, true]) {
        const c = { field: "title", operator: "folded", value: "", matchCase, matchMarks };
        folding.evaluate(c, 1, accented, noon);
      }
    }
    expect(seen).toEqual([
      [false, false, "emile ca"],
      [false, true, "émile, ça"],
      [true, false, "emile ca"],
      [true, true, "Émile, Ça"],
    ]);
  });

  it("is unknown when its test throws or gives no flag, and the engine does not throw", () => {
    const odd = engineWith(
      {
        ...sameDecade,
        name: "throws",
        examples: [],
        test: () => {
          throw new Error("no");
        },
      },
      { ...sameDecade, name: "number", examples: [], test: (() => 1) as never },
      { ...sameDecade, name: "text", examples: [], test: (() => "yes") as never },
    );
    for (const operator of ["throws", "number", "text"]) {
      const condition = { field: "year", operator, value: 1994 };
      expect(odd.evaluate(condition, 1, years, noon)).toBeUndefined();
      const request: Request = {
        source: { kind: "filter", condition },
        limit: 5,
        viewId: "v",
        seed: 1,
        clock: noon,
      };
      expect(odd.resolve(request, years).ids).toEqual([]);
    }
  });

  it("takes one value from a definition as a list of one when its operand is a list", () => {
    const anyDecade = engineWith({
      name: "inDecades",
      types: ["number"],
      operand: "numberList",
      summary: "Passes a year of one of the decades.",
      examples: [{ have: 1994, want: [1990], gives: true }],
      test: (have: number, want: readonly number[]) =>
        want.some((d) => Math.floor(have / 10) === Math.floor(d / 10)),
    });
    // The types of definitions name the built-in operators only; a registered one is cast.
    const definitions = {
      filters: {
        decade: { condition: { field: "year", operator: "inDecades", value: { option: "d" } } },
      },
    } as unknown as Definitions;
    const read = anyDecade.expandCondition(
      { filter: "decade", options: { d: 1990 } },
      definitions,
      noon,
    );
    expect(read).toEqual({ field: "year", operator: "inDecades", value: [1990] });
    expect(anyDecade.evaluate(read, 1, years, noon)).toBe(true);
  });

  it("is treated as built in by negation, validation and dependencies", () => {
    const clocked = engineWith({ ...sameDecade, name: "recent", clock: ["now"], examples: [] });
    expect(engine.evaluate(decade(1994, { negate: true }), 1, years, noon)).toBe(false);
    const request = (condition: unknown) =>
      ({
        source: { kind: "filter", condition },
        limit: 5,
        viewId: "v",
        seed: 1,
        clock: noon,
      }) as Request;
    expect(engine.validateRequest(request(decade("1994")), years)).toEqual([
      expect.objectContaining({ code: "value.unfit", expected: "number", found: "text" }),
    ]);
    expect(engine.validateRequest(request(decade(1994)), years)).toEqual([]);
    const condition = { field: "year", operator: "recent", value: 1 };
    expect(clocked.dependencies(request(condition), years).clock).toEqual(["now"]);
    expect(dependencies(request(condition), years).clock).toEqual([]);
  });
});

describe("an engine", () => {
  it("knows the built-in descriptors first, then the registered ones", () => {
    const engine = engineWith(sameDecade);
    expect(engine.descriptors).toEqual([...OPERATOR_DESCRIPTORS, sameDecade]);
    expect(engine.operators.number).toEqual([...OPERATORS.number, "sameDecade"]);
    expect(engine.operators.percentage).toEqual(OPERATORS.percentage);
    expect(Object.isFrozen(engine)).toBe(true);
    expect(Object.isFrozen(engine.operators.number)).toBe(true);
  });

  it("with nothing registered answers as the package's entry does", () => {
    const { engine } = createEngine();
    expect(engine?.operators).toEqual(OPERATORS);
    const request: Request = {
      source: {
        kind: "filter",
        condition: { field: "title", operator: "contains", value: "e", matchMarks: false },
      },
      sort: { keys: "title" },
      limit: 5,
      viewId: "v",
      seed: 1,
      clock: noon,
    };
    expect(engine?.resolve(request, years)).toEqual(resolve(request, years));
  });

  it("keeps its operators to itself", () => {
    const first = engineWith(sameDecade);
    const second = engineWith();
    expect(first.evaluate(decade(1994), 1, years, noon)).toBe(true);
    expect(second.evaluate(decade(1994), 1, years, noon)).toBeUndefined();
    expect(evaluate(decade(1994), 1, years, noon)).toBeUndefined();
    const third = engineWith(sameDecade, { ...sameDecade, name: "sameCentury", examples: [] });
    expect(third.operators.number).toContain("sameCentury");
    expect(first.operators.number).not.toContain("sameCentury");
  });

  it("runs a registered test with the built-in operators, whatever it calls", () => {
    let inside: boolean | undefined;
    const calling = engineWith({
      ...sameDecade,
      name: "asksTheEntry",
      examples: [],
      test: () => {
        inside = evaluate(decade(1994), 1, years, noon) === undefined;
        return true;
      },
    });
    expect(
      calling.evaluate({ field: "year", operator: "asksTheEntry", value: 1 }, 1, years, noon),
    ).toBe(true);
    expect(inside).toBe(true);
  });

  it("does not change when the descriptors it was given do", () => {
    const given = { ...sameDecade, types: ["number"] as OperatorDescriptor["types"][number][] };
    const engine = engineWith(given);
    given.types.push("string");
    expect(engine.operators.string).not.toContain("sameDecade");
    expect(engine.descriptors.at(-1)?.types).toEqual(["number"]);
  });

  it("keeps a frozen copy of the clock members a descriptor reads", () => {
    const clock: ClockMember[] = ["now"];
    const engine = engineWith({ ...sameDecade, name: "recent", clock, examples: [] });
    clock.push("offsetMinutes");
    const kept = engine.descriptors.at(-1)?.clock;
    expect(kept).toEqual(["now"]);
    expect(Object.isFrozen(kept)).toBe(true);
  });
});

describe("refusing descriptors", () => {
  const refused = (...operators: unknown[]) => {
    const outcome = createEngine({ operators: operators as OperatorDescriptor[] });
    expect(outcome.engine).toBeUndefined();
    return outcome.diagnostics.map((d) => [d.code, d.path]);
  };

  it("gives shape for each member not as the types state", () => {
    const { name: _, ...nameless } = sameDecade;
    expect(refused(nameless)).toEqual([["shape", ["operators", 0, "name"]]]);
    expect(refused({ ...sameDecade, name: "" })).toEqual([["shape", ["operators", 0, "name"]]]);
    expect(refused({ ...sameDecade, types: [] })).toEqual([["shape", ["operators", 0, "types"]]]);
    expect(refused({ ...sameDecade, types: ["year"] })).toEqual([
      ["shape", ["operators", 0, "types", 0]],
    ]);
    expect(refused({ ...sameDecade, operand: "year" })).toEqual([
      ["shape", ["operators", 0, "operand"]],
    ]);
    expect(refused({ ...sameDecade, test: "x => x" })).toEqual([
      ["shape", ["operators", 0, "test"]],
    ]);
    expect(refused({ ...sameDecade, reads: "state" })).toEqual([
      ["shape", ["operators", 0, "reads"]],
    ]);
    expect(refused({ ...sameDecade, clock: ["today"] })).toEqual([
      ["shape", ["operators", 0, "clock", 0]],
    ]);
    expect(refused({ ...sameDecade, summary: 3 })).toEqual([
      ["shape", ["operators", 0, "summary"]],
    ]);
    expect(refused(3)).toEqual([["shape", ["operators", 0]]]);
  });

  it("gives shape for an example not as the types state", () => {
    const examples = [3, { have: 1, gives: "maybe" }, { have: 1, gives: true, matchCase: 1 }];
    expect(refused({ ...sameDecade, examples })).toEqual([
      ["shape", ["operators", 0, "examples", 0]],
      ["shape", ["operators", 0, "examples", 1, "gives"]],
      ["shape", ["operators", 0, "examples", 2, "matchCase"]],
    ]);
    expect(refused({ ...sameDecade, examples: "none" })).toEqual([
      ["shape", ["operators", 0, "examples"]],
    ]);
    const outcome = createEngine({ operators: 3 as never });
    expect(outcome.diagnostics.map((d) => d.path)).toEqual([["operators"]]);
  });

  it("refuses built-in names, repeated names on a type, and examples that do not hold", () => {
    expect(refused({ ...sameDecade, name: "contains", types: ["set"] })).toEqual([
      ["operator.conflict", ["operators", 0, "name"]],
    ]);
    expect(refused({ ...sameDecade, name: "isKnown" })).toEqual([
      ["operator.conflict", ["operators", 0, "name"]],
    ]);
    const near = { ...sameDecade, name: "near", examples: [] };
    expect(refused(near, near)).toEqual([["operator.duplicate", ["operators", 1, "name"]]]);
    expect(
      createEngine({ operators: [near, { ...near, types: ["string"] }] }).engine,
    ).toBeDefined();
    const wrong = { ...sameDecade, examples: [{ have: 1999, want: 1994, gives: false }] };
    expect(refused(wrong)).toEqual([["operator.example", ["operators", 0, "examples", 0]]]);
    expect(createEngine({ operators: [wrong] }).diagnostics[0]).toMatchObject({
      expected: "false",
      found: "true",
    });
  });
});

describe("the package's source", () => {
  it("never runs text as code nor loads a module by a computed name", () => {
    const dir = join(import.meta.dirname, "..", "src");
    for (const file of readdirSync(dir)) {
      const text = readFileSync(join(dir, file), "utf8");
      expect([file, /\beval\s*\(|new Function|\bFunction\s*\(|import\s*\(/.test(text)]).toEqual([
        file,
        false,
      ]);
    }
  });
});

describe("patterns", () => {
  it("answer the same after many other patterns were built", () => {
    const c = (value: string): Condition => ({ field: "title", operator: "matches", value });
    expect(evaluate(c("^du"), 1, years, noon)).toBe(true);
    for (let i = 0; i < 300; i++) evaluate(c(`^x${i}`), 1, years, noon);
    expect(evaluate(c("^du"), 1, years, noon)).toBe(true);
    expect(evaluate(c("^du"), 2, years, noon)).toBe(false);
  });
});

describe("what the engine cannot check", () => {
  it("lets a test that reads outside its arguments answer differently each time", () => {
    let count = 0;
    const counting = engineWith({
      ...sameDecade,
      name: "alternate",
      examples: [],
      test: () => {
        count += 1;
        return count % 2 === 1;
      },
    });
    const c = { field: "year", operator: "alternate", value: 1 };
    expect([counting.evaluate(c, 1, years, noon), counting.evaluate(c, 1, years, noon)]).toEqual([
      true,
      false,
    ]);
  });

  it("reads a field whose type it does not know as offering nothing, without throwing", () => {
    const odd = snapshotOf({ year: { kind: "era" } as never }, { 1: { year: 3 } });
    expect(
      evaluate({ field: "year", operator: "lessThan", value: 5 }, 1, odd, noon),
    ).toBeUndefined();
    expect(evaluate({ field: "year", operator: "isKnown" }, 1, odd, noon)).toBe(true);
  });
});
