import { describe, expect, it } from "vitest";
import {
  absentIn,
  type CompositeChild,
  type CompositeSource,
  type Condition,
  evaluate,
  expandCondition,
  passing,
  type Request,
  resolve,
  type Source,
  type Snapshot,
} from "../src";
import { invented, listOf, names, requestFor, world } from "./items";
import { noon, snapshotOf } from "./snapshot";
import { FAMILIES, type Family } from "./families";

const library = snapshotOf(
  { title: { kind: "string" }, pages: { kind: "number" } },
  {
    1: { title: "delta", pages: 100 },
    2: { title: "alpha", pages: 400 },
    3: { title: "charlie", pages: 300 },
    4: { title: "bravo", pages: 50 },
    5: { title: "alpha", pages: 200 },
  },
  { name: "title" },
);
const provided = (family: Family, items: number[] | undefined, rest: object = {}): Source => ({
  kind: "provided",
  id: `${family} shelf`,
  family,
  items,
  ...rest,
});
const everything: Source = { kind: "filter" };
const union = (children: CompositeChild[], rest: Partial<CompositeSource> = {}): Source => ({
  kind: "composite",
  combine: "union",
  children,
  ...rest,
});
const ask = (source: Source, rest: Partial<Request> = {}): Request => ({
  source,
  limit: 20,
  viewId: "row",
  seed: 7,
  clock: noon,
  families: FAMILIES,
  ...rest,
});
const failed = provided("remote", [], { state: "error" });
const offline = provided("remote", [], { state: "offline" });

describe("a loading snapshot", () => {
  it("gives no item and reads nothing else of the request", () => {
    const request = ask(provided("stock", undefined), { sort: { keys: "nothing" } });
    const result = resolve(request, { ...library, loading: true });
    expect(result).toMatchObject({ ids: [], state: "loading", absent: [] });
    expect(result.total).toBeUndefined();
  });
});

describe("an absent request", () => {
  const unread = (filter: string): Condition => ({ filter });
  const deep: Condition = {
    match: "any",
    conditions: [
      unread("b"),
      {
        match: "all",
        conditions: [unread("c"), { match: "all", conditions: [unread("a"), unread("")] }],
      },
    ],
  };
  const request = ask(
    union(
      [
        { source: provided("stock", undefined), sort: { keys: ["k5", "title"] } },
        { source: { kind: "filter", condition: deep, sort: { keys: "k4" } } },
        { source: provided("ranked", [1], { childFilter: unread("d"), condition: unread("e") }) },
      ],
      { childFilter: unread("a"), joinedFilter: unread("j") },
    ),
    { sort: { keys: "k1" }, manualBase: { keys: "k2" }, nameSort: { keys: ["k3", "k1"] } },
  );
  const named = [
    "sort k1",
    "sort k2",
    "sort k3",
    "sort k4",
    "sort k5",
    "source stock shelf",
    "condition a",
    "condition b",
    "condition c",
    "condition d",
    "condition e",
    "condition (empty)",
    "joined-result condition j",
  ];

  it("names once each source, filter type and sort key that nothing holds", () => {
    expect([...absentIn(request, library)].sort()).toEqual([...named].sort());
  });

  it("gives no item and no total, never a wider result", () => {
    const result = resolve(request, library);
    expect(result).toMatchObject({ ids: [], state: "absent" });
    expect(result.total).toBeUndefined();
    expect(result.absent).toEqual(absentIn(request, library));
  });

  it("is not absent for a failed provided source that carries no items: it gives its state", () => {
    const gone = provided("remote", undefined, { state: "error" });
    expect(resolve(ask(gone), library)).toMatchObject({ ids: [], state: "error", absent: [] });
  });

  it("is absent for a provided source that carries neither items nor a state", () => {
    const gone = provided("remote", undefined, { state: "lost" });
    expect(resolve(ask(gone), library)).toMatchObject({
      state: "absent",
      absent: ["source remote shelf"],
    });
  });

  it("is absent for a blank sort key, named as nothing", () => {
    expect(resolve(ask(everything, { sort: { keys: "" } }), library)).toMatchObject({
      state: "absent",
      absent: ["sort "],
    });
  });
});

