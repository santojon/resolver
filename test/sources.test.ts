import { describe, expect, it } from "vitest";
import {
  type Condition,
  dedupeAdded,
  type FieldType,
  type ItemId,
  passing,
  type Request,
  resolve,
  type Snapshot,
  type Source,
} from "../src";
import { byName, listOf, requestFor, world } from "./items";
import { noon, type Row, snapshotOf } from "./snapshot";
import { FAMILIES, type Family } from "./families";

const fields: Record<string, FieldType> = {
  title: { kind: "string" },
  pages: { kind: "number" },
  gone: { kind: "boolean" },
  own: { kind: "boolean" },
  shop: { kind: "string" },
};
const roles = { name: "title", hidden: "gone", added: "own", group: "shop" };
const shelves = (rows: Record<number, Row>) => snapshotOf(fields, rows, roles);

const provided = (family: Family, items: number[], rest: object = {}): Source => ({
  kind: "provided",
  id: family,
  family,
  items,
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
const byTitle = { sort: { keys: "title" } };

const library = shelves({
  1: { title: "delta", pages: 100, gone: false },
  2: { title: "alpha", pages: 400, gone: true },
  3: { title: "charlie", pages: 300, gone: false, own: true },
  4: { title: "charlie", pages: 50, gone: false, own: true },
  5: { title: "bravo", pages: 200, gone: false },
});
const fewerThan = (pages: number): Condition => ({
  field: "pages",
  operator: "lessThan",
  value: pages,
});
const moreThan = (pages: number): Condition => ({
  field: "pages",
  operator: "greaterThan",
  value: pages,
});
const isGone: Condition = { field: "gone", operator: "equals", value: true };

describe("a provided source", () => {
  it("gives each item once, in the provider's order", () => {
    expect(resolve(ask(provided("stock", [3, 1, 3, 5, 1])), library).ids).toEqual([3, 1, 5]);
  });

  it.each(["error", "offline"] as const)(
    "gives no item and the state %s when it carries it",
    (state) => {
      const failed = provided("stock", [1, 5], { state });
      expect(resolve(ask(failed), library)).toMatchObject({ ids: [], state });
    },
  );
});

describe("an album and a page", () => {
  const all = [1, 2, 3, 4, 5];

  it("leave hidden items out, sort, and keep added items of one name once", () => {
    expect(resolve(ask(provided("album", all), byTitle), library).ids).toEqual([5, 3, 1]);
    expect(resolve(ask(provided("page", all), byTitle), library).ids).toEqual([5, 3, 1]);
  });

  it("apply their child filter before added items are kept once", () => {
    const short = provided("album", all, { childFilter: fewerThan(250) });
    expect(resolve(ask(short, byTitle), library).ids).toEqual([5, 4, 1]);
  });

  it("report the number left as the total, for an album only", () => {
    const page = { ...byTitle, limit: 1, hidden: [5] };
    expect(resolve(ask(provided("album", all), page), library)).toMatchObject({
      ids: [3],
      total: 2,
    });
    expect(resolve(ask(provided("page", all), page), library).total).toBeUndefined();
  });

  it.each([
    ["the snapshot names no hidden role", {}, { ...library, roles: { name: "title" } }],
    ["the source keeps them", { keepsHidden: true }, library],
  ])("keep hidden items when %s", (_, rest, snapshot) => {
    const ids = resolve(ask(provided("album", [1, 2], rest), byTitle), snapshot as Snapshot).ids;
    expect(ids).toEqual([2, 1]);
  });

  it("keep hidden items when the child filter tests the hidden field for them", () => {
    const hidden = provided("album", all, { childFilter: isGone });
    expect(resolve(ask(hidden), library).ids).toEqual([2]);
  });
});

describe("a child filter that asks for hidden items", () => {
  const long = moreThan(350);
  const grouped = (groups: number, inner: Condition): Condition => {
    let out = inner;
    for (let i = 0; i < groups; i++) out = { match: "all", conditions: [out] };
    return out;
  };
  const kept = (childFilter: Condition) =>
    resolve(ask(provided("album", [1, 2, 5], { childFilter })), library).ids;

  it("asks through a condition a hidden item passes on its own", () => {
    expect(kept({ match: "any", conditions: [isGone, fewerThan(150)] })).toEqual([1, 2]);
    expect(kept({ field: "gone", operator: "isKnown" })).toEqual([1, 2, 5]);
  });

  it("asks whatever the negation of the groups around that condition says", () => {
    const notGone: Condition = { match: "all", negate: true, conditions: [isGone] };
    expect(kept({ match: "any", conditions: [notGone, long] })).toEqual([1, 2, 5]);
  });

  it("asks whatever the weight of that condition", () => {
    const unweighed: Condition = { match: "weighted", weights: [0, 1], conditions: [isGone, long] };
    expect(kept(unweighed)).toEqual([2]);
  });

  it("reads a child filter that holds itself without walking it again", () => {
    const conditions: Condition[] = [isGone];
    const holding: Condition = { match: "any", conditions };
    conditions.push(holding);
    expect(kept(holding)).toEqual([2]);
  });

  it("does not ask through a condition a hidden item fails on its own", () => {
    const shown: Condition = { field: "gone", operator: "equals", value: false };
    expect(kept({ match: "any", conditions: [shown, long] })).toEqual([1, 5]);
  });

  it("asks through a condition 32 groups deep and not through one deeper", () => {
    const orLong = (inner: Condition): Condition => ({ match: "any", conditions: [inner, long] });
    expect(kept(orLong(grouped(31, isGone)))).toEqual([2]);
    expect(kept(orLong(grouped(32, isGone)))).toEqual([]);
  });

  it("reads a child filter of any depth and returns", () => {
    expect(kept(grouped(20_000, isGone))).toEqual([]);
  });
});

describe("items outside the library", () => {
  const strays = [1, 99, 5];

  it("stay in an album without a child filter and drop with any", () => {
    expect(resolve(ask(provided("album", strays)), library).ids).toEqual(strays);
    const filtered = provided("page", strays, { childFilter: { match: "all", conditions: [] } });
    expect(resolve(ask(filtered), library).ids).toEqual([1, 5]);
  });

  it("drop from a list and stay in the other families", () => {
    const given = (family: Family) => resolve(ask(provided(family, strays)), library).ids;
    expect(given("stock")).toEqual([1, 5]);
    expect([given("imported"), given("ranked"), given("remote")]).toEqual([strays, strays, strays]);
  });
});

describe("the families that read a condition of their own", () => {
  const all = [1, 2, 3, 4, 5];
  const families: Family[] = ["stock", "imported", "ranked", "remote"];

  it("is not read by an album", () => {
    const none = provided("album", all, { condition: fewerThan(0) });
    expect(resolve(ask(none, byTitle), library).ids).toEqual([5, 3, 1]);
  });

  it.each(families)(
    "keeps in a %s source what passes the child filter and the condition",
    (family) => {
      const source = provided(family, [1, 2, 5, 99], {
        childFilter: moreThan(150),
        condition: fewerThan(350),
      });
      expect(resolve(ask(source), library)).toMatchObject({ ids: [5], state: "ready" });
      expect(resolve(ask(source), library).total).toBeUndefined();
    },
  );

  it("keeps added items of one name once in an imported source only", () => {
    const twins = (family: Family) => resolve(ask(provided(family, [4, 3])), library).ids;
    expect(twins("imported")).toEqual([4]);
    expect([twins("stock"), twins("ranked"), twins("remote")]).toEqual([
      [4, 3],
      [4, 3],
      [4, 3],
    ]);
  });

  it("orders a ranked source under a manual view by the manual base", () => {
    const manual = { sort: { keys: "manual" }, manualBase: { keys: "title" } };
    expect(resolve(ask(provided("ranked", [1, 3, 5]), manual), library).ids).toEqual([5, 3, 1]);
  });
});

describe("added items of one name", () => {
  const added = shelves({
    1: { title: "Moon", own: true, shop: "a" },
    2: { title: "moon", own: true, shop: "a" },
    3: { title: "Moon", own: true, shop: "b" },
    4: { title: "Moon!", own: true },
    5: { own: true },
    6: { title: "Луна", own: true },
    7: { title: "Moon" },
    8: { title: "Луна" },
    9: { title: "ЛУНА!", own: true },
    10: { title: "?!", own: true },
  });

  it("stay once per name and group, the name folded", () => {
    expect(dedupeAdded([1, 2, 3, 4, 7], added)).toEqual([1, 3, 4, 7]);
  });

  it("stay once per name in a script other than Latin too", () => {
    expect(dedupeAdded([6, 8, 9], added)).toEqual([6, 8]);
    expect(dedupeAdded([9, 8, 6], added)).toEqual([9, 8]);
  });

  it("are left out without a name, or with one that holds no letter or number", () => {
    expect(dedupeAdded([5, 8, 10], added)).toEqual([8]);
  });

  it("all stay when the snapshot names no name role", () => {
    expect(dedupeAdded([1, 2, 5], { ...added, roles: { added: "own" } })).toEqual([1, 2, 5]);
  });

  it("stay once in a filter source, which counts its total after", () => {
    expect(resolve(ask({ kind: "filter" }), added)).toMatchObject({
      ids: [1, 3, 4, 6, 7, 8],
      total: 6,
    });
  });
});

describe("the read size of a bounded resolution", () => {
  const ids = Array.from({ length: 60 }, (_, i) => i + 1);
  const row = shelves(
    Object.fromEntries(ids.map((id) => [id, { title: id === 3 ? "t2" : `t${id}` }])),
  );
  const first = (family: Family, placed: number, rest: Partial<Request> = {}) =>
    resolve(
      ask(provided(family, ids), {
        limit: 2,
        sort: { keys: "manual" },
        manualOrder: [placed],
        hidden: [1],
        bounded: true,
        ...rest,
      }),
      row,
    ).ids[0];

  it("is the limit and twice the hidden items, counted after they are left out", () => {
    expect(first("stock", 5)).toBe(5);
  });

  it("leaves a placed item the source holds past it for after the others, and says so", () => {
    expect(first("stock", 6)).toBe(2);
    const request = ask(provided("stock", ids), {
      limit: 2,
      sort: { keys: "manual" },
      manualOrder: [6],
      hidden: [1],
    });
    expect(resolve({ ...request, bounded: true }, row)).toMatchObject({
      complete: false,
      cut: ["manualOrder"],
    });
    expect(resolve(request, row)).toMatchObject({ ids: [6, 2], complete: true, cut: [] });
  });

  it("is not read when exact: every item is", () => {
    expect(first("stock", 60, { bounded: false })).toBe(60);
    expect(first("remote", 60, { bounded: false, hidden: [] })).toBe(60);
  });

  it("is counted after the name dedupe", () => {
    expect(first("stock", 6, { dedupeByName: true })).toBe(6);
  });

  it("is half the limit longer, by ten at least, for a remote source", () => {
    const shown = { hidden: [] };
    expect(first("remote", 20, { ...shown, limit: 10 })).toBe(20);
    expect(first("remote", 21, { ...shown, limit: 10 })).toBe(1);
    expect(first("remote", 45, { ...shown, limit: 30 })).toBe(45);
    expect(first("remote", 46, { ...shown, limit: 30 })).toBe(1);
  });

  it("is never more than three times the limit", () => {
    expect([first("remote", 7), first("remote", 8)]).toEqual([7, 2]);
    const many = { hidden: [1, 2, 3] };
    expect([first("stock", 9, many), first("stock", 10, many)]).toEqual([9, 4]);
  });
});

describe("the name dedupe", () => {
  const named = (...titles: (string | Row)[]) =>
    shelves(
      Object.fromEntries(
        titles.map((title, i) => [i + 1, typeof title === "string" ? { title } : title]),
      ),
    );
  const deduped = (snapshot: Snapshot, items: number[], rest: Partial<Request> = {}) =>
    resolve(ask(provided("stock", items), { dedupeByName: true, ...rest }), snapshot).ids;

  it("compares names without case, trade marks or punctuation, in any script", () => {
    const row = named("Blue Hour", "blue hour!", "BLUE—HOUR™", "Blüe Hour", "Луна", "луна.");
    expect(deduped(row, [1, 2, 3, 4, 5, 6])).toEqual([1, 4, 5]);
  });

  it("lets an item not added by hand take the place of an earlier added one", () => {
    const row = named({ title: "moon", own: true }, "star", "moon", { title: "star", own: true });
    expect(deduped(row, [1, 2, 3, 4])).toEqual([2, 3]);
  });

  it("leaves out an item whose name holds no letter or digit", () => {
    expect(deduped(named("!!!", "moon"), [1, 2])).toEqual([2]);
  });

  it("does not run on a single item", () => {
    expect(deduped(named("!!!", "moon"), [1])).toEqual([1]);
  });

  it("runs inside each child of a composite and on the joined list", () => {
    const row = named("moon", "moon", "moon", "star");
    const both: Source = {
      kind: "composite",
      combine: "union",
      children: [{ source: provided("stock", [1, 2]) }, { source: provided("stock", [3, 4]) }],
    };
    const result = resolve(ask(both, { dedupeByName: true }), row);
    expect(result.children.map((child) => child.count)).toEqual([1, 2]);
    expect(result.ids).toEqual([1, 4]);
  });
});

describe("filter sources and composite filters", () => {
  const s = world({
    1: { "item.name": "C", "item.playtime": 30, "item.added": false },
    2: { "item.name": "A", "item.playtime": 10, "item.added": true },
    3: { "item.name": "B", "item.playtime": 20, "item.added": false },
  });
  const catalog: Condition = {
    match: "all",
    conditions: [{ field: "item.added", operator: "equals", value: false }],
  };

  it("gives every item for a filter without a condition, with a sort of its own or not", () => {
    expect(resolve(requestFor({ kind: "filter" }), s).ids).toEqual([2, 3, 1]);
    expect(
      resolve(requestFor({ kind: "filter", condition: { match: "all", conditions: [] } }), s).ids,
    ).toEqual([2, 3, 1]);
    expect(resolve(requestFor({ kind: "filter", sort: byName }), s).ids).toEqual([2, 3, 1]);
  });

  it("orders a filter by its own sort, else by the sort it is given, else by name", () => {
    const view = { sort: { keys: "longest", reverse: true } };
    expect(resolve(requestFor({ kind: "filter", condition: catalog }, view), s).ids).toEqual([
      3, 1,
    ]);
    expect(resolve(requestFor({ kind: "filter", condition: catalog }), s).ids).toEqual([3, 1]);
    const own: Source = { kind: "filter", condition: catalog, sort: { keys: "longest" } };
    expect(resolve(requestFor(own, { sort: { keys: "byName", reverse: true } }), s).ids).toEqual([
      3, 1,
    ]);
    const stated: Source = { ...own, sort: { keys: "longest", reverse: false } };
    expect(resolve(requestFor(stated, { sort: { keys: "byName", reverse: true } }), s).ids).toEqual(
      [1, 3],
    );
  });

  it("holds a composite's child filter on every child, together with the child's own", () => {
    const remote: Source = { kind: "provided", id: "o", family: "remote", items: [1, 2] };
    const same: Source = {
      kind: "provided",
      id: "c",
      family: "album",
      items: [3, 2],
      childFilter: catalog,
    };
    const other = listOf([2], "album");
    const source: Source = {
      kind: "composite",
      combine: "union",
      childFilter: catalog,
      children: [{ source: remote }, { source: same }, { source: other }],
    };
    expect(resolve(requestFor(source, { sort: { keys: "source_order" } }), s).ids).toEqual([1, 3]);
  });

  it("keeps a manual composite without a base in its combined order, each child in its own", () => {
    const source: Source = {
      kind: "composite",
      combine: "union",
      children: [{ source: listOf([1, 2]) }, { source: listOf([3]) }],
    };
    const manual = { sort: { keys: "manual" }, manualOrder: [3] };
    expect(resolve(requestFor(source, manual), s).ids).toEqual([3, 1, 2]);
    expect(resolve(requestFor(source, { ...manual, manualBase: byName }), s).ids).toEqual([
      3, 2, 1,
    ]);
    expect(resolve(requestFor(listOf([1, 2, 3]), manual), s).ids).toEqual([3, 2, 1]);
  });

  it("compares text without marks or punctuation when a condition says so", () => {
    const tags = world(
      { 1: { tags: ["Rogue-lite", "Café"] }, 2: { tags: ["Rogue lite"] } },
      {
        tags: { kind: "set" },
      },
    );
    const c: Condition = { field: "tags", operator: "hasAnyOf", value: ["CAFE!", "rogue-lite"] };
    expect(passing({ ...c, matchMarks: false }, [1, 2], tags, noon)).toEqual([1]);
    expect(passing(c, [1, 2], tags, noon)).toEqual([1]);
    expect(passing({ ...c, value: ["café"] }, [1, 2], tags, noon)).toEqual([1]);
    expect(passing({ ...c, value: ["cafe"] }, [1, 2], tags, noon)).toEqual([]);
  });
});

describe("sources at their edges", () => {
  const s = world({
    1: { "item.name": "b", "item.added": true },
    2: { "item.name": "a" },
    3: { "item.name": "c", "item.added": true },
    4: { "item.added": true },
  });
  const provided = (family: "ranked" | "page", items: ItemId[]): Source => ({
    kind: "provided",
    id: `p${family}`,
    family,
    items,
  });

  it("orders a ranked source by the sort it is given, and keeps its own order under a manual one", () => {
    const byTitle = requestFor(provided("ranked", [3, 1, 2]), { sort: byName });
    expect(resolve(byTitle, s).ids).toEqual([2, 1, 3]);
    const manual = requestFor(provided("ranked", [3, 1, 2]), {
      sort: { keys: "manual" },
      manualBase: { keys: "manual" },
      manualOrder: [2],
    });
    expect(resolve(manual, s).ids).toEqual([2, 3, 1]);
  });

  it("counts a total for an album only", () => {
    expect(resolve(requestFor(provided("page", [1, 2])), s).total).toBeUndefined();
  });

  it("drops an added item that has no name from a source that keeps each name once", () => {
    expect(resolve(requestFor(listOf([1, 3, 4], "imported")), s).ids).toEqual([1, 3]);
  });

  it("sorts by a list of keys and resolves without any definitions", () => {
    const request = requestFor(listOf([3, 1, 2]), {
      definitions: undefined,
      nameSort: { keys: "item.name" },
      sort: { keys: ["item.name", "random"] },
    });
    expect(resolve(request, s).ids).toEqual([2, 1, 3]);
  });

  it("gives an empty state for a composite without children", () => {
    const none: Source = { kind: "composite", combine: "union", children: [] };
    expect(resolve(requestFor(none), s)).toMatchObject({ ids: [], state: "empty" });
  });

  it("keeps in an intersection the first group's items that every other group holds", () => {
    const common: Source = {
      kind: "composite",
      combine: "intersection",
      children: [
        { source: listOf([3, 1, 2]) },
        { source: listOf([2, 3, 4]) },
        { source: listOf([3, 2]) },
      ],
    };
    const request = requestFor(common, { sort: { keys: "source_order" } });
    expect(resolve(request, s)).toMatchObject({ ids: [3, 2] });
  });

  it("gives a filter child its own sort inside a composite, and drops the added items without a name", () => {
    const mixed: Source = {
      kind: "composite",
      combine: "union",
      children: [{ source: { kind: "filter" }, sort: { keys: "item.name", reverse: true } }],
    };
    expect(resolve(requestFor(mixed, { sort: { keys: "source_order" } }), s).ids).toEqual([
      3, 1, 2,
    ]);
  });

  it("reports the state of a child that is offline when nothing else is left", () => {
    const offline: Source = {
      kind: "provided",
      id: "o",
      family: "remote",
      items: [],
      state: "offline",
    };
    const only: Source = { kind: "composite", combine: "union", children: [{ source: offline }] };
    expect(resolve(requestFor(only), s)).toMatchObject({ ids: [], state: "offline" });
  });
});
