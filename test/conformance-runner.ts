// Reads the conformance fixtures and asks an engine each case's question. The engine is what the
// package's entry exports, so the same files judge the source and a built package.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type {
  Clock,
  Collation,
  Condition,
  Definitions,
  Diagnostic,
  Ranking,
  Request,
  Result,
  Schema,
  Snapshot,
  Sort,
} from "../src";

export type Engine = Pick<
  typeof import("../src"),
  | "resolve"
  | "absentIn"
  | "dependencies"
  | "holdsUntil"
  | "evaluate"
  | "passing"
  | "sortIds"
  | "nextChange"
  | "expandCondition"
  | "validateRequest"
  | "snapshotFrom"
  | "explain"
  | "explainCondition"
  | "scoreOf"
>;

/** One case of a file, read and checked: `run` asks the engine and compares its answer. */
export interface Case {
  readonly name: string;
  readonly run: (engine: Engine) => void;
}

type Json = Record<string, unknown>;
/** A world names its items by numbers or by texts. */
type Id = number | string;

interface Setting {
  readonly snapshot: Snapshot<Id>;
  readonly clock: Clock;
  readonly definitions: Definitions;
  readonly families: Request<Id>["families"];
}

type Reader = (written: Json, setting: Setting, where: string) => Case["run"];

const FORMAT = 1;
const EPOCH: Clock = { now: 0, offsetMinutes: 0 };
const FIXTURES = join(import.meta.dirname, "conformance");

function refuse(where: string, why: string): never {
  throw new Error(`${where}: ${why}`);
}

const isRecord = (value: unknown): value is Json =>
  value !== null && typeof value === "object" && !Array.isArray(value);

const object = (value: unknown, where: string): Json =>
  isRecord(value) ? value : refuse(where, "is not an object");

const list = (value: unknown, where: string): unknown[] =>
  Array.isArray(value) ? value : refuse(where, "is not a list");

function record(value: unknown, where: string, members: readonly string[]): Json {
  const read = object(value, where);
  const extra = Object.keys(read).find((key) => !members.includes(key));
  return extra === undefined ? read : refuse(where, `has the unknown member "${extra}"`);
}

function file(value: unknown, path: string, members: readonly string[]): Json {
  const { format } = object(value, path);
  if (format !== FORMAT) refuse(path, `has the format ${JSON.stringify(format)}, not ${FORMAT}`);
  return record(value, path, ["format", ...members]);
}

// A cell written with a state takes only its state and value.
function checkCells(row: Json, where: string): Json {
  for (const [field, value] of Object.entries(object(row.values, `${where}: item ${row.id}`))) {
    if (isRecord(value)) record(value, `${where}: item ${row.id}: ${field}`, ["state", "value"]);
  }
  return { ...(row.values as Json), id: row.id };
}

function rowsOf(written: unknown, where: string): Json[] {
  return list(written ?? [], where).map((row) => {
    const read = record(row, `${where}: an item`, ["id", "values"]);
    return checkCells(read, where);
  });
}

/**
 * The snapshot a world file states, built with the engine's `snapshotFrom` from one record for
 * each row: its items in file order, its outside rows, and a cell for each value written.
 */
export function readWorld(engine: Engine, written: unknown, path: string): Snapshot<Id> {
  const world = file(written, path, ["fields", "roles", "items", "outside"]);
  const records = rowsOf(world.items, `${path}: items`);
  const outside = rowsOf(world.outside, `${path}: outside`);
  const schema = { fields: object(world.fields, `${path}: fields`), roles: world.roles };
  const built = engine.snapshotFrom<Id>(records, schema as Schema, { outside });
  const error = built.diagnostics.find((d) => d.severity === "error");
  if (error) refuse(path, `gives ${error.code} at ${JSON.stringify(error.path)}`);
  return built.snapshot as Snapshot<Id>;
}

