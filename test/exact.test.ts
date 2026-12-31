import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import * as engine from "../src";
import {
  type CompositeChild,
  type Condition,
  type Request,
  type Result,
  resolve,
  type Snapshot,
  type Source,
} from "../src";
import { request as anyRequest, snapshot as anySnapshot } from "./arbitraries";
import { readCases, readWorld } from "./conformance-runner";
import { noon, snapshotOf } from "./snapshot";

type Id = number | string;

const ids = Array.from({ length: 2000 }, (_, i) => i + 1);
const many = snapshotOf(
  { n: { kind: "number" }, stock: { kind: "boolean" } },
  Object.fromEntries(ids.map((id) => [id, { n: id, stock: id % 3 === 0 }])),
);
const list = (items: number[], rest: object = {}): Source => ({
  kind: "provided",
  id: `list ${items[0]}`,
  family: "stock",
  items,
  ...rest,
});
const composite = (
  combine: "union" | "intersection",
  children: CompositeChild[],
  rest: object = {},
): Source => ({ kind: "composite", combine, children, ...rest });
const ask = (source: Source, rest: Partial<Request> = {}): Request => ({
  source,
  limit: 20,
  viewId: "row",
  seed: 7,
  clock: noon,
  ...rest,
});
const inSourceOrder = { sort: { keys: "source_order" } };
const evens = ids.filter((id) => id % 2 === 0);
const odds = ids.filter((id) => id % 2 === 1);

const addTo = (out: Set<number>, id: number | undefined) => id !== undefined && out.add(id);

// One new item from each list in turn, repeats left out.
function interleaved(lists: number[][]): number[] {
  const out = new Set<number>();
  const longest = Math.max(...lists.map((l) => l.length));
  for (let i = 0; i < longest; i++) for (const l of lists) addTo(out, l[i]);
  return [...out];
}

describe("an exact resolution", () => {
  it("joins every item of each child, as worked out by hand", () => {
    const late = ids.slice(1500).reverse();
    const union = composite("union", [{ source: list(late) }, { source: list(odds) }]);
    const got = resolve(ask(union, { limit: 3000 }), many);
    expect(got.ids).toEqual(interleaved([late, odds]));
    expect(got).toMatchObject({ complete: true, cut: [] });
    const both = composite("intersection", [{ source: list(odds) }, { source: list(late) }]);
    const shared = odds.filter((id) => late.includes(id));
    expect(resolve(ask(both, { limit: 3000 }), many).ids).toEqual(shared);
  });

  it("keeps a child's own limit as written, above 100 too", () => {
    const one = composite("union", [{ source: list(ids), limit: 250 }]);
    const got = resolve(ask(one, { limit: 500 }), many);
    expect(got.ids).toEqual(ids.slice(0, 250));
    expect(got.children).toEqual([{ state: "ready", count: 250 }]);
  });

  it("lays the manual order over the whole source", () => {
    const got = resolve(ask(list(ids), { sort: { keys: "manual" }, manualOrder: [2000] }), many);
    expect(got.ids.slice(0, 2)).toEqual([2000, 1]);
  });

  it("filters a child before its own limit, and places an item wherever its child holds it", () => {
    const filter: Condition = { field: "stock", operator: "equals", value: true };
    const limited = composite("union", [{ source: list([1, 2, 3, 4, 5, 6, 7]), limit: 2 }], {
      childFilter: filter,
    });
    expect(resolve(ask(limited, inSourceOrder), many).ids).toEqual([3, 6]);
    const placed: CompositeChild = {
      source: list([10, 11, 12, 13]),
      sort: { keys: "manual" },
      limit: 1,
      placed: [13],
    };
    expect(resolve(ask(composite("union", [placed]), inSourceOrder), many).ids).toEqual([13]);
  });
});

