import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  authoring,
  type Condition,
  type Definitions,
  dependencies,
  evaluate,
  type Preference,
  type Ranking,
  resolve,
  scoreOf,
  sortIds,
  type Truth,
  validateRequest,
} from "../src";
import { noon, snapshotOf } from "./snapshot";

const fields = {
  title: { kind: "string" },
  pages: { kind: "number" },
  read: { kind: "boolean" },
} as const;
// Items 1 to 3 differ only in their page count: under 5, loading, and over 5.
const s = snapshotOf(fields, {
  1: { title: "c", pages: 2, read: true },
  2: { title: "a", pages: { state: "loading" }, read: true },
  3: { title: "b", pages: 9, read: true },
  4: { title: "d", pages: 9, read: false },
});
const YES: Condition = { field: "title", operator: "isKnown" };
const NO: Condition = { field: "title", operator: "isUnknown" };
const SHORT: Condition = { field: "pages", operator: "lessThan", value: 5 };
const READ: Condition = { field: "read", operator: "equals", value: true };
const TRUTHS: Truth[] = [true, false, undefined];
// On item 2, whose page count is loading.
const member = (truth: Truth): Condition => (truth === undefined ? SHORT : truth ? YES : NO);
const base = { snapshot: s, clock: noon, seed: 1, viewId: "v" };
const rankingOf = (...preferred: Preference[]): Ranking => ({ preferred });
const score = (ranking: Ranking, item = 2) => scoreOf(ranking, item, s, noon);
const sorted = (key: string | string[], rankings: Record<string, Ranking>, reverse?: boolean) =>
  sortIds(s.items, { keys: key, reverse }, { ...base, rankings });

function shares(truth: Truth, weight: number): [number, number] {
  if (truth === true) return [weight, weight];
  if (truth === false) return [0, 0];
  return weight < 0 ? [weight, 0] : [0, weight];
}

describe("a score", () => {
  const cases = [2, 1, -1].flatMap((weight) => TRUTHS.map((truth) => [weight, truth] as const));

  it.each(cases)("gives a preference of weight %o and truth %o its share", (weight, truth) => {
    const [least, most] = shares(truth, weight);
    const total = Math.abs(weight);
    const { floor, ceiling } = score(rankingOf({ condition: member(truth), weight }));
    expect([floor, ceiling]).toEqual([(1000 * least) / total, (1000 * most) / total]);
    expect(floor).toBeLessThanOrEqual(ceiling);
  });

  it("sums the shares in order over the weights' total size", () => {
    const ranking = rankingOf(
      { condition: YES, weight: 2 },
      { condition: YES },
      { condition: SHORT, weight: 1 },
    );
    expect(score(ranking)).toEqual({
      floor: 750,
      ceiling: 1000,
      preferences: [
        { truth: true, weight: 2 },
        { truth: true, weight: 1 },
        { truth: "unknown", weight: 1 },
      ],
    });
  });

  it("rounds a half up, and gives zero without weights", () => {
    const half = rankingOf({ condition: YES }, { condition: NO, weight: 15 });
    expect(score(half)).toMatchObject({ floor: 63, ceiling: 63 });
    const below = rankingOf({ condition: YES, weight: -1 }, { condition: NO, weight: 15 });
    expect(score(below)).toMatchObject({ floor: -62, ceiling: -62 });
    const none = rankingOf({ condition: YES, weight: 0 }, { condition: SHORT, weight: 0 });
    expect(score(none)).toMatchObject({ floor: 0, ceiling: 0 });
    expect(score(rankingOf({ condition: SHORT, weight: -1 }))).toMatchObject({
      floor: -1000,
      ceiling: 0,
    });
  });

  it("reads a weight left out, written as a text or not finite as 1", () => {
    const odd = [undefined, "3", Number.NaN, Number.POSITIVE_INFINITY, null] as unknown[];
    for (const weight of odd) {
      const ranking = rankingOf({ condition: YES, weight: weight as number }, { condition: NO });
      expect(score(ranking)).toMatchObject({ floor: 500, preferences: [{ weight: 1 }, {}] });
    }
  });

  it("stays within the points and agrees with each preference's answer", () => {
    const weight = fc.oneof(
      fc.integer({ min: -9, max: 9 }),
      fc.double({ min: -1e9, max: 1e9, noNaN: true }),
    );
    const preference = fc.record({ truth: fc.constantFrom(...TRUTHS), weight });
    fc.assert(
      fc.property(fc.array(preference, { maxLength: 6 }), (given) => {
        const ranking = rankingOf(...given.map((p) => ({ ...p, condition: member(p.truth) })));
        const found = score(ranking);
        expect(found.floor).toBeGreaterThanOrEqual(-1000);
        expect(found.ceiling).toBeLessThanOrEqual(1000);
        expect(found.floor).toBeLessThanOrEqual(found.ceiling);
        const truths = ranking.preferred.map((p) => evaluate(p.condition, 2, s, noon) ?? "unknown");
        expect(found.preferences.map((p) => p.truth)).toEqual(truths);
      }),
    );
  });

  it("reads conditions through the definitions, one left unread as unknown", () => {
    const definitions = { filters: { short: { condition: SHORT } } } as Definitions;
    const ranking = rankingOf(
      { condition: { filter: "short" } },
      { condition: { filter: "lost" } },
    );
    expect(scoreOf(ranking, 1, s, noon, definitions).preferences).toEqual([
      { truth: true, weight: 1 },
      { truth: "unknown", weight: 1 },
    ]);
  });
});

