// Workloads for timing the engine: a world of any size built from a fixed seed, and the questions
// asked of it. Nothing here judges an answer or holds a time: `run.ts` times the scenarios, and a
// test keeps them running.
import type {
  Cell,
  Clock,
  CompositeChild,
  Condition,
  Definitions,
  FieldType,
  FieldValue,
  ItemId,
  Request,
  Result,
  Snapshot,
  Sort,
  Source,
} from "../src";

export type Engine = Pick<
  typeof import("../src"),
  "resolve" | "passing" | "sortIds" | "nextChange"
>;

export interface Scenario {
  readonly name: string;
  /** Asks the engine and gives a number that follows from its answer, to tell two runs apart. */
  readonly run: (engine: Engine, world: Snapshot) => number;
}

export const SIZES: readonly number[] = [100, 1_500, 10_000, 100_000];

type Draw = () => number;

// A small linear generator, so a world is the same on every machine.
function numbers(seed: number): Draw {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    return state / 4_294_967_296;
  };
}

const SYLLABLES = ["ba", "co", "di", "fu", "ga", "he", "jo", "ka", "li", "mo", "ne", "pu", "ra"];
const TAGS = ["red", "green", "blue", "round", "square", "light", "heavy", "plain"];
const TIERS = ["low", "mid", "high"];
const YEAR_START = Date.UTC(2026, 0, 1);
const DAY = 86_400_000;

const pick = <T>(draw: Draw, from: readonly T[]): T => from[Math.floor(draw() * from.length)] as T;
const word = (draw: Draw): string => `${pick(draw, SYLLABLES)}${pick(draw, SYLLABLES)}`;

const FIELDS: Readonly<Record<string, FieldType>> = {
  name: { kind: "string" },
  size: { kind: "number" },
  score: { kind: "percentage" },
  length: { kind: "duration" },
  done: { kind: "boolean" },
  tags: { kind: "set" },
  tier: { kind: "enum", values: TIERS },
  added: { kind: "datetime" },
  hidden: { kind: "boolean" },
};

const VALUES: Readonly<Record<string, (draw: Draw) => FieldValue>> = {
  name: (draw) => `${word(draw)} ${word(draw)}`,
  size: (draw) => Math.floor(draw() * 1000),
  score: (draw) => Math.floor(draw() * 101),
  length: (draw) => Math.floor(draw() * 86_400),
  done: (draw) => draw() < 0.5,
  tags: (draw) => TAGS.filter(() => draw() < 0.25),
  tier: (draw) => pick(draw, TIERS),
  added: (draw) => YEAR_START + Math.floor(draw() * 30 * DAY),
  hidden: (draw) => draw() < 0.05,
};

// Three cells in ten of these fields have not arrived.
const SPARSE = new Set(["score", "length", "tags"]);

function cellOf(field: string, draw: Draw): Cell {
  const value = (VALUES[field] as (draw: Draw) => FieldValue)(draw);
  return SPARSE.has(field) && draw() < 0.3 ? { state: "loading" } : { state: "known", value };
}

/** A world of `size` items, the same for the same seed. */
export function worldOf(size: number, seed = 1): Snapshot {
  const draw = numbers(seed);
  const items = Array.from({ length: size }, (_, i) => i + 1);
  const cells = new Map(
    Object.keys(FIELDS).map((field) => [
      field,
      new Map(items.map((id) => [id, cellOf(field, draw)])),
    ]),
  );
  return { items, fields: FIELDS, cells, roles: { name: "name", hidden: "hidden" } };
}

const CLOCK: Clock = { now: YEAR_START + 14.5 * DAY, offsetMinutes: 0 };

const field = (name: string, operator: string, value?: unknown, more: object = {}): Condition => ({
  field: name,
  operator,
  value,
  ...more,
});
const all = (...conditions: Condition[]): Condition => ({ match: "all", conditions });
const any = (...conditions: Condition[]): Condition => ({ match: "any", conditions });
const filtered = (condition?: Condition, sort?: Sort): Source => ({
  kind: "filter",
  condition,
  sort,
});
const typed = (filter: string, options: Record<string, unknown> = {}): Condition => ({
  filter,
  options,
});

const DEFINITIONS: Definitions = {
  filters: {
    sized: {
      condition: {
        field: "size",
        operator: "between",
        value: [
          { option: "min", default: 0 },
          { option: "max", default: 1000 },
        ],
      },
    },
    tagged: {
      joined: true,
      condition: {
        match: "any",
        conditions: { option: "tags", each: { field: "tags", operator: "has" } },
      },
    },
    recent: {
      condition: {
        field: "added",
        operator: "greaterThan",
        value: { secondsAgo: { option: "seconds", default: 7 * 86_400 } },
      },
    },
  },
  sorts: {
    best: {
      parts: [
        { condition: { field: "done", operator: "equals", value: true } },
        { field: "score", descending: true, unknownAs: 0 },
      ],
    },
  },
};

// About one item in a hundred passes the first, and nine in ten the second.
const few = field("size", "lessThan", 10);
const most = field("size", "greaterThanOrEqual", 100);
const done = field("done", "equals", true);
const strong = field("score", "greaterThanOrEqual", 50);
const red = field("tags", "has", "red");

// Every member reads a field whose cells are partly missing.
const sparse = all(
  strong,
  any(red, field("length", "lessThan", 3600, { unknownAs: 0 })),
  field("tags", "isEmpty", undefined, { negate: true, ifUnknown: false }),
);