describe("a bounded resolution", () => {
  const cuts = (source: Source, rest: Partial<Request> = {}) => {
    const got = resolve(ask(source, { ...rest, bounded: true }), many);
    return { complete: got.complete, cut: got.cut };
  };

  it("names each stage that left items out, in a fixed order", () => {
    const wide = composite("union", [{ source: list(ids), limit: 250 }, { source: list(odds) }]);
    const manual = { sort: { keys: "manual" }, manualOrder: [299] };
    expect(cuts(wide, manual)).toEqual({
      complete: false,
      cut: ["manualOrder", "children", "ownLimit"],
    });
    expect(cuts(list(ids), { ...manual, manualOrder: [1999] })).toEqual({
      complete: false,
      cut: ["manualOrder"],
    });
  });

  it("is complete when no stage applies", () => {
    expect(cuts(list(ids.slice(0, 30)))).toEqual({ complete: true, cut: [] });
    expect(cuts(list(ids))).toEqual({ complete: true, cut: [] });
    expect(cuts(composite("union", [{ source: list(ids.slice(0, 150)) }]))).toEqual({
      complete: true,
      cut: [],
    });
  });

  it("does not count a child read short for its own limit when the limit alone explains it", () => {
    const child: CompositeChild = { source: list(ids.slice(0, 10)), limit: 2 };
    expect(cuts(composite("union", [child]))).toEqual({ complete: true, cut: [] });
    const filter: Condition = { field: "n", operator: "isKnown" };
    expect(cuts(composite("union", [child], { childFilter: filter })).cut).toEqual(["children"]);
    const placing = (placed: number[]) =>
      cuts(composite("union", [{ ...child, sort: { keys: "manual" }, placed }])).cut;
    expect(placing([3])).toEqual([]);
    expect(placing([9])).toEqual(["children"]);
  });

  it("gives what an exact one gives whenever it is complete", () => {
    const sources = [
      list(ids),
      composite("union", [{ source: list(evens) }, { source: list(odds) }]),
      composite("intersection", [{ source: list(evens) }, { source: list(ids.slice(0, 900)) }]),
      composite("union", [{ source: list(ids), limit: 50 }]),
    ];
    const pairs = sources.flatMap((source) =>
      [10, 100, 500].map((limit) => ask(source, { limit })),
    );
    const complete = pairs.filter(
      (request) => resolve({ ...request, bounded: true }, many).complete,
    );
    expect(complete.length).toBeGreaterThan(3);
    for (const request of complete) {
      const bounded = resolve({ ...request, bounded: true }, many);
      const exact = resolve(request, many);
      expect([bounded.ids, bounded.total, bounded.revision]).toEqual([
        exact.ids,
        exact.total,
        exact.revision,
      ]);
    }
  });
});

describe("a bounded result that is complete", () => {
  const same = (request: Request<Id>, snapshot: Snapshot<Id>): boolean => {
    const bounded = engine.resolve({ ...request, bounded: true }, snapshot);
    if (!bounded.complete) return true;
    const exact = engine.resolve({ ...request, bounded: false }, snapshot);
    expect([bounded.ids, bounded.total, bounded.state]).toEqual([
      exact.ids,
      exact.total,
      exact.state,
    ]);
    return true;
  };

  const folder = join(import.meta.dirname, "conformance");
  const parsed = (...path: string[]): unknown =>
    JSON.parse(readFileSync(join(folder, ...path), "utf8"));
  const casesOf = (world: string) => {
    const snapshot = readWorld(engine, parsed(world, "world.json"), world);
    const topics = readdirSync(join(folder, world)).filter((f) => f !== "world.json");
    return topics.flatMap((topic) => readCases(parsed(world, topic), topic, snapshot));
  };

  it("holds what the exact one holds, in every conformance case", () => {
    let compared = 0;
    const comparing = {
      ...engine,
      resolve: (request: Request<Id>, snapshot: Snapshot<Id>) => {
        compared++;
        same(request, snapshot);
        return engine.resolve(request, snapshot);
      },
    } as typeof engine;
    for (const one of ["books", "products", "tasks"].flatMap(casesOf)) one.run(comparing);
    expect(compared).toBeGreaterThan(100);
  });

  it("holds what the exact one holds, for any request", () => {
    fc.assert(
      fc.property(anyRequest, anySnapshot, (request, snapshot) => {
        try {
          engine.resolve(request as unknown as Request<Id>, snapshot);
        } catch {
          return true;
        }
        return same(request as unknown as Request<Id>, snapshot);
      }),
      { numRuns: 300 },
    );
  });
});