describe("a ranking key", () => {
  const short = rankingOf({ condition: SHORT });

  it("orders a pass, an unknown and a fail, and runs backwards reversed", () => {
    expect(sorted("fit", { fit: short })).toEqual([1, 2, 3, 4]);
    expect(sorted("fit", { fit: short }, true)).toEqual([3, 4, 2, 1]);
  });

  it("orders equal sums by the floor", () => {
    // Item 2 spans -333 to 333 and item 4 sits at 0: equal sums, item 4's floor higher.
    const fit = rankingOf({ condition: SHORT, weight: 2 }, { condition: READ, weight: -1 });
    expect(sorted("fit", { fit })).toEqual([1, 4, 2, 3]);
    expect(sorted("fit", { fit }, true)).toEqual([3, 2, 4, 1]);
  });

  it("leaves items equal in score to the next key, or in the order they came", () => {
    const flat = rankingOf({ condition: READ });
    expect(sorted(["fit", "title"], { fit: flat })).toEqual([2, 3, 1, 4]);
    expect(sorted("fit", { fit: flat })).toEqual([1, 2, 3, 4]);
  });

  it("is read only when no earlier kind of key holds the id", () => {
    const pages = rankingOf({ condition: READ, weight: -1 });
    const definitions = { sorts: { pages: { parts: [{ field: "title" }] } } };
    const orders = { pages: [4, 3, 2, 1] };
    const ctx = { ...base, rankings: { pages } };
    const by = (more: object) => sortIds(s.items, { keys: "pages" }, { ...ctx, ...more });
    expect(by({ definitions, orders })).toEqual([2, 3, 1, 4]);
    expect(by({ orders })).toEqual([1, 3, 4, 2]);
    const other = { ...ctx, rankings: { odd: pages } };
    expect(sortIds(s.items, { keys: "odd" }, { ...other, orders: { odd: [4, 3, 2, 1] } })).toEqual([
      4, 3, 2, 1,
    ]);
    expect(sortIds(s.items, { keys: "odd" }, other)).toEqual([4, 1, 2, 3]);
  });
});

const request = (more: object) =>
  ({ source: { kind: "filter" }, limit: 9, viewId: "v", seed: 1, clock: noon, ...more }) as never;