const inOrder = (names: unknown): unknown[] => [...((names as string[] | undefined) ?? [])].sort();
const ascending = (a: Id, b: Id): number => (a < b ? -1 : a > b ? 1 : 0);
const byId = (from: unknown): unknown[] =>
  [...((from as Iterable<[Id, number]> | undefined) ?? [])].sort(([a], [b]) => ascending(a, b));

function compareResult(result: Result<Id>, expected: Json): void {
  expect(result.ids, "ids").toEqual(expected.ids);
  expect(result.state, "state").toBe(expected.state);
  expect(result.total, "total").toBe(expected.total);
  expect(inOrder(result.absent), "absent").toEqual(inOrder(expected.absent));
  expect(byId(result.from), "from").toEqual(byId(expected.from));
  expect(result.children, "children").toEqual(expected.children ?? []);
  if ("revision" in expected) expect(result.revision, "revision").toBe(expected.revision);
  compareCompleteness(result, expected);
}

// Left out, a result is complete with no cut, and a total is exact.
function compareCompleteness(result: Result<Id>, expected: Json): void {
  expect(result.complete, "complete").toBe(expected.complete ?? true);
  expect(result.cut, "cut").toEqual(expected.cut ?? []);
  const kind = expected.total === undefined ? undefined : "exact";
  expect(result.totalKind, "totalKind").toBe(expected.totalKind ?? kind);
}

const RESULT = [
  "ids",
  "state",
  "total",
  "totalKind",
  "absent",
  "from",
  "children",
  "revision",
  "complete",
  "cut",
];

const readResolve: Reader = (written, { snapshot, clock, definitions, families }, where) => {
  const expected = record(written.expect, `${where}: expect`, RESULT);
  if (!Array.isArray(expected.ids)) refuse(where, "expects no ids");
  if (typeof expected.state !== "string") refuse(where, "expects no state");
  const request = {
    clock,
    definitions,
    families,
    ...object(written.resolve, where),
  } as unknown as Request<Id>;
  return (engine) => {
    compareResult(engine.resolve(request, snapshot), expected);
    if (snapshot.loading) return;
    const alone = engine.absentIn(request, snapshot);
    expect(inOrder(alone), "the absent list asked alone").toEqual(inOrder(expected.absent));
  };
};

const TRUTHS = ["true", "false", "unknown"] as const;
type Lists = Record<(typeof TRUTHS)[number], Id[]>;

// Every item of the world in exactly one of the three lists.
function listsOf(expected: Json, items: readonly Id[], where: string): Lists {
  const lists = Object.fromEntries(TRUTHS.map((truth) => [truth, expected[truth] ?? []])) as Lists;
  const named = TRUTHS.flatMap((truth) => lists[truth]);
  const stray = named.find((id) => !items.includes(id));
  if (stray !== undefined) refuse(where, `names the item ${stray}, which the world does not hold`);
  const twice = named.find((id, i) => named.indexOf(id) !== i);
  if (twice !== undefined) refuse(where, `names the item ${twice} twice`);
  const left = items.find((id) => !named.includes(id));
  return left === undefined ? lists : refuse(where, `leaves the item ${left} out`);
}

const readEvaluate: Reader = (written, { snapshot, clock, definitions }, where) => {
  const expected = record(written.expect, `${where}: expect`, TRUTHS);
  const lists = listsOf(expected, snapshot.items, where);
  return (engine) => {
    const read = engine.expandCondition(written.evaluate as Condition, definitions, clock);
    const answers: Lists = { true: [], false: [], unknown: [] };
    for (const item of snapshot.items) {
      answers[`${engine.evaluate(read, item, snapshot, clock) ?? "unknown"}`].push(item);
    }
    expect(answers).toEqual(lists);
    const passed = engine.passing(read, snapshot.items, snapshot, clock);
    expect(passed, "the items that pass").toEqual(lists.true);
  };
};

