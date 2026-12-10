// The runner judged in turn: by files that are wrong on purpose, and by engines that are.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import * as engine from "../src";
import { type Engine, readCases, readWorld } from "./conformance-runner";

const world = {
  format: 1,
  fields: { title: { kind: "string" }, pages: { kind: "number" } },
  roles: { name: "title" },
  items: [
    { id: 4, values: { title: "bay", pages: 90 } },
    { id: 2, values: { title: "cove", pages: { state: "loading" } } },
    { id: 9, values: { pages: { state: "stale", value: 300 } } },
  ],
};
const snapshot = readWorld(engine, world, "small/world.json");

const filed = (cases: readonly unknown[], shared: object = {}) => ({ format: 1, ...shared, cases });
const reading = (written: unknown) => () => readCases(written, "small/topic.json", snapshot);

function run(written: unknown, judged: Engine = engine): void {
  for (const one of readCases(written, "small/topic.json", snapshot)) one.run(judged);
}

const short = { field: "pages", operator: "lessThan", value: 100 };
const sorted = { name: "sorts", sort: { keys: "pages" }, expect: [4, 9, 2] };
const evaluated = {
  name: "evaluates",
  evaluate: short,
  expect: { true: [4], false: [9], unknown: [2] },
};
const lists = [
  { source: { kind: "provided", id: "first", family: "stock", items: [9, 4] } },
  { source: { kind: "provided", id: "second", family: "stock", items: [2] } },
];
const joined = {
  name: "resolves",
  resolve: {
    source: { kind: "composite", combine: "union", children: lists },
    limit: 5,
    viewId: "row",
    seed: 1,
  },
  expect: {
    ids: [9, 2, 4],
    state: "ready",
    from: [
      [9, 0],
      [4, 0],
      [2, 1],
    ],
    children: [
      { state: "ready", count: 2 },
      { state: "ready", count: 1 },
    ],
    revision: "d81ed46a",
  },
};
const lacking = {
  name: "lacks",
  resolve: {
    source: { kind: "filter", condition: { filter: "lost" } },
    limit: 5,
    sort: { keys: "rank" },
    viewId: "row",
    seed: 1,
  },
  expect: { ids: [], state: "absent", absent: ["condition lost", "sort rank"] },
};

const sound = {
  name: "validates",
  validate: { ...lacking.resolve, sort: { keys: "pages" } },
  expect: [],
};
const faults = [
  {
    code: "field.undeclared",
    severity: "error",
    path: ["source", "condition", "field"],
    found: "nope",
  },
  { code: "limit.nothing", severity: "warning", path: ["limit"], found: 0 },
];
const reads = {
  name: "reads",
  dependencies: { ...lacking.resolve, sort: { keys: ["rank", "pages"] } },
  expect: { fields: ["pages", "title"], orders: ["rank"], filters: ["lost"], sorts: [], clock: [] },
};
const holds = {
  name: "holds",
  holdsUntil: { clock: "hour", operator: "isAnyOf", value: [0] },
  item: 4,
  expect: { kind: "changes", at: 3_600_000 },
};
const faulty = {
  name: "finds",
  validate: {
    source: { kind: "filter", condition: { field: "nope", operator: "isKnown" } },
    limit: 0,
    viewId: "row",
    seed: 1,
  },
  expect: faults,
};

describe("a world file", () => {
  it("gives the items in file order, with the fields and roles as written", () => {
    expect(snapshot.items).toEqual([4, 2, 9]);
    expect(snapshot.fields).toEqual(world.fields);
    expect(snapshot.roles).toEqual({ name: "title" });
  });

  it("reads a plain value as a known cell and a written state as that cell", () => {
    expect(snapshot.cells.get("title")?.get(4)).toEqual({ state: "known", value: "bay" });
    expect(snapshot.cells.get("pages")?.get(2)).toEqual({ state: "loading" });
    expect(snapshot.cells.get("pages")?.get(9)).toEqual({ state: "stale", value: 300 });
  });

  it("builds no cell for a field an item leaves out", () => {
    expect(snapshot.cells.get("title")?.has(9)).toBe(false);
  });

  it("gives an outside row its cells and no place in the library", () => {
    const outside = [{ id: 30, values: { title: "far", pages: 12 } }];
    const built = readWorld(engine, { ...world, outside }, "small/world.json");
    expect(built.items).toEqual([4, 2, 9]);
    expect(built.cells.get("pages")?.get(30)).toEqual({ state: "known", value: 12 });
  });

  it("keeps a world whose cells only warn", () => {
    const items = [{ id: 5, values: { pages: "many" } }];
    expect(readWorld(engine, { ...world, items }, "small/world.json").items).toEqual([5]);
  });

  it("carries no roles when the file names none", () => {
    const { roles: _roles, ...bare } = world;
    expect(readWorld(engine, bare, "small/world.json")).not.toHaveProperty("roles");
  });

  it.each([
    ["another format", { ...world, format: 2 }, "has the format 2"],
    ["a member the format does not name", { ...world, notes: [] }, 'unknown member "notes"'],
    ["an item with an unknown member", { ...world, items: [{ id: 1, cells: {} }] }, '"cells"'],
    [
      "a cell with an unknown member",
      { ...world, items: [{ id: 1, values: { pages: { state: "known", was: 3 } } }] },
      'item 1: pages: has the unknown member "was"',
    ],
    [
      "an id written twice",
      { ...world, items: [world.items[0], world.items[0]] },
      'gives id.duplicate at [1,"id"]',
    ],
  ])("refuses %s, by its path", (_title, written, why) => {
    expect(() => readWorld(engine, written, "small/world.json")).toThrow(why);
    expect(() => readWorld(engine, written, "small/world.json")).toThrow(/^small\/world\.json: /);
  });
});