const weighted: Condition = {
  match: "weighted",
  conditions: [
    done,
    strong,
    red,
    field("tier", "isAnyOf", ["high"]),
    field("size", "lessThan", 500),
  ],
  weights: [2, 1, 1, 3, -1],
  threshold: 3,
};

const defined = all(
  typed("sized", { min: 100, max: 600 }),
  typed("tagged", { tags: ["red", "round"] }),
  typed("recent"),
);

const deep = any(all(done, any(strong, all(red, any(few, all(most, weighted))))), sparse);

const office = all(done, { clock: "hour", operator: "within", value: [9, 17] });

function request(source: Source, more: Partial<Request> = {}): Request {
  return {
    source,
    limit: 50,
    viewId: "perf",
    seed: 7,
    clock: CLOCK,
    definitions: DEFINITIONS,
    ...more,
  };
}

const sum = (ids: readonly ItemId[], start = 0): number =>
  ids.reduce((total, id) => total + id, start);
const answer = ({ ids, total }: Result): number => sum(ids, total ?? 0);

const sorting = (world: Snapshot) => ({
  snapshot: world,
  definitions: DEFINITIONS,
  seed: 7,
  viewId: "perf",
  clock: CLOCK,
});

const everyNth = (world: Snapshot, n: number): ItemId[] => world.items.filter((id) => id % n === 0);

function unionOf(world: Snapshot): Source {
  const children: CompositeChild[] = [
    { source: filtered(few) },
    { source: filtered(done), sort: { keys: "score", reverse: true }, limit: 40 },
    { source: { kind: "provided", id: "picks", family: "list", items: everyNth(world, 7) } },
    { source: filtered(weighted) },
  ];
  const childFilter = field("tier", "isAnyOf", ["mid", "high"]);
  return { kind: "composite", combine: "union", children, childFilter };
}

const intersection: Source = {
  kind: "composite",
  combine: "intersection",
  children: [{ source: filtered(most) }, { source: filtered(done) }],
  joinedFilter: typed("tagged", { tags: ["red", "blue"] }),
};

function manual(world: Snapshot): Request {
  return request(filtered(most), {
    limit: 200,
    sort: { keys: "manual" },
    manualBase: { keys: "score", reverse: true },
    manualOrder: everyNth(world, 11).reverse(),
    hidden: everyNth(world, 97),
  });
}

function changes(engine: Engine, world: Snapshot): number {
  const moments = world.items
    .slice(0, 100)
    .map((item) => engine.nextChange(office, item, world, CLOCK) ?? 0);
  return moments.filter((at) => at > 0).length;
}

export const scenarios: readonly Scenario[] = [
  {
    name: "filter, few pass",
    run: (engine, world) =>
      answer(engine.resolve(request(filtered(few), { sort: { keys: "size" } }), world)),
  },
  {
    name: "filter, most pass",
    run: (engine, world) =>
      answer(engine.resolve(request(filtered(most), { sort: { keys: "score" } }), world)),
  },
  {
    name: "filter over cells that have not arrived",
    run: (engine, world) => answer(engine.resolve(request(filtered(sparse)), world)),
  },
  {
    name: "weighted group",
    run: (engine, world) => answer(engine.resolve(request(filtered(weighted)), world)),
  },
  {
    name: "filter types read through definitions",
    run: (engine, world) => answer(engine.resolve(request(filtered(defined)), world)),
  },
  {
    name: "tree of groups, asked for the items that pass",
    run: (engine, world) => sum(engine.passing(deep, world.items, world, CLOCK)),
  },
  {
    name: "union of four children",
    run: (engine, world) =>
      answer(engine.resolve(request(unionOf(world), { sort: { keys: "name" } }), world)),
  },
  {
    name: "union of four children, bounded",
    run: (engine, world) =>
      answer(
        engine.resolve(request(unionOf(world), { sort: { keys: "name" }, bounded: true }), world),
      ),
  },
  {
    name: "intersection under a joined filter",
    run: (engine, world) => answer(engine.resolve(request(intersection), world)),
  },
  {
    name: "intersection under a joined filter, bounded",
    run: (engine, world) => answer(engine.resolve(request(intersection, { bounded: true }), world)),
  },
  {
    name: "sort by a chain of three keys",
    run: (engine, world) => {
      const chain = { keys: ["tier", "best", "name"], reverse: [false, true, false] };
      return engine.sortIds(world.items, chain, sorting(world))[0] ?? 0;
    },
  },
  {
    name: "sort by name",
    run: (engine, world) => engine.sortIds(world.items, { keys: "name" }, sorting(world))[0] ?? 0,
  },
  {
    name: "random order",
    run: (engine, world) => engine.sortIds(world.items, { keys: "random" }, sorting(world))[0] ?? 0,
  },
  {
    name: "name dedupe over the library",
    run: (engine, world) =>
      answer(engine.resolve(request(filtered(), { dedupeByName: true, limit: 1000 }), world)),
  },
  {
    name: "manual order with hidden items",
    run: (engine, world) => answer(engine.resolve(manual(world), world)),
  },
  {
    name: "manual order with hidden items, bounded",
    run: (engine, world) => answer(engine.resolve({ ...manual(world), bounded: true }, world)),
  },
  { name: "next change of a hundred items", run: changes },
];