const readSort: Reader = (written, { snapshot, clock, definitions }, where) => {
  const expected = list(written.expect, `${where}: expect`);
  const ids = (written.ids ?? snapshot.items) as Id[];
  const context = {
    snapshot,
    definitions,
    clock,
    orders: written.orders as Request<Id>["orders"],
    nameSort: written.nameSort as Sort | undefined,
    seed: (written.seed ?? 0) as number,
    viewId: (written.viewId ?? "") as string,
    collation: written.collation as Collation | undefined,
    rankings: written.rankings as Request<Id>["rankings"],
  };
  return (engine) => expect(engine.sortIds(ids, written.sort as Sort, context)).toEqual(expected);
};

function itemOf(written: Json, snapshot: Snapshot<Id>, where: string): Id {
  const item = written.item as Id;
  if (snapshot.items.includes(item)) return item;
  return refuse(where, `asks about the item ${item}, which the world does not hold`);
}

const readNextChange: Reader = (written, { snapshot, clock, definitions }, where) => {
  const item = itemOf(written, snapshot, where);
  const condition = written.nextChange as Condition;
  return (engine) =>
    expect(engine.nextChange(condition, item, snapshot, clock, definitions) ?? null).toBe(
      written.expect,
    );
};

const readHoldsUntil: Reader = (written, { snapshot, clock, definitions }, where) => {
  const item = itemOf(written, snapshot, where);
  const condition = written.holdsUntil as Condition;
  const expected = record(written.expect, `${where}: expect`, ["kind", "at"]);
  return (engine) =>
    expect(engine.holdsUntil(condition, item, snapshot, clock, definitions)).toEqual(expected);
};

const LISTS = ["fields", "orders", "filters", "sorts", "clock"];

const readDependencies: Reader = (written, { snapshot, clock, definitions, families }, where) => {
  const expected = record(written.expect, `${where}: expect`, LISTS);
  const request = { clock, definitions, families, ...object(written.dependencies, where) };
  return (engine) => {
    const found = engine.dependencies(request as unknown as Request<Id>, snapshot);
    for (const name of LISTS)
      expect(found[name as keyof typeof found], name).toEqual(expected[name] ?? []);
  };
};

const readExpand: Reader = (written, { clock, definitions }) => {
  const condition = written.expand as Condition;
  const joined = written.joined === true;
  return (engine) =>
    expect(engine.expandCondition(condition, definitions, clock, joined)).toEqual(written.expect);
};

// Diagnostics compared as a whole list in any order: each written the same way, then sorted.
const keyOf = (d: Diagnostic): string =>
  JSON.stringify([d.code, d.severity, d.path, d.expected ?? null, d.found ?? null]);
const anyOrder = (list: readonly Diagnostic[]): string[] => list.map(keyOf).sort();

const readValidate: Reader = (written, { snapshot, clock, definitions, families }, where) => {
  const expected = list(written.expect, `${where}: expect`) as Diagnostic[];
  const request = { clock, definitions, families, ...object(written.validate, where) };
  return (engine) => {
    const found = engine.validateRequest(request, snapshot);
    expect(anyOrder(found), "diagnostics").toEqual(anyOrder(expected));
  };
};

const readExplainCondition: Reader = (written, { snapshot, clock, definitions }, where) => {
  const item = itemOf(written, snapshot, where);
  const condition = written.explainCondition as Condition;
  return (engine) =>
    expect(engine.explainCondition(condition, item, snapshot, clock, definitions)).toEqual(
      written.expect,
    );
};

const readExplain: Reader = (written, { snapshot, clock, definitions, families }, where) => {
  const item = itemOf(written, snapshot, where);
  const request = { clock, definitions, families, ...object(written.explain, where) };
  return (engine) =>
    expect(engine.explain(request as unknown as Request<Id>, snapshot, item)).toEqual(
      written.expect,
    );
};

const readScore: Reader = (written, { snapshot, clock, definitions }, where) => {
  const item = itemOf(written, snapshot, where);
  const ranking = written.score as Ranking;
  return (engine) =>
    expect(engine.scoreOf(ranking, item, snapshot, clock, definitions)).toEqual(written.expect);
};