describe("a request with rankings", () => {
  it("keeps the same items whether a sort reads them or not", () => {
    const fit = rankingOf({ condition: SHORT, weight: "2" as never }, { condition: READ });
    const ids = (more: object) => [...resolve(request(more), s).ids].sort();
    const plain = ids({});
    expect(ids({ rankings: { fit } })).toEqual(plain);
    expect(ids({ rankings: { fit }, sort: { keys: "fit" } })).toEqual(plain);
  });

  it("is absent for a filter type a ranking it reads leaves unread", () => {
    const fit = rankingOf({ condition: { filter: "lost" } });
    const read = resolve(request({ rankings: { fit }, sort: { keys: "fit" } }), s);
    expect([read.state, read.absent]).toEqual(["absent", ["condition lost"]]);
    const unread = resolve(request({ rankings: { fit, title: fit }, sort: { keys: "title" } }), s);
    expect(unread.state).toBe("ready");
  });

  it("names what a ranking a sort reads would read", () => {
    const fit = rankingOf(
      { condition: SHORT },
      { condition: READ },
      { condition: { clock: "hour", operator: "isAnyOf", value: [9] } },
    );
    const named = dependencies(request({ rankings: { fit }, sort: { keys: "fit" } }), { fields });
    expect([named.fields, named.orders, named.clock]).toEqual([
      ["pages", "read"],
      [],
      ["now", "offsetMinutes"],
    ]);
    const unread = dependencies(request({ rankings: { fit } }), { fields });
    expect([unread.fields, unread.clock]).toEqual([[], []]);
  });
});

describe("validating rankings", () => {
  const codes = (rankings: unknown, more: object = {}) =>
    validateRequest(request({ rankings, ...more }), { fields }).map((d) => [
      d.code,
      d.path.join("/"),
      d.found,
    ]);

  it("warns of an empty ranking, an odd weight and one an earlier key holds", () => {
    const deep: Condition = {
      match: "all",
      conditions: [{ match: "any", conditions: [{ field: "colour", operator: "isKnown" }] }],
    };
    const rankings = {
      idle: { preferred: [] },
      odd: { preferred: [{ condition: YES, weight: "2" }, { condition: deep }] },
      title: { preferred: [{ condition: YES }] },
    };
    expect(codes(rankings)).toEqual([
      ["ranking.empty", "rankings/idle", undefined],
      ["ranking.weight", "rankings/odd/preferred/0/weight", "text"],
      [
        "field.undeclared",
        "rankings/odd/preferred/1/condition/conditions/0/conditions/0/field",
        "colour",
      ],
      ["ranking.shadowed", "rankings/title", "title"],
    ]);
  });

  it("holds a key a ranking holds", () => {
    const fit = { preferred: [{ condition: YES }] };
    expect(codes({ fit }, { sort: { keys: "fit" } })).toEqual([]);
    expect(codes({}, { sort: { keys: "fit" } })).toEqual([["sort.key.unheld", "sort/keys", "fit"]]);
  });

  it("reports a ranking not shaped as the types state", () => {
    expect(codes([])).toEqual([["shape", "rankings", "list"]]);
    expect(codes({ a: 1, b: {}, c: { preferred: [2] } })).toEqual([
      ["shape", "rankings/a", "number"],
      ["shape", "rankings/b/preferred", "missing"],
      ["shape", "rankings/c/preferred/0", "number"],
    ]);
  });
});

describe("authoring a ranking", () => {
  const q = authoring({ fields });

  it("builds the same data as written by hand", () => {
    const short = q.field("pages", "lessThan", 5);
    expect(q.prefer(short)).toEqual({ condition: short });
    expect(q.prefer(short, -2)).toEqual({ condition: short, weight: -2 });
    expect(q.ranking(q.prefer(short), q.prefer(READ, 3))).toEqual({
      preferred: [{ condition: short }, { condition: READ, weight: 3 }],
    });
    expect(q.ranking()).toEqual({ preferred: [] });
  });

  it("sets the rankings of a view", () => {
    const fit = q.ranking(q.prefer(READ));
    const built = q
      .view("v")
      .source(q.library())
      .limit(9)
      .seed(1)
      .clock(noon)
      .rankings({ fit })
      .request();
    expect(built).toEqual({ ...(request({}) as object), rankings: { fit } });
  });
});