describe("the total's kind", () => {
  const given = (total: number) =>
    list([1, 2, 3], { family: undefined, policy: { total: "given" }, total });

  it("is exact for a counted total and estimated for a provider's", () => {
    expect(resolve(ask({ kind: "filter" }, { limit: 5 }), many)).toMatchObject({
      total: 2000,
      totalKind: "exact",
    });
    expect(resolve(ask(given(4312)), many)).toMatchObject({ total: 4312, totalKind: "estimated" });
  });

  it("is estimated for a composite when a child's is", () => {
    const whole = composite("union", [{ source: { kind: "filter" } }, { source: given(3) }]);
    expect(resolve(ask(whole), many)).toMatchObject({ total: 2000, totalKind: "estimated" });
  });

  it("is missing without a total", () => {
    const got: Result = resolve(ask(list([1, 2])), many);
    expect([got.total, got.totalKind]).toEqual([undefined, undefined]);
    expect("totalKind" in got).toBe(false);
  });
});

describe("pinned items", () => {
  const small = snapshotOf({ n: { kind: "number" } }, { 1: {}, 2: {}, 3: {}, 4: {}, 5: {} });
  const manual = (rest: Partial<Request> = {}) =>
    resolve(
      ask(list([1, 2, 3]), {
        sort: { keys: "manual" },
        manualOrder: [3, 4, 9, 5],
        hidden: [5],
        ...rest,
      }),
      small,
    ).ids;

  it("follow every item the source gave when the library holds them and the request shows them", () => {
    expect(manual()).toEqual([3, 1, 2, 4]);
  });

  it("are the listed ids when stated, and none for an empty list", () => {
    expect(manual({ pinned: [4] })).toEqual([3, 1, 2, 4]);
    expect(manual({ pinned: [9, 4, 4] })).toEqual([3, 1, 2, 4]);
    expect(manual({ pinned: [] })).toEqual([3, 1, 2]);
  });

  it("are read only under a manual view", () => {
    const sorted = resolve(ask(list([2, 1]), { sort: { keys: "n" }, pinned: [4] }), small).ids;
    expect(sorted).toEqual([2, 1]);
  });
});

describe("the state", () => {
  const offline = list([7], { state: "offline", policy: { failure: "items" } });
  const failed = list([8], { state: "error", policy: { failure: "items" } });

  it.each<[string, Source, Partial<Request>, Snapshot, string]>([
    ["loading before anything", list([1]), {}, { ...many, loading: true }, "loading"],
    [
      "absent before ready",
      composite("union", [{ source: list([1]) }, { source: { kind: "provided", id: "gone" } }]),
      {},
      many,
      "absent",
    ],
    [
      "ready before a failed child",
      composite("union", [{ source: list([1]) }, { source: failed }]),
      {},
      many,
      "ready",
    ],
    [
      "error before offline",
      composite("union", [{ source: offline }, { source: failed }]),
      { hidden: [7, 8] },
      many,
      "error",
    ],
    [
      "offline before empty",
      composite("union", [{ source: offline }, { source: list([]) }]),
      { hidden: [7] },
      many,
      "offline",
    ],
    ["empty at last", list([]), {}, many, "empty"],
  ])("puts %s", (_, source, rest, snapshot, state) => {
    expect(resolve(ask(source, rest), snapshot).state).toBe(state);
  });

  it("is a failed source's own when it carries no items, never absent", () => {
    const got = resolve(ask({ kind: "provided", id: "feed", state: "error" }), many);
    expect(got).toMatchObject({ ids: [], state: "error", absent: [] });
    const gone = resolve(ask({ kind: "provided", id: "feed" }), many);
    expect(gone).toMatchObject({ state: "absent", absent: ["source feed"] });
  });

  it("travels up through composites that give no item when it is an error, not when offline", () => {
    const nested = (child: Source): Source =>
      composite("union", [{ source: composite("union", [{ source: child }]) }]);
    const lone = (state: "error" | "offline") => list([1], { state });
    expect(resolve(ask(nested(lone("offline"))), many).state).toBe("empty");
    expect(resolve(ask(nested(lone("error"))), many).state).toBe("error");
  });
});