describe("a case file that cannot be read", () => {
  it.each([
    ["another format", { ...filed([sorted]), format: 2 }, "has the format 2"],
    ["a member the format does not name", { ...filed([sorted]), world: "small" }, '"world"'],
    ["no list of cases", { format: 1 }, "cases: is not a list"],
    ["a case without a name", filed([{ sort: { keys: "pages" }, expect: [] }]), "without a name"],
    ["a name used twice", filed([sorted, sorted]), 'uses the name "sorts" twice'],
  ])("is refused for %s, by its path", (_title, written, why) => {
    expect(reading(written)).toThrow(why);
    expect(reading(written)).toThrow(/^small\/topic\.json: /);
  });

  it.each([
    ["no kind", { name: "odd", expect: [] }, "has 0 kinds, not one"],
    ["two kinds", { ...sorted, name: "odd", evaluate: short }, "has 2 kinds, not one"],
    ["no expect", { name: "odd", sort: { keys: "pages" } }, "has no expect"],
    [
      "a member its kind does not take",
      { ...sorted, name: "odd", item: 4 },
      'has the unknown member "item"',
    ],
    [
      "an unknown member in what it expects",
      { ...joined, name: "odd", expect: { ...joined.expect, count: 3 } },
      'expect: has the unknown member "count"',
    ],
    [
      "a result without ids",
      { ...joined, name: "odd", expect: { state: "ready" } },
      "expects no ids",
    ],
    [
      "a list that names an item outside the world",
      { ...evaluated, name: "odd", expect: { true: [4, 7], false: [9], unknown: [2] } },
      "names the item 7, which the world does not hold",
    ],
    [
      "a list that leaves an item out",
      { ...evaluated, name: "odd", expect: { true: [4], false: [9] } },
      "leaves the item 2 out",
    ],
    [
      "an item named twice",
      { ...evaluated, name: "odd", expect: { true: [4, 2], false: [9], unknown: [2] } },
      "names the item 2 twice",
    ],
    [
      "a hold asked for an item outside the world",
      { ...holds, name: "odd", item: 7 },
      "asks about the item 7, which the world does not hold",
    ],
    [
      "an unknown member in the lists it expects",
      { ...reads, name: "odd", expect: { ...reads.expect, roles: [] } },
      'expect: has the unknown member "roles"',
    ],
    [
      "a next change asked for an item outside the world",
      { name: "odd", nextChange: short, item: 7, expect: null },
      "asks about the item 7, which the world does not hold",
    ],
  ])("is refused for a case with %s, by file and case", (_title, written, why) => {
    expect(reading(filed([sorted, written]))).toThrow(`small/topic.json: odd: ${why}`);
  });
});

