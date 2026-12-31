// A source that names a family gives what the same source gives with the family left out and its
// policy written out as the source's own, each choice that holds on a condition settled by hand.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import * as engine from "../src";
import type { Condition, Request, Snapshot, Sort, Source, SourcePolicy } from "../src";
import { request as anyRequest, snapshot as anySnapshot } from "./arbitraries";
import { readCases, readWorld } from "./conformance-runner";

type Id = number | string;
type Json = Record<string, unknown>;

const PLAIN: SourcePolicy = {
  membership: "given",
  hidden: "keep",
  order: "sorted",
  condition: "read",
  dedupe: "none",
  total: "none",
  slack: 0,
  failure: "noItems",
};
const PASSES: Condition = { match: "all", conditions: [] };

const primary = (sort: Sort | undefined) =>
  Array.isArray(sort?.keys) ? sort.keys[0] : (sort?.keys as string | undefined);

const isRecord = (v: unknown): v is Json => v !== null && typeof v === "object";

// A child filter asks for hidden items when one of its field conditions on the hidden field, read
// through the definitions and at most 32 groups deep, passes a hidden item on its own.
function anyLeaf(
  x: unknown,
  depth: number,
  test: (leaf: engine.FieldCondition) => boolean,
): boolean {
  if (!isRecord(x) || depth > 32) return false;
  const inner: unknown[] | undefined = Array.isArray(x.conditions) ? x.conditions : undefined;
  return inner ? inner.some((y) => anyLeaf(y, depth + 1, test)) : test(x as never);
}

function asksForHidden(request: Request<Id>, c: Condition | undefined, field: string | undefined) {
  if (!c || field === undefined) return false;
  const lone: Snapshot<Id> = {
    items: [0],
    fields: { [field]: { kind: "boolean" } },
    cells: new Map([[field, new Map([[0, { state: "known", value: true }]])]]),
  };
  const read = engine.expandCondition(c, request.definitions ?? {}, request.clock);
  return anyLeaf(read, 0, (leaf) => {
    return leaf.field === field && engine.evaluateField(leaf, 0, lone, request.clock) === true;
  });
}

interface Place {
  readonly request: Request<Id>;
  readonly snapshot: Snapshot<Id>;
  readonly sort: Sort | undefined;
  /** The limit the source reads, known only at the top. */
  readonly limit?: number;
}

function familyOf(source: engine.ProvidedSource<Id>, at: Place): SourcePolicy | undefined {
  const families = at.request.families;
  const name = source.family;
  if (!isRecord(families) || Array.isArray(families) || typeof name !== "string") return undefined;
  return Object.hasOwn(families, name) ? families[name] : undefined;
}

function slackOf(slack: SourcePolicy["slack"], at: Place): number | undefined {
  if (typeof slack !== "object") return slack;
  return Math.max(slack.atLeast ?? 0, Math.ceil((at.limit ?? 0) * slack.ofLimit));
}

type Holds = (source: engine.ProvidedSource<Id>, at: Place) => boolean;

const asks: Holds = (source, at) =>
  source.keepsHidden === true ||
  asksForHidden(at.request, source.childFilter, at.snapshot.roles?.hidden);

// Each choice that holds on a condition: its key, its value, the condition, and the values it
// takes where the condition holds and where it does not.
const CONDITIONAL: readonly (readonly [string, string, Holds, string, string])[] = [
  ["membership", "libraryIfFiltered", (source) => Boolean(source.childFilter), "library", "given"],
  ["hidden", "leaveOutUnlessAsked", asks, "keep", "leaveOut"],
  ["order", "givenIfManual", (_, at) => primary(at.sort) === "manual", "given", "sorted"],
];

function settled(
  source: engine.ProvidedSource<Id>,
  written: SourcePolicy,
  at: Place,
): SourcePolicy {
  const out: Json = { ...written, condition: "read", slack: slackOf(written.slack, at) };
  for (const [key, value, holds, then, otherwise] of CONDITIONAL) {
    if (out[key] !== value) continue;
    out[key] = holds(source, at) ? then : otherwise;
  }
  return out as SourcePolicy;
}

