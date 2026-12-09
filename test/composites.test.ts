import { describe, expect, it } from "vitest";
import {
  type CompositeChild,
  type CompositeSource,
  type Condition,
  type Request,
  resolve,
  type Source,
  sortIds,
} from "../src";
import { byName, listOf, names, requestFor, world } from "./items";
import { noon, snapshotOf } from "./snapshot";

const library = snapshotOf(
  { title: { kind: "string" }, pages: { kind: "number" } },
  {
    1: { title: "delta", pages: 100 },
    2: { title: "alpha", pages: 400 },
    3: { title: "charlie", pages: 300 },
    4: { title: "bravo", pages: 50 },
    5: { title: "echo", pages: 200 },
  },
);
const list = (items: number[], rest: object = {}): Source => ({
  kind: "provided",
  id: `list ${items.join(" ")}`,
  family: "stock",
  items,
  ...rest,
});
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
  ...rest,
});
const byTitle = { sort: { keys: "title" } };
const inSourceOrder = { sort: { keys: "source_order" } };
const fewerThan = (pages: number): Condition => ({
  field: "pages",
  operator: "lessThan",
  value: pages,
});

describe("depth", () => {
  const nested = (levels: number): Source =>
    levels === 0 ? list([1, 2]) : union([{ source: nested(levels - 1) }]);

  it("resolves four composites deep and fails a fifth", () => {
    expect(resolve(ask(nested(4)), library)).toMatchObject({ ids: [1, 2], state: "ready" });
    expect(resolve(ask(nested(5)), library)).toMatchObject({ ids: [], state: "error" });
  });

  it("fails a composite that holds itself and keeps what its other children give", () => {
    const children: CompositeChild[] = [{ source: list([1, 2]) }];
    const loop = union(children);
    children.unshift({ source: loop });
    const result = resolve(ask(loop), library);
    expect(result).toMatchObject({ ids: [1, 2], state: "ready" });
    expect(result.children.map((child) => child.state)).toEqual(["error", "ready"]);
  });
});

describe("a child's own pick", () => {
  const picked = (child: Partial<CompositeChild>, view: Partial<Request>) =>
    resolve(ask(union([{ source: list([1, 2, 3]), limit: 2, ...child }]), view), library).ids;

  it("follows the composite's sort without a sort of its own", () => {
    expect(picked({}, byTitle)).toEqual([2, 3]);
  });

  it("keeps the child's own order when the composite sorts by source order", () => {
    expect(picked({}, inSourceOrder)).toEqual([1, 2]);
  });

  it("picks by the child's own sort under any sort of the composite", () => {
    expect(picked({ sort: { keys: "pages" } }, byTitle)).toEqual([3, 1]);
    expect(picked({ sort: { keys: "pages" } }, inSourceOrder)).toEqual([1, 3]);
  });

  it("orders a manual child by the name sort, the placed items it gives first", () => {
    const manual = { sort: { keys: "manual" }, placed: [3, 9], limit: undefined };
    expect(picked(manual, { ...inSourceOrder, nameSort: { keys: "title" } })).toEqual([3, 2, 1]);
    expect(picked(manual, inSourceOrder)).toEqual([3, 1, 2]);
  });

  it("reads placed items only under the child's own manual sort", () => {
    expect(picked({ placed: [3], limit: undefined }, inSourceOrder)).toEqual([1, 2, 3]);
  });

  it("gives a filter child its own sort as the filter's", () => {
    const longest: CompositeChild = {
      source: { kind: "filter" },
      sort: { keys: "pages", reverse: true },
    };
    expect(resolve(ask(union([longest]), inSourceOrder), library).ids).toEqual([2, 3, 5, 1, 4]);
  });
});

describe("a child's own limit", () => {
  const ids = Array.from({ length: 120 }, (_, i) => i + 1);
  const many = snapshotOf({}, Object.fromEntries(ids.map((id) => [id, {}])));
  const given = (limit: unknown, bounded?: boolean) =>
    resolve(
      ask(union([{ source: list(ids), limit: limit as number }]), { limit: 200, bounded }),
      many,
    ).children[0]?.count;

  it.each([
    [2, 2],
    [2.7, 2],
    [110, 110],
    ["3", 3],
  ])("of %o keeps the child's first %i items", (limit, count) => {
    expect(given(limit)).toBe(count);
    expect(given(limit, true)).toBe(Math.min(count, 100));
  });

  it("is cut to 100 in a bounded resolution, which then says so", () => {
    const bounded = resolve(
      ask(union([{ source: list(ids), limit: 110 }]), { limit: 200, bounded: true }),
      many,
    );
    expect(bounded).toMatchObject({ complete: false, cut: ["ownLimit"] });
    expect(bounded.children[0]?.count).toBe(100);
  });

  it("says nothing of the cut to 100 when the child holds no more", () => {
    const few = ids.slice(0, 10);
    const bounded = resolve(
      ask(union([{ source: list(few), limit: 110 }]), { limit: 200, bounded: true }),
      many,
    );
    expect(bounded).toMatchObject({ complete: true, cut: [] });
  });

  it.each([0.5, 0, -1, "many", null])("of %o is no limit", (limit) => {
    expect(given(limit)).toBe(120);
    expect(given(limit, true)).toBe(120);
  });
});