describe("the limit and the total", () => {
  it("holds at most the limit, after the hidden items are left out, as the total does", () => {
    const result = resolve(ask(everything, { limit: 2, hidden: [1, 2] }), library);
    expect(result).toMatchObject({ ids: [3, 4], total: 3, state: "ready" });
  });

  it("counts the total after the name dedupe", () => {
    const result = resolve(ask(everything, { dedupeByName: true }), library);
    expect(result).toMatchObject({ ids: [1, 2, 3, 4], total: 4 });
  });

  it("counts the total before a bounded read size cuts it", () => {
    const result = resolve(ask(everything, { limit: 1, bounded: true, hidden: [1] }), library);
    expect(result).toMatchObject({ ids: [2], total: 4 });
  });

  it.each([0, -1])("gives no item for a limit of %i, and still the total", (limit) => {
    expect(resolve(ask(everything, { limit }), library)).toMatchObject({
      ids: [],
      total: 5,
      state: "empty",
    });
  });
});

describe("a composite's total", () => {
  const shelf = provided("album", [1, 2]);
  const total = (source: Source, rest: Partial<Request> = {}) =>
    resolve(ask(source, rest), library).total;

  it("is the size of the joined list when every child gave all it counted", () => {
    expect(total(union([{ source: everything }, { source: shelf }]))).toBe(5);
  });

  it("is counted after the joined filter", () => {
    const short: Condition = { field: "pages", operator: "lessThan", value: 250 };
    expect(total(union([{ source: everything }, { source: shelf }], { joinedFilter: short }))).toBe(
      3,
    );
  });

  it("is missing when a child's own limit cut it", () => {
    expect(total(union([{ source: everything, limit: 2 }, { source: shelf }]))).toBeUndefined();
  });

  it("is missing when a child reports none", () => {
    expect(
      total(union([{ source: everything }, { source: provided("stock", [1]) }])),
    ).toBeUndefined();
  });

  it("is counted after the hidden list and the name dedupe", () => {
    const both = union([{ source: everything }, { source: shelf }]);
    expect(total(both, { hidden: [3] })).toBe(4);
    expect(total(both, { dedupeByName: true })).toBe(4);
  });
});

describe("the provenance", () => {
  const short: Condition = { field: "pages", operator: "lessThan", value: 250 };
  const source = union(
    [
      { source: provided("stock", [2, 1]) },
      { source: provided("stock", []) },
      { source: everything },
    ],
    { joinedFilter: short },
  );
  const result = resolve(
    ask(source, { limit: 1, hidden: [4], sort: { keys: "source_order" } }),
    library,
  );

  it("names each child's state and count", () => {
    expect(result.children).toEqual([
      { state: "ready", count: 2 },
      { state: "empty", count: 0 },
      { state: "ready", count: 4 },
    ]);
  });

  it("names the first child that gave each item, the ones left out included", () => {
    expect(result.ids).toEqual([1]);
    expect([...result.from].sort()).toEqual([
      [1, 0],
      [2, 0],
      [3, 2],
      [5, 2],
    ]);
  });

  it("is empty for a source that is no composite, and names the top composite only", () => {
    expect(resolve(ask(everything), library)).toMatchObject({ from: new Map(), children: [] });
    const outer = resolve(ask(union([{ source }])), library);
    expect(outer.children).toEqual([{ state: "ready", count: 3 }]);
    expect(new Set(outer.from.values())).toEqual(new Set([0]));
  });
});

describe("the state", () => {
  const empty = provided("stock", []);
  const states: [string, Source, string][] = [
    ["a source that gives an item", provided("stock", [1]), "ready"],
    ["a source that gives none", empty, "empty"],
    ["a failed source", failed, "error"],
    ["an offline source", offline, "offline"],
    ["a composite whose only child is offline", union([{ source: offline }]), "offline"],
    [
      "an offline child after an empty one",
      union([{ source: empty }, { source: offline }]),
      "offline",
    ],
    [
      "a failed child after an offline one",
      union([{ source: offline }, { source: failed }]),
      "error",
    ],
    [
      "a failed child beside one that gives an item",
      union([{ source: failed }, { source: provided("stock", [1]) }]),
      "ready",
    ],
    [
      "an offline child one composite down",
      union([{ source: union([{ source: offline }]) }]),
      "empty",
    ],
  ];

  it.each(states)("is, for %s, %o", (_, source, state) => {
    expect(resolve(ask(source), library).state).toBe(state);
  });
});