function writtenOut(source: engine.ProvidedSource<Id>, at: Place): Source<Id> {
  const family = familyOf(source, at);
  if (source.policy || !family) return source;
  const { family: _, keepsHidden: __, condition, ...rest } = source;
  const policy = settled(source, { ...PLAIN, ...family }, at);
  // A skipped condition is not read, but the types it names still count toward what is absent:
  // beside a group that passes, it names them and passes every item.
  const unread = condition && { match: "any", conditions: [condition, PASSES] };
  const own = { condition: family.condition === "skip" ? unread : condition };
  return { ...rest, ...own, policy } as Source<Id>;
}

function childSort(child: engine.CompositeChild<Id>, at: Place): Sort | undefined {
  if (!child.sort) return primary(at.sort) === "source_order" ? { keys: "source_order" } : at.sort;
  return primary(child.sort) === "manual" ? at.request.nameSort : child.sort;
}

function rewrite(source: Source<Id>, at: Place): Source<Id> {
  if (!isRecord(source)) return source;
  if (source.kind === "provided") return writtenOut(source, at);
  if (source.kind !== "composite" || !Array.isArray(source.children)) return source;
  const children = source.children.map((child) => {
    const sort = childSort(child, at);
    return { ...child, source: rewrite(child.source, { ...at, sort, limit: undefined }) };
  });
  return { ...source, children };
}

function topSort(request: Request<Id>): Sort | undefined {
  if (primary(request.sort) !== "manual") return request.sort;
  return request.manualBase ?? (request.source.kind === "composite" ? undefined : request.nameSort);
}

let rewritten = 0;

function familiesWrittenOut(request: Request<Id>, snapshot: Snapshot<Id>): Request<Id> {
  const at = { request, snapshot, sort: topSort(request), limit: request.limit };
  const source = rewrite(request.source, at);
  if (source !== request.source) rewritten++;
  return { ...request, source };
}

// The engine whose `resolve` also resolves each request with its families written out, and checks
// that the two results are equal.
const comparing = {
  ...engine,
  resolve: (request: Request<Id>, snapshot: Snapshot<Id>) => {
    const got = engine.resolve(request, snapshot);
    const out = familiesWrittenOut(request, snapshot);
    expect(engine.resolve(out, snapshot)).toEqual(got);
    return got;
  },
} as typeof engine;

// A request the engine cannot read through its definitions throws, with or without a family.
const THROWS = Symbol("throws");
function attempt<T>(run: () => T): T | typeof THROWS {
  try {
    return run();
  } catch {
    return THROWS;
  }
}

const FOLDER = join(import.meta.dirname, "conformance");
const parsed = (...path: string[]): unknown =>
  JSON.parse(readFileSync(join(FOLDER, ...path), "utf8"));

describe("a family written out as the source's own policy", () => {
  it.each(["books", "products", "tasks"])("gives the same result in every case of %s", (world) => {
    const snapshot = readWorld(engine, parsed(world, "world.json"), world);
    // Below the smallest child cap, the slack of a source inside a composite changes nothing.
    expect(snapshot.items.length).toBeLessThan(200);
    const before = rewritten;
    for (const topic of readdirSync(join(FOLDER, world)).filter((f) => f !== "world.json")) {
      for (const one of readCases(parsed(world, topic), topic, snapshot)) one.run(comparing);
    }
    expect(rewritten - before).toBeGreaterThan(5);
  });

  it("gives the same result for any request", () => {
    fc.assert(
      fc.property(anyRequest, anySnapshot, (request, snapshot) => {
        const given = request as unknown as Request<Id>;
        const before = attempt(() => engine.resolve(given, snapshot));
        const out = attempt(() => familiesWrittenOut(given, snapshot));
        fc.pre(before !== THROWS && out !== THROWS);
        expect(engine.resolve(out as Request<Id>, snapshot)).toEqual(before);
      }),
      { numRuns: 400 },
    );
  });
});