describe("how far a child is read", () => {
  const ids = Array.from({ length: 2000 }, (_, i) => i + 1);
  const many = snapshotOf(
    { n: { kind: "number" } },
    Object.fromEntries(ids.map((id) => [id, { n: id }])),
  );
  const everything: Source = { kind: "filter" };
  const counts = (limit: number, rest: Partial<CompositeSource> = {}, bounded = true) =>
    resolve(
      ask(union([{ source: everything }, { source: list(ids) }], rest), { limit, bounded }),
      many,
    ).children.map((child) => child.count);

  it("is four times the composite's read size, 200 at least and 600 at most, when bounded", () => {
    expect(counts(20)).toEqual([200, 200]);
    expect(counts(100)).toEqual([400, 400]);
    expect(counts(500)).toEqual([600, 600]);
  });

  it("is 600 under a joined filter, when bounded", () => {
    expect(counts(20, { joinedFilter: { field: "n", operator: "isKnown" } })).toEqual([600, 600]);
  });

  it("is everything the child holds when exact", () => {
    expect(counts(20, {}, false)).toEqual([2000, 2000]);
    expect(counts(20, { joinedFilter: { field: "n", operator: "isKnown" } }, false)).toEqual([
      2000, 2000,
    ]);
  });

  it("is a child's own limit and its placed items, when bounded", () => {
    const picking = (placed: number[], bounded = true) =>
      resolve(
        ask(union([{ source: list(ids), sort: { keys: "manual" }, limit: 2, placed }]), {
          ...inSourceOrder,
          bounded,
        }),
        many,
      );
    expect(picking([3]).ids).toEqual([3, 1]);
    expect(picking([3])).toMatchObject({ complete: true, cut: [] });
    expect(picking([4]).ids).toEqual([1, 2]);
    expect(picking([4])).toMatchObject({ complete: false, cut: ["children"] });
    expect(picking([4], false)).toMatchObject({ ids: [4, 1], complete: true, cut: [] });
  });

  const late: Source = {
    kind: "composite",
    combine: "intersection",
    children: [{ source: everything }, { source: list(ids.slice(1000)) }],
  };

  it("loses an intersection whose matches lie past it when bounded, and says so", () => {
    const result = resolve(ask(late, { bounded: true }), many);
    expect(result).toMatchObject({ ids: [], state: "empty", complete: false, cut: ["children"] });
    expect(result.total).toBeUndefined();
    expect(result.children).toEqual([
      { state: "ready", count: 200 },
      { state: "ready", count: 200 },
    ]);
  });

  it("finds an intersection's matches anywhere when exact", () => {
    const result = resolve(ask(late), many);
    expect(result.ids).toEqual(ids.slice(1000, 1020));
    expect(result).toMatchObject({ state: "ready", complete: true, cut: [] });
  });
});

describe("a composite's child filter", () => {
  it("keeps an item only when the child's own filter passes it too", () => {
    const long = list([2, 3, 1, 5], {
      childFilter: { field: "pages", operator: "greaterThan", value: 150 },
    });
    const source = union([{ source: long }, { source: list([4]) }], {
      childFilter: fewerThan(350),
    });
    expect(resolve(ask(source, inSourceOrder), library).ids).toEqual([3, 5, 4]);
  });

  it("reads only the items a bounded child with its own limit read, and says so", () => {
    const one = union([{ source: list([2, 1, 4]), limit: 1 }], { childFilter: fewerThan(350) });
    const bounded = resolve(ask(one, { ...inSourceOrder, bounded: true }), library);
    expect(bounded).toMatchObject({ ids: [], complete: false, cut: ["children"] });
    expect(resolve(ask(one, inSourceOrder), library).ids).toEqual([1]);
  });

  it("holds before the child's own limit cuts what was read", () => {
    const placed: CompositeChild = {
      source: list([2, 1, 4]),
      sort: { keys: "manual" },
      limit: 1,
      placed: [2],
    };
    const source = union([placed], { childFilter: fewerThan(350) });
    expect(resolve(ask(source, inSourceOrder), library).ids).toEqual([1]);
  });
});