describe("a case", () => {
  it("passes for a right answer of each kind", () => {
    const clock = { clock: "hour", operator: "isAnyOf", value: [1] };
    const definitions = { filters: { short: { condition: short } } };
    const changes = { name: "changes", nextChange: clock, item: 4, expect: 3_600_000 };
    const expands = { name: "expands", expand: { filter: "short" }, expect: short };
    const seen = { state: "known", seen: 90 };
    const tree = {
      kind: "field",
      truth: true,
      field: "pages",
      operator: "lessThan",
      expected: 100,
    };
    const told = { name: "tells", explainCondition: short, item: 4, expect: { ...tree, ...seen } };
    const given = { step: "given", at: [], kept: true };
    const traced = {
      name: "traces",
      explain: {
        source: { kind: "provided", id: "p", items: [4] },
        limit: 1,
        viewId: "v",
        seed: 1,
      },
      item: 4,
      expect: {
        item: 4,
        included: true,
        position: 0,
        state: "ready",
        absent: [],
        steps: [given, { step: "limit", at: [], kept: true, place: 0, limit: 1 }],
      },
    };
    const preferred = [{ condition: short }];
    const ranked = {
      ...sorted,
      sort: { keys: "fit" },
      rankings: { fit: { preferred } },
      expect: [4, 2, 9],
    };
    const one = { truth: true, weight: 1 };
    const scored = {
      name: "scores",
      score: { preferred },
      item: 4,
      expect: { floor: 1000, ceiling: 1000, preferences: [one] },
    };
    const cases = [joined, lacking, evaluated, sorted, changes, expands, faulty, reads, holds];
    const rest = [told, traced, { ...ranked, name: "ranks" }, scored];
    expect(() => run(filed([...cases, ...rest], { definitions }))).not.toThrow();
  });

  it("reads the snapshot with the loading flag only where it says so", () => {
    const seen: unknown[] = [];
    const listening: Engine = {
      ...engine,
      resolve: (request, given) => {
        seen.push(given.loading);
        return engine.resolve(request, given);
      },
    };
    const loading = {
      ...joined,
      name: "loads",
      loading: true,
      expect: { ids: [], state: "loading" },
    };
    run(filed([loading, joined]), listening);
    expect(seen).toEqual([true, undefined]);
  });

  it("uses its own clock and definitions, else the file's, else the epoch and none", () => {
    const seen: unknown[] = [];
    const listening: Engine = {
      ...engine,
      expandCondition: (condition, definitions, clock) => {
        seen.push([definitions, clock]);
        return condition;
      },
    };
    const shared = { clock: { now: 5, offsetMinutes: 60 }, definitions: { sorts: {} } };
    const own = { clock: { now: 9, offsetMinutes: 0 }, definitions: { filters: {} } };
    run(filed([evaluated, { ...evaluated, name: "with its own", ...own }], shared), listening);
    run(filed([evaluated]), listening);
    expect(seen).toEqual([
      [shared.definitions, shared.clock],
      [own.definitions, own.clock],
      [{}, { now: 0, offsetMinutes: 0 }],
    ]);
  });

  it.each([
    ["ids", { ids: [9, 4, 2] }],
    ["state", { state: "empty" }],
    ["total", { total: 3 }],
    ["from", { from: [[9, 0]] }],
    ["children", { children: [{ state: "ready", count: 3 }] }],
    ["revision", { revision: "00000000" }],
  ])("fails for a result that differs in its %s, naming it", (member, wrong) => {
    const written = { ...joined, expect: { ...joined.expect, ...wrong } };
    expect(() => run(filed([written]))).toThrow(new RegExp(`^${member}: `));
  });

  it("fails for a result that differs in an absent name, naming the list", () => {
    const written = { ...lacking, expect: { ...lacking.expect, absent: ["condition lost"] } };
    expect(() => run(filed([written]))).toThrow(/^absent: /);
  });

  it("passes whatever order the absent names and the provenance pairs are written in", () => {
    const absent = [...lacking.expect.absent].reverse();
    const from = [...joined.expect.from].reverse();
    const cases = [
      { ...lacking, expect: { ...lacking.expect, absent } },
      { ...joined, expect: { ...joined.expect, from } },
    ];
    expect(() => run(filed(cases))).not.toThrow();
  });

  it.each(["fields", "orders", "filters", "clock"])(
    "fails dependencies that differ in their %s, naming the list",
    (list) => {
      const one = { ...reads.expect, [list]: [], clock: list === "clock" ? ["now"] : [] };
      expect(() => run(filed([{ ...reads, expect: one }]))).toThrow(new RegExp(`^${list}: `));
    },
  );

  it("passes the definitions to a next change and a hold", () => {
    const definitions = { filters: { night: { condition: holds.holdsUntil } } };
    const changes = {
      name: "changes",
      nextChange: { filter: "night" },
      item: 4,
      expect: 3_600_000,
    };
    const read = { ...holds, holdsUntil: { filter: "night" } };
    expect(() => run(filed([changes, read], { definitions }))).not.toThrow();
  });

  it("passes a validation in whatever order its diagnostics are written", () => {
    const definitions = { filters: { lost: { condition: short } } };
    expect(() => run(filed([{ ...sound, definitions }, faulty]))).not.toThrow();
  });

  it.each([
    ["missing", faults.slice(1)],
    ["one too many", [...faults, { code: "group.empty", severity: "warning", path: [] }]],
  ])("fails a validation with a diagnostic %s, naming the list", (_title, expected) => {
    expect(() => run(filed([{ ...faulty, expect: expected }]))).toThrow(/^diagnostics: /);
  });

  it("fails an engine whose absent list disagrees with its result", () => {
    const odd: Engine = { ...engine, absentIn: () => ["source nowhere"] };
    expect(() => run(filed([joined]), odd)).toThrow(/^the absent list asked alone: /);
  });

  it("fails an engine whose passing items disagree with its evaluation", () => {
    const odd: Engine = { ...engine, passing: () => [] };
    expect(() => run(filed([evaluated]), odd)).toThrow(/^the items that pass: /);
  });
});

describe("the runner", () => {
  it("imports the package's entry and nothing else of the source", () => {
    const source = readFileSync(join(import.meta.dirname, "conformance-runner.ts"), "utf8");
    const imported = [...source.matchAll(/(?:from |import\()"([^"]+)"/g)].map(([, from]) => from);
    expect([...new Set(imported)].sort()).toEqual(["../src", "node:fs", "node:path", "vitest"]);
  });
});