describe("the revision", () => {
  const revision = (source: Source, rest: Partial<Request> = {}) =>
    resolve(ask(source, rest), library).revision;

  it("is the pinned hash of the ids, the state and the total", () => {
    expect(revision(provided("stock", [3, 1]))).toBe("6067f0c3");
    expect(revision(provided("stock", undefined))).toBe("4a718539");
  });

  it("is equal for results with the same ids, state and total", () => {
    const cut = revision(provided("ranked", [3, 1, 4]), { limit: 2 });
    expect(revision(provided("stock", [3, 1]))).toBe(cut);
  });

  it("moves with the ids, with the state and with the total", () => {
    const base = revision(provided("page", [3, 1]));
    expect(revision(provided("page", [1, 3]))).not.toBe(base);
    expect(revision(provided("album", [3, 1]))).not.toBe(base);
    expect(revision(failed)).not.toBe(revision(provided("stock", [])));
  });

  it("is one for two absent results that name different things", () => {
    const other = ask(everything, { sort: { keys: "nothing" } });
    expect(resolve(other, library).revision).toBe(revision(provided("stock", undefined)));
  });
});

describe("the result", () => {
  const s = names([1, "Moon"], [2, "Moon"], [3, "Star"], [4, "Moon"]);
  const added = world({
    1: { "item.name": "Moon", "item.added": true },
    2: { "item.name": "moon!", "item.added": true },
    3: { "item.name": "", "item.added": true },
    4: { "item.name": "Moon" },
  });

  it("keeps the first added item of a name and every other, which wins the name option", () => {
    expect(resolve(requestFor(listOf([1, 2, 3, 4], "imported")), added).ids).toEqual([1, 4]);
    expect(
      resolve(requestFor(listOf([1, 2, 4], "stock"), { dedupeByName: true }), added).ids,
    ).toEqual([4]);
  });

  it("compares an item with no known name as its id, after the prefix it is given", () => {
    const unnamed = world({ 1: {}, 2: { "item.name": "App 1" } });
    const ask12 = (extra: Partial<Request>) =>
      resolve(requestFor(listOf([1, 2]), { dedupeByName: true, ...extra }), unnamed).ids;
    expect(ask12({})).toEqual([1, 2]);
    expect(ask12({ unnamedPrefix: "App " })).toEqual([1]);
  });

  it("never compares two items with no known name alike, whatever their ids", () => {
    const ids = ["abc", "ABC", "a-b", "a b", "app abc"];
    const unnamed: Snapshot<string> = {
      items: ids,
      fields: {},
      cells: new Map(),
      roles: { name: "n" },
    };
    const ask = (extra: Partial<Request<string>>) =>
      resolve<string>(
        {
          source: { kind: "provided", id: "l", family: "stock", items: ids },
          limit: 20,
          viewId: "s",
          seed: 7,
          clock: noon,
          ...extra,
        },
        unnamed,
      ).ids;
    expect(ask({ dedupeByName: true })).toEqual(ids);
    expect(ask({ dedupeByName: true, unnamedPrefix: "App " })).toEqual(ids);
    const signed = world({ [-1]: {}, 1: {} });
    const ask1 = (extra: Partial<Request>) =>
      resolve(requestFor(listOf([-1, 1]), { dedupeByName: true, ...extra }), signed).ids;
    expect(ask1({})).toEqual([-1, 1]);
    expect(ask1({ unnamedPrefix: "App " })).toEqual([-1, 1]);
  });

  it("keeps added items of the same name that belong to different groups", () => {
    const grouped = world({
      1: { "item.name": "Moon", "item.added": true, "item.group": "a" },
      2: { "item.name": "Moon", "item.added": true, "item.group": "b" },
      3: { "item.name": "Moon", "item.added": true, "item.group": "a" },
    });
    expect(resolve(requestFor(listOf([1, 2, 3], "imported")), grouped).ids).toEqual([1, 2]);
  });

  it("applies no rule whose field the snapshot does not name", () => {
    expect(
      resolve(requestFor(listOf([1, 2, 3, 4], "imported")), { ...added, roles: {} }).ids,
    ).toHaveLength(4);
    const hidden = world({ 1: { "item.hidden": true }, 2: {} });
    expect(resolve(requestFor(listOf([1, 2], "album")), hidden).ids).toEqual([2]);
    expect(resolve(requestFor(listOf([1, 2], "album")), { ...hidden, roles: {} }).ids).toEqual([
      1, 2,
    ]);
  });

  it("cuts at the limit and tells the total apart from the page", () => {
    const result = resolve(requestFor(listOf([1, 2, 3, 4], "album"), { limit: 2 }), s);
    expect(result).toMatchObject({ ids: [1, 2], total: 4, state: "ready" });
  });

  it("weighs, prefers and excludes by the conditions a composite type holds", () => {
    const s = world({
      1: { "item.added": true, "item.hidden": false },
      2: { "item.added": false, "item.hidden": true },
    });
    const added: Condition = { field: "item.added", operator: "equals", value: true };
    const hidden: Condition = { field: "item.hidden", operator: "equals", value: true };
    const passed = (c: Condition) => passing(expandCondition(c, invented, noon), [1, 2], s, noon);
    const weighted = (weights: number[]): Condition => ({
      filter: "shared",
      options: { threshold: 2, conditions: [added, hidden], weights },
    });
    expect(passed(weighted([2, 1]))).toEqual([1]);
    expect(passed(weighted([1, 2]))).toEqual([2]);
    expect(passed({ filter: "either", options: { conditions: [added, hidden] } })).toEqual([1, 2]);
    expect(passed({ filter: "neither", options: { conditions: [added] } })).toEqual([2]);
    expect(passed({ filter: "either", options: { conditions: [] } })).toEqual([]);
    expect(passed({ filter: "neither", options: { conditions: [] } })).toEqual([1, 2]);
  });

  it("weighs an unknown member as either way, unknown when that decides", () => {
    const s = world({ 1: { "item.added": true, "item.hidden": { state: "unknown" } } });
    const added: Condition = { field: "item.added", operator: "equals", value: true };
    const hidden: Condition = { field: "item.hidden", operator: "equals", value: true };
    const group = (threshold: number): Condition => ({
      match: "weighted",
      conditions: [added, hidden],
      threshold,
    });
    expect([1, 2, 3].map((t) => evaluate(group(t), 1, s, noon))).toEqual([true, undefined, false]);
  });

  it("names what nothing holds and gives no item rather than widening", () => {
    const source: Source = {
      kind: "filter",
      condition: { match: "any", conditions: [{ filter: "nope" }, { filter: "catalogOnly" }] },
    };
    expect(resolve(requestFor(source), s)).toMatchObject({
      ids: [],
      state: "absent",
      absent: ["condition nope"],
    });
    expect(resolve(requestFor(listOf([1]), { sort: { keys: "nope" } }), s).absent).toEqual([
      "sort nope",
    ]);
    expect(resolve(requestFor({ kind: "provided", id: "gone", family: "imported" }), s).state).toBe(
      "absent",
    );
  });

  it("waits while the snapshot is loading, and moves its revision only when the answer changes", () => {
    expect(resolve(requestFor(listOf([1])), { ...s, loading: true }).state).toBe("loading");
    const a = resolve(requestFor(listOf([1, 3])), s);
    expect(resolve(requestFor(listOf([1, 3])), s).revision).toBe(a.revision);
    expect(resolve(requestFor(listOf([3, 1])), s).revision).not.toBe(a.revision);
  });

  it("lays the manual order over the base sort, hidden items and ids the library lacks left out", () => {
    const result = resolve(
      requestFor(listOf([4, 3, 2, 1]), {
        sort: { keys: "manual" },
        manualOrder: [3, 9, 2],
        hidden: [2],
      }),
      s,
    );
    expect(result.ids).toEqual([3, 4, 1]);
  });
});