describe("the order of the joined list", () => {
  const children: CompositeChild[] = [{ source: list([1, 2, 3]) }, { source: list([5, 4]) }];
  const random = { keys: "random" };
  const sorting = { snapshot: library, seed: 7, viewId: "row" };
  const joined = (view: Partial<Request>, source = union(children)) =>
    resolve(ask(source, view), library).ids;

  it("is the composite's sort", () => {
    expect(joined(byTitle)).toEqual([2, 4, 3, 1, 5]);
  });

  it("stays as joined without a sort, under source order and under a manual view", () => {
    expect(joined({})).toEqual([1, 5, 2, 4, 3]);
    expect(joined(inSourceOrder)).toEqual([1, 2, 3, 5, 4]);
    expect(joined({ sort: { keys: "manual" }, manualOrder: [4] })).toEqual([4, 1, 5, 2, 3]);
  });

  it("shuffles each child apart under a random sort while no child has its own pick", () => {
    const [a, b] = [sortIds([1, 2, 3], random, sorting), sortIds([5, 4], random, sorting)];
    expect(joined({ sort: random })).toEqual([a[0], b[0], a[1], b[1], a[2]]);
  });

  it("shuffles the joined list whole once a child has its own pick", () => {
    const picked = union([{ source: list([1, 2, 3]), limit: 3 }, { source: list([5, 4]) }]);
    expect(joined({ sort: random }, picked)).toEqual(sortIds([1, 2, 3, 4, 5], random, sorting));
  });
});

describe("composites", () => {
  const s = names([1, "A"], [2, "B"], [3, "C"], [4, "D"], [5, "E"]);

  it("interleaves a union, concatenates it under the source order and keeps an intersection's first order", () => {
    const union = {
      kind: "composite",
      combine: "union",
      children: [{ source: listOf([1, 2]) }, { source: listOf([3, 2, 4]) }],
    } as const;
    expect(resolve(requestFor(union), s).ids).toEqual([1, 3, 2, 4]);
    expect(resolve(requestFor(union, { sort: { keys: "source_order" } }), s).ids).toEqual([
      1, 2, 3, 4,
    ]);
    const both = { ...union, combine: "intersection" } as const;
    expect(resolve(requestFor(both), s).ids).toEqual([2]);
  });

  it("applies each child's own pick: its sort, its limit and its placed items", () => {
    const source: Source = {
      kind: "composite",
      combine: "union",
      children: [
        { source: listOf([3, 1, 2]), sort: byName, limit: 2 },
        { source: listOf([5, 4]), sort: { keys: "manual" }, placed: [5, 9] },
      ],
    };
    expect(resolve(requestFor(source, { sort: { keys: "source_order" } }), s).ids).toEqual([
      1, 2, 5, 4,
    ]);
  });

  it("stops past four levels and at a cycle, with the state error", () => {
    let deep: Source = listOf([1]);
    for (let i = 0; i < 5; i++)
      deep = { kind: "composite", combine: "union", children: [{ source: deep }] };
    expect(resolve(requestFor(deep), s)).toMatchObject({ ids: [], state: "error" });
    const loop = {
      kind: "composite",
      combine: "union",
      children: [] as { source: Source }[],
    } as const;
    loop.children.push({ source: loop as unknown as Source });
    expect(resolve(requestFor(loop as unknown as Source), s).state).toBe("error");
  });

  it("keeps the other groups when a child fails, and tells the failure from an empty group", () => {
    const failing: Source = {
      kind: "provided",
      id: "x",
      family: "remote",
      items: [],
      state: "error",
    };
    const source: Source = {
      kind: "composite",
      combine: "union",
      children: [{ source: failing }, { source: listOf([]) }, { source: listOf([2]) }],
    };
    const result = resolve(requestFor(source), s);
    expect(result.ids).toEqual([2]);
    expect(result.children.map((c) => c.state)).toEqual(["error", "empty", "ready"]);
    expect(result.from.get(2)).toBe(2);
  });

  it("leaves out of a joined result the items that lack its data, negated or not", () => {
    const data = world(
      { 1: { "item.genres": ["RPG"] }, 2: { "item.genres": ["Puzzle"] }, 3: {} },
      { "item.genres": { kind: "set" } },
    );
    const genres = (negate?: true): Source => ({
      kind: "composite",
      combine: "union",
      children: [{ source: listOf([1, 2, 3]) }],
      joinedFilter: {
        filter: "tagged",
        options: { tags: ["RPG"] },
        ...(negate ? { negate } : {}),
      },
    });
    expect(resolve(requestFor(genres()), data).ids).toEqual([1]);
    expect(resolve(requestFor(genres(true)), data).ids).toEqual([2]);
    const onlyCatalog: Source = { ...genres(), joinedFilter: { filter: "catalogOnly" } } as Source;
    expect(resolve(requestFor(onlyCatalog), data).absent).toEqual([
      "joined-result condition catalogOnly",
    ]);
  });
});
