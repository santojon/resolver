import { describe, expect, it } from "vitest";
import {
  type Condition,
  type Definitions,
  type FieldType,
  type KeyDedupe,
  type Request,
  resolve,
  type Source,
  type SourcePolicy,
} from "../src";
import { choicesOf } from "../src/policies";
import { FAMILIES } from "./families";
import { noon, type Row, snapshotOf } from "./snapshot";

const fields: Record<string, FieldType> = {
  title: { kind: "string" },
  pages: { kind: "number" },
  gone: { kind: "boolean" },
  own: { kind: "boolean" },
  shop: { kind: "string" },
  stock: { kind: "boolean" },
  tags: { kind: "set" },
};
const roles = { name: "title", hidden: "gone", added: "own", group: "shop" };
const shelves = (rows: Record<number, Row>, named = roles) => snapshotOf(fields, rows, named);

const plain = (items: number[], policy?: SourcePolicy, rest: object = {}): Source => ({
  kind: "provided",
  id: "p",
  items,
  ...(policy ? { policy } : {}),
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
const inStock: Condition = { field: "stock", operator: "equals", value: true };
const moreThan = (pages: number): Condition => ({
  field: "pages",
  operator: "greaterThan",
  value: pages,
});

const library = shelves({
  1: { title: "delta", pages: 100, gone: false },
  2: { title: "alpha", pages: 400, gone: true },
  3: { title: "charlie", pages: 300, own: true, shop: "x" },
  4: { title: "charlie", pages: 50, own: true, shop: "x" },
  5: { title: "bravo", pages: 200 },
});

describe("a source's choices", () => {
  it("takes each stated choice from the policy and the rest from the family", () => {
    const source = plain([4, 2, 3, 1], { hidden: "keep", total: "none" }, { family: "album" });
    const got = resolve(ask(source, byTitle), library);
    expect(got.ids).toEqual([2, 4, 1]);
    expect(got.total).toBeUndefined();
  });

  it("reads a source with neither a family nor a policy as plain", () => {
    const got = resolve(ask(plain([4, 2, 9, 3, 1]), byTitle), library);
    expect(got.ids).toEqual([2, 4, 3, 1, 9]);
    expect(got.total).toBeUndefined();
  });

  it("applies every stated choice in order and counts the total after the dedupe", () => {
    const world = shelves({
      1: { title: "a", pages: 300, shop: "x" },
      2: { title: "b", pages: 300, shop: "x", gone: true },
      3: { title: "c", pages: 50, shop: "y" },
      4: { title: "d", pages: 500, shop: "x" },
      5: { title: "e", pages: 900, shop: "y" },
      6: { title: "f", pages: 400, shop: "z" },
    });
    const policy: SourcePolicy = {
      membership: "library",
      hidden: "leaveOut",
      order: "sorted",
      dedupe: { by: "shop", keep: "last" },
      total: "counted",
    };
    const source = plain([6, 9, 5, 5, 4, 3, 2, 1], policy, {
      childFilter: moreThan(100),
      condition: { field: "pages", operator: "lessThan", value: 800 },
    });
    const got = resolve(ask(source, byTitle), world);
    expect(got.ids).toEqual([4, 6]);
    expect(got.total).toBe(2);
  });

  it("reads a choice of another kind, or outside its list, as left out", () => {
    const odd = { membership: "all", order: 3, slack: -1, dedupe: { by: [] } } as never;
    const source = plain([9, 4, 3], odd, { family: "stock" });
    expect(resolve(ask(source, byTitle), library).ids).toEqual([4, 3]);
  });
});

describe("the failure choice", () => {
  const offline = (failure: SourcePolicy["failure"], rest: object = {}) =>
    plain([5, 1, 3], { failure }, { state: "offline", ...rest });

  it("gives no item and the state under noItems", () => {
    expect(resolve(ask(offline("noItems")), library)).toMatchObject({ ids: [], state: "offline" });
  });

  it("goes on with the items it carries under items", () => {
    expect(resolve(ask(offline("items")), library)).toMatchObject({
      ids: [5, 1, 3],
      state: "ready",
    });
  });

  it("shows the state in a composite's provenance", () => {
    const source: Source = {
      kind: "composite",
      combine: "union",
      children: [{ source: offline("items") }],
    };
    expect(resolve(ask(source), library).children).toEqual([{ state: "offline", count: 3 }]);
  });

  it("gives the state when the items it carries all drop", () => {
    const got = resolve(ask(offline("items", { condition: moreThan(1000) })), library);
    expect(got).toMatchObject({ ids: [], state: "offline" });
  });
});

describe("each choice alone", () => {
  it("keeps only the library's items, or every item given", () => {
    expect(resolve(ask(plain([9, 1], { membership: "library" })), library).ids).toEqual([1]);
    expect(resolve(ask(plain([9, 1], { membership: "given" })), library).ids).toEqual([9, 1]);
  });

  it("drops hidden items only under leaveOut with the role named", () => {
    const leaveOut = plain([2, 1], { hidden: "leaveOut" });
    expect(resolve(ask(leaveOut), library).ids).toEqual([1]);
    expect(resolve(ask(plain([2, 1], { hidden: "keep" })), library).ids).toEqual([2, 1]);
    const noRole = { ...library, roles: { name: "title" } };
    expect(resolve(ask(leaveOut), noRole).ids).toEqual([2, 1]);
  });

  it("orders by the sort it is given, or keeps the provider's order", () => {
    expect(resolve(ask(plain([1, 5, 2], { order: "sorted" }), byTitle), library).ids).toEqual([
      2, 5, 1,
    ]);
    expect(resolve(ask(plain([1, 5, 2], { order: "given" }), byTitle), library).ids).toEqual([
      1, 5, 2,
    ]);
  });

  it("dedupes nothing, the added items of one name and group, or one item per key", () => {
    const world = shelves({
      1: { title: "Moon", own: true, shop: "x" },
      2: { title: "moon", own: true, shop: "x" },
      3: { title: "moon", own: false },
      4: { title: "Sun", own: true, shop: "y" },
    });
    const items = [1, 2, 3, 4];
    const run = (dedupe: SourcePolicy["dedupe"]) =>
      resolve(ask(plain(items, { dedupe })), world).ids;
    expect(run("none")).toEqual([1, 2, 3, 4]);
    expect(run("added")).toEqual([1, 3, 4]);
    expect(run({ by: "title" })).toEqual([1, 4]);
  });

  it("counts the total, reports the provider's, or reports none", () => {
    const items = Array.from({ length: 50 }, (_, i) => i + 1);
    const run = (total: SourcePolicy["total"], given: unknown) =>
      resolve(ask(plain(items, { total }, { total: given })), library).total;
    expect(run("counted", 4312)).toBe(50);
    expect(run("given", 4312)).toBe(4312);
    expect(run("given", -1)).toBeUndefined();
    expect(run("given", "4312")).toBeUndefined();
    expect(run("given", 2.5)).toBeUndefined();
    expect(run("none", 4312)).toBeUndefined();
  });

  it("reads past the limit by its slack, within three times the limit, when bounded", () => {
    const items = Array.from({ length: 50 }, (_, i) => i + 1);
    const world = shelves(Object.fromEntries(items.map((id) => [id, {}])));
    const placed = (slack: number, item: number, bounded = true) => {
      const source = plain(items, { order: "given", slack });
      const manual = { sort: { keys: "manual" }, manualOrder: [item], limit: 10, bounded };
      return resolve(ask(source, manual), world).ids[0] === item;
    };
    expect([placed(0, 10), placed(0, 11)]).toEqual([true, false]);
    expect([placed(4, 14), placed(4, 15)]).toEqual([true, false]);
    expect([placed(40, 30), placed(40, 31)]).toEqual([true, false]);
    expect([placed(0, 50, false), placed(40, 50, false)]).toEqual([true, true]);
  });
});

describe("the families", () => {
  const family = (name: string | undefined, limit = 30) => {
    const { slack, ...rest } = choicesOf({ kind: "provided", family: name }, FAMILIES);
    return { ...rest, slack: slack(limit) };
  };
  const PLAIN = {
    membership: "given",
    hidden: "keep",
    order: "sorted",
    condition: "read",
    dedupe: "none",
    total: "none",
    slack: 0,
    failure: "noItems",
  };
  const holding = {
    membership: "libraryIfFiltered",
    hidden: "leaveOutUnlessAsked",
    condition: "skip",
    dedupe: "added",
  };

  it.each([
    [undefined, PLAIN],
    ["album", { ...PLAIN, ...holding, total: "counted" }],
    ["page", { ...PLAIN, ...holding }],
    ["stock", { ...PLAIN, membership: "library" }],
    ["imported", { ...PLAIN, dedupe: "added" }],
    ["ranked", { ...PLAIN, order: "givenIfManual" }],
    ["remote", { ...PLAIN, slack: 15 }],
    ["toString", PLAIN],
    ["undeclared", PLAIN],
  ])("gives the choices of %s", (name, expected) => {
    expect(family(name)).toEqual(expected);
  });

  it("reads a slack that grows with the limit, at least its floor", () => {
    expect([family("remote", 4).slack, family("remote", 25).slack]).toEqual([10, 13]);
    const half = { kind: "provided", policy: { slack: { ofLimit: 0.5 } } };
    expect([choicesOf(half).slack(4), choicesOf(half).slack(25)]).toEqual([2, 13]);
  });

  it("reads no family when the request declares none, or declares them as no record", () => {
    for (const families of [undefined, [], "album"]) {
      const { slack, ...rest } = choicesOf({ kind: "provided", family: "album" }, families);
      expect({ ...rest, slack: slack(30) }).toEqual(PLAIN);
    }
  });

  it("gives a filter source its own row, whatever family it names", () => {
    const filter = { kind: "filter", family: "stock", policy: { membership: "given" } };
    const { slack, ...rest } = choicesOf(filter, FAMILIES);
    expect({ ...rest, slack: slack(30) }).toEqual({
      ...PLAIN,
      membership: "library",
      dedupe: "added",
      total: "counted",
    });
  });
});

describe("the choices that hold on a condition", () => {
  const hidden = shelves({
    1: { title: "a", gone: true },
    2: { title: "b", gone: false },
  });
  const asksForHidden: Condition = { field: "gone", operator: "equals", value: true };

  it("give way to a stated membership", () => {
    const source = plain(
      [9, 1],
      { membership: "given" },
      {
        family: "album",
        childFilter: { match: "all", conditions: [] },
      },
    );
    expect(resolve(ask(source), library).ids).toEqual([9, 1]);
  });

  it("give way to a stated hidden choice", () => {
    const asked = plain(
      [1, 2],
      { hidden: "leaveOut" },
      {
        family: "page",
        childFilter: asksForHidden,
      },
    );
    expect(resolve(ask(asked), hidden).ids).toEqual([]);
    const kept = plain([1, 2], { hidden: "leaveOut" }, { family: "page", keepsHidden: true });
    expect(resolve(ask(kept), hidden).ids).toEqual([2]);
  });

  it("give way to a stated order", () => {
    const source = plain([1, 5, 2], { order: "sorted" }, { family: "ranked" });
    const manual = { sort: { keys: "manual" }, manualBase: { keys: ["manual", "title"] } };
    expect(resolve(ask(source, manual), library).ids).toEqual([2, 5, 1]);
  });

  it("leave a source's own condition unread under a family that skips it, unless stated", () => {
    const own = { condition: moreThan(250) };
    const album = plain([1, 3, 5], { hidden: "keep" }, { family: "album", ...own });
    expect(resolve(ask(album), library).ids).toEqual([1, 3, 5]);
    const read = plain(
      [1, 3, 5],
      { hidden: "keep", condition: "read" },
      { family: "album", ...own },
    );
    expect(resolve(ask(read), library).ids).toEqual([3]);
    const skipped = plain([1, 3, 5], { condition: "skip" }, own);
    expect(resolve(ask(skipped), library).ids).toEqual([1, 3, 5]);
  });

  it("hold the same on a source's own policy as on its family's", () => {
    const stated: SourcePolicy = { membership: "libraryIfFiltered", order: "givenIfManual" };
    const filtered = plain([9, 1], stated, { childFilter: { match: "all", conditions: [] } });
    expect(resolve(ask(filtered), library).ids).toEqual([1]);
    expect(resolve(ask(plain([9, 1], stated)), library).ids).toEqual([9, 1]);
    const manual = { sort: { keys: "manual" }, manualBase: { keys: "manual" } };
    expect(resolve(ask(plain([5, 1, 2], stated), manual), library).ids).toEqual([5, 1, 2]);
    const asked = plain([1, 2], { hidden: "leaveOutUnlessAsked" }, { keepsHidden: true });
    expect(resolve(ask(asked), hidden).ids).toEqual([1, 2]);
  });
});

describe("a key dedupe", () => {
  const dedupe = (rule: KeyDedupe, items: number[], world = library) =>
    resolve(ask(plain(items, { order: "given", dedupe: rule })), world).ids;

  it("keeps one item per key, each at its own place", () => {
    const world = shelves({
      1: { shop: "x", pages: 1 },
      2: { shop: "y", pages: 1 },
      3: { shop: "x", pages: 2 },
      4: { shop: "y", pages: 1 },
      5: { shop: "z", pages: 3 },
    });
    expect(dedupe({ by: "shop" }, [5, 1, 2, 3, 4], world)).toEqual([5, 1, 2]);
    expect(dedupe({ by: ["shop", "pages"] }, [5, 1, 2, 3, 4], world)).toEqual([5, 1, 2, 3]);
  });

  it("folds texts as its flags say, and matches sets by their members", () => {
    const world = shelves({
      1: { title: "Café-Moon" },
      2: { title: "Cafe-Moon" },
      3: { title: "café-moon" },
      4: { tags: ["b", "a"] },
      5: { tags: ["A", "b", "a"] },
      6: { pages: 7 },
      7: { title: "7" },
    });
    expect(dedupe({ by: "title" }, [1, 2, 3], world)).toEqual([1, 2]);
    expect(dedupe({ by: "title", matchCase: true }, [1, 2, 3], world)).toEqual([1, 2, 3]);
    expect(dedupe({ by: "title", matchMarks: false }, [1, 2, 3], world)).toEqual([1]);
    expect(dedupe({ by: "title", matchMarks: false, matchCase: true }, [1, 3], world)).toEqual([1]);
    expect(dedupe({ by: "tags" }, [4, 5], world)).toEqual([4]);
    expect(dedupe({ by: "tags", matchCase: true }, [4, 5], world)).toEqual([4, 5]);
    expect(dedupe({ by: ["pages", "title"] }, [6, 7], world)).toEqual([6, 7]);
  });

  it("never matches values of two kinds", () => {
    const world = snapshotOf({ code: { kind: "string" } }, { 1: { code: 7 }, 2: { code: "7" } });
    expect(dedupe({ by: "code" }, [1, 2], world)).toEqual([1, 2]);
  });

  describe("the item it keeps", () => {
    const world = shelves({
      1: { shop: "x", stock: false },
      2: { shop: "x", stock: true },
      3: { shop: "x", stock: false },
    });
    it.each<[string, KeyDedupe["keep"], number[]]>([
      ["the first", "first", [1]],
      ["the last", "last", [3]],
      ["the first it prefers", { prefer: inStock }, [2]],
      ["the first when it prefers none", { prefer: moreThan(5) }, [1]],
      ["the first for a keep it cannot read", "best" as never, [1]],
    ])("is %s", (_, keep, expected) => {
      expect(dedupe({ by: "shop", keep }, [1, 2, 3], world)).toEqual(expected);
    });
  });

  it("keeps or leaves out unkeyed items", () => {
    const world = shelves({
      1: { title: "a" },
      2: {},
      3: { title: "!!" },
      4: { title: { state: "unknown" } },
      5: { tags: ["", "a"] },
      6: { tags: [] },
      7: { tags: [] },
    });
    const items = [1, 2, 3, 4];
    expect(dedupe({ by: "title", matchMarks: false }, items, world)).toEqual(items);
    expect(dedupe({ by: "title", matchMarks: false, unkeyed: "leaveOut" }, items, world)).toEqual([
      1,
    ]);
    expect(dedupe({ by: "tags", unkeyed: "leaveOut" }, [5], world)).toEqual([]);
    expect(dedupe({ by: "tags" }, [6, 7], world)).toEqual([6, 7]);
    expect(dedupe({ by: "tags", unkeyed: "leaveOut" }, [6, 7], world)).toEqual([]);
  });

  it("dedupes only the items among takes", () => {
    const world = shelves({
      1: { title: "moon", own: true },
      2: { title: "moon", own: false },
      3: { title: "moon", own: true },
      4: { title: "moon", own: false },
    });
    const among: Condition = { field: "own", operator: "equals", value: true };
    expect(dedupe({ by: "title", among }, [1, 2, 3, 4], world)).toEqual([1, 2, 4]);
  });

  it("reads among and prefer through the definitions", () => {
    const definitions: Definitions = {
      filters: { mine: { condition: { field: "stock", operator: "equals", value: true } } },
    };
    const world = shelves({ 1: { shop: "x" }, 2: { shop: "x", stock: true } });
    const rule = { by: "shop", keep: { prefer: { filter: "mine" } }, among: { filter: "mine" } };
    const source = plain([1, 2], { dedupe: rule });
    expect(resolve(ask(source, { definitions }), world).ids).toEqual([1, 2]);
    const preferred = plain([1, 2], {
      dedupe: { by: "shop", keep: { prefer: { filter: "mine" } } },
    });
    expect(resolve(ask(preferred, { definitions }), world).ids).toEqual([2]);
  });

  it("makes a request whose among names an undefined filter type absent", () => {
    const source = plain([1, 2], { dedupe: { by: "shop", among: { filter: "nowhere" } } });
    expect(resolve(ask(source), library)).toMatchObject({
      state: "absent",
      absent: ["condition nowhere"],
    });
    const filter: Source = {
      kind: "filter",
      policy: { dedupe: { by: "shop", keep: { prefer: { filter: "gone" } } } },
    };
    expect(resolve(ask(filter), library).absent).toEqual(["condition gone"]);
  });
});

describe("the added rule beside a key dedupe", () => {
  const world = shelves({
    1: { title: "Moon", own: true },
    2: { title: "moon", own: true },
    3: { title: "Moon", own: true, shop: "x" },
    4: { own: true },
    5: { title: "Moon", own: false },
  });
  const items = [1, 2, 3, 4, 5];

  it("folds the name, reads no group as one group, and leaves out an added item without a name", () => {
    expect(resolve(ask(plain(items, { dedupe: "added" })), world).ids).toEqual([1, 3, 5]);
  });

  it("differs from a key dedupe on the name and the group", () => {
    const keyed = plain(items, { dedupe: { by: ["title", "shop"] } });
    expect(resolve(ask(keyed), world).ids).toEqual([1, 2, 3, 4, 5]);
  });

  it("runs before the request's name dedupe", () => {
    const keyed = plain([5, 1, 3], { dedupe: { by: "shop", unkeyed: "keep" } });
    expect(resolve(ask(keyed, { dedupeByName: true }), world).ids).toEqual([5]);
  });

  it("filters a filter source's hidden items when its policy leaves them out", () => {
    const filter: Source = { kind: "filter", policy: { hidden: "leaveOut", total: "none" } };
    const got = resolve(ask(filter, byTitle), library);
    expect(got.ids).toEqual([5, 3, 1]);
    expect(got.total).toBeUndefined();
  });
});