const KINDS: Record<string, { read: Reader; members: readonly string[] }> = {
  resolve: { read: readResolve, members: [] },
  evaluate: { read: readEvaluate, members: [] },
  sort: {
    read: readSort,
    members: ["ids", "orders", "nameSort", "seed", "viewId", "collation", "rankings"],
  },
  nextChange: { read: readNextChange, members: ["item"] },
  holdsUntil: { read: readHoldsUntil, members: ["item"] },
  dependencies: { read: readDependencies, members: [] },
  expand: { read: readExpand, members: ["joined"] },
  validate: { read: readValidate, members: [] },
  explainCondition: { read: readExplainCondition, members: ["item"] },
  explain: { read: readExplain, members: ["item"] },
  score: { read: readScore, members: ["item"] },
};

function kindOf(written: Json, where: string): string {
  const kinds = Object.keys(KINDS).filter((kind) => kind in written);
  const [kind] = kinds;
  return kind !== undefined && kinds.length === 1
    ? kind
    : refuse(where, `has ${kinds.length} kinds, not one`);
}

function settingOf(written: Json, shared: Json, snapshot: Snapshot<Id>): Setting {
  return {
    snapshot: written.loading === true ? { ...snapshot, loading: true } : snapshot,
    clock: (written.clock ?? shared.clock ?? EPOCH) as Clock,
    definitions: (written.definitions ?? shared.definitions ?? {}) as Definitions,
    families: (written.families ?? shared.families) as Setting["families"],
  };
}

const SHARED = ["name", "expect", "loading", "clock", "definitions", "families"];

function readCase(written: Json, shared: Json, snapshot: Snapshot<Id>, where: string): Case["run"] {
  const kind = kindOf(written, where);
  const { read, members } = KINDS[kind] as (typeof KINDS)[string];
  const one = record(written, where, [...SHARED, kind, ...members]);
  if (!("expect" in one)) refuse(where, "has no expect");
  return read(one, settingOf(one, shared, snapshot), where);
}

function nameOf(written: unknown, path: string): string {
  const { name } = object(written, `${path}: a case`);
  return typeof name === "string" && name !== "" ? name : refuse(path, "has a case without a name");
}

/** The cases a case file states, each read against the world; a file that cannot be read throws. */
export function readCases(written: unknown, path: string, snapshot: Snapshot<Id>): Case[] {
  const shared = file(written, path, ["clock", "definitions", "families", "cases"]);
  const cases = list(shared.cases, `${path}: cases`);
  const names = cases.map((one) => nameOf(one, path));
  return cases.map((one, i) => {
    const name = names[i] as string;
    if (names.indexOf(name) !== i) refuse(path, `uses the name "${name}" twice`);
    return { name, run: readCase(one as Json, shared, snapshot, `${path}: ${name}`) };
  });
}

const parsed = (path: string): unknown => JSON.parse(readFileSync(path, "utf8"));

function judgeWorld(engine: Engine, folder: string, world: string): void {
  const snapshot = readWorld(
    engine,
    parsed(join(folder, world, "world.json")),
    `${world}/world.json`,
  );
  const topics = readdirSync(join(folder, world)).filter((name) => name !== "world.json");
  for (const topic of topics.sort()) {
    const cases = readCases(parsed(join(folder, world, topic)), `${world}/${topic}`, snapshot);
    describe(topic.replace(/\.json$/, ""), () => {
      for (const one of cases) it(one.name, () => one.run(engine));
    });
  }
}

/** Registers one test for each case of each world under the folder, asked of the engine given. */
export function judge(engine: Engine, folder = FIXTURES): void {
  const worlds = readdirSync(folder, { withFileTypes: true }).filter((found) =>
    found.isDirectory(),
  );
  for (const world of worlds) describe(world.name, () => judgeWorld(engine, folder, world.name));
}
