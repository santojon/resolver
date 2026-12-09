// Ids of either kind: a snapshot of text ids reads as its twin of number ids does, and the random
// order and the revision are worked out for both.
import { describe, expect, it } from "vitest";
import {
  absentIn,
  type CompositeChild,
  type Condition,
  dedupeAdded,
  evaluate,
  nextChange,
  passing,
  placeManually,
  type Request,
  type Result,
  resolve,
  type Snapshot,
  type Source,
  sortIds,
} from "../src";
import { invented, requestFor, world } from "./items";
import { noon } from "./snapshot";
import type { Family } from "./families";

// A text that sorts apart from the number, so nothing leans on the two orders agreeing.
const text = (id: number): string => `item-${id}`;

const numbers = world(
  {
    1: { "item.name": "delta", "item.playtime": 40 },
    2: { "item.name": "alpha", "item.hidden": true },
    3: { "item.name": "charlie", "item.added": true, "item.group": "a" },
    4: { "item.name": "charlie", "item.added": true, "item.group": "a" },
    5: { "item.name": "bravo", "item.playtime": 300 },
    9: { "item.added": true },
    10: { "item.name": "echo", "item.playtime": { state: "loading" } },
  },
  { "item.genres": { kind: "set" } },
);

function textCells(cells: Snapshot["cells"]): Snapshot<string>["cells"] {
  const out = new Map<string, Map<string, { state: never }>>();
  for (const [field, column] of cells) {
    out.set(field, new Map([...column].map(([id, cell]) => [text(id), cell as never])));
  }
  return out;
}

const texts: Snapshot<string> = {
  ...numbers,
  items: numbers.items.map(text),
  cells: textCells(numbers.cells),
};

const textList = (ids: readonly number[] | undefined) => ids?.map(text);

function textChild(child: CompositeChild): CompositeChild<string> {
  const { placed, source, ...rest } = child;
  const out = { ...rest, source: textSource(source) };
  return placed ? { ...out, placed: placed.map(text) } : out;
}

function textSource(source: Source): Source<string> {
  if (source.kind === "filter") return source;
  if (source.kind === "composite") return { ...source, children: source.children.map(textChild) };
  const { items, ...rest } = source;
  return items ? { ...rest, items: items.map(text) } : rest;
}

function textRequest(request: Request): Request<string> {
  const { source, manualOrder, pinned, hidden, orders, ...rest } = request;
  const lists = Object.entries({ manualOrder, pinned, hidden }).filter(
    ([, ids]) => ids !== undefined,
  );
  const byKey = orders && Object.entries(orders).map(([key, ids]) => [key, ids.map(text)]);
  return {
    ...rest,
    source: textSource(source),
    ...Object.fromEntries(lists.map(([name, ids]) => [name, textList(ids)])),
    ...(byKey ? { orders: Object.fromEntries(byKey) } : {}),
  };
}

const answer = <Id extends number | string>(result: Result<Id>) => ({
  ids: result.ids,
  total: result.total,
  state: result.state,
  absent: result.absent,
  from: [...result.from],
  children: result.children,
});

const asTexts = (result: Result) => ({
  ...answer(result),
  ids: result.ids.map(text),
  from: [...result.from].map(([id, child]) => [text(id), child]),
});

const provided = (family: Family) =>
  ({ kind: "provided", id: family, family, items: [10, 5, 4, 3, 2, 1, 9, 404] }) as const;

const requests: [string, Request][] = [
  ["a filter with a sort and a limit", requestFor({ kind: "filter" }, { limit: 3 })],
  [
    "a filter of a type read through its definition",
    requestFor({ kind: "filter", condition: { filter: "shortGame", options: { hours: 1 } } }),
  ],
  ["an album with hidden and added items", requestFor(provided("album"))],
  ["a page under the name dedupe", requestFor(provided("page"), { dedupeByName: true })],
  ["a list that holds an id outside the library", requestFor(provided("stock"))],
  ["an imported source", requestFor(provided("imported"), { hidden: [5] })],
  [
    "a ranked source in its own order",
    requestFor(provided("ranked"), { sort: { keys: "manual" } }),
  ],
  ["a remote source", requestFor(provided("remote"), { limit: 2 })],
  [
    "a provider's order",
    requestFor(provided("stock"), { sort: { keys: "rank" }, orders: { rank: [3, 1, 10] } }),
  ],
  [
    "a manual view with items placed and hidden",
    requestFor(provided("stock"), {
      sort: { keys: "manual" },
      manualOrder: [5, 404, 1],
      hidden: [10],
    }),
  ],
  [
    "a union of own picks with placed items",
    requestFor({
      kind: "composite",
      combine: "union",
      children: [
        { source: provided("stock"), sort: { keys: "manual" }, placed: [1, 3], limit: 2 },
        { source: { kind: "filter" }, sort: { keys: "longest" }, limit: 2 },
      ],
    }),
  ],
  [
    "an intersection with a child filter",
    requestFor({
      kind: "composite",
      combine: "intersection",
      children: [{ source: provided("stock") }, { source: { kind: "filter" } }],
      childFilter: { field: "item.playtime", operator: "isKnown" },
    }),
  ],
  ["a source no provider holds", requestFor({ kind: "provided", id: "gone", family: "stock" })],
];

describe("a snapshot of text ids", () => {
  it.each(requests)("resolves %s as its twin of number ids does", (_, request) => {
    expect(answer(resolve(textRequest(request), texts))).toEqual(
      asTexts(resolve(request, numbers)),
    );
    expect(absentIn(textRequest(request), texts)).toEqual(absentIn(request, numbers));
  });

  it("answers conditions, orders and manual places with ids of its kind", () => {
    const short: Condition = { field: "item.playtime", operator: "lessThan", value: 100 };
    const hour: Condition = { clock: "hour", operator: "isAnyOf", value: [13] };
    expect(evaluate(short, "item-1", texts, noon)).toBe(true);
    expect(evaluate(short, "item-10", texts, noon)).toBeUndefined();
    expect(passing(short, texts.items, texts, noon)).toEqual(["item-1"]);
    expect(nextChange(hour, "item-1", texts, noon)).toBe(noon.now + 3_600_000);
    const ctx = { snapshot: texts, definitions: invented, seed: 7, viewId: "row" };
    expect(sortIds(texts.items, { keys: "byName" }, ctx)).toEqual(
      ["9", "2", "5", "3", "4", "1", "10"].map((id) => `item-${id}`),
    );
    expect(placeManually(["b", "a"], ["c", "a"])).toEqual(["a", "b", "c"]);
    expect(dedupeAdded(texts.items, texts)).toEqual(
      ["1", "2", "3", "5", "10"].map((id) => `item-${id}`),
    );
  });

  it("refuses ids of the other kind in one call, by type", () => {
    const request = requestFor(provided("stock"));
    // @ts-expect-error a request of number ids over a snapshot of text ids
    expect(absentIn(request, texts)).toEqual([]);
    // @ts-expect-error a number item over a snapshot of text ids
    expect(evaluate({ field: "item.name", operator: "isKnown" }, 1, texts, noon)).toBe(false);
    const ctx = { snapshot: texts, seed: 0, viewId: "" };
    // @ts-expect-error number ids ordered with a snapshot of text ids
    expect(sortIds([1], { keys: "item.name" }, ctx)).toEqual([1]);
    // @ts-expect-error a number placed among text ids
    expect(placeManually(["a"], [1])).toEqual(["a", 1]);
    // @ts-expect-error a number hidden in a request of text ids
    const mixed: Request<string> = { ...textRequest(request), hidden: [1] };
    const result: Result<string> = resolve(textRequest(request), texts);
    expect(result.ids.every((id) => typeof id === "string")).toBe(true);
    expect(mixed.hidden).toEqual([1]);
  });
});

describe("the random order of text ids", () => {
  const ids = [1, 2, 3, 4, 5, 6, 7, 8].map((id) => `t-${id}`);
  const shuffled = (given: readonly string[], seed = 7, viewId = "row") =>
    sortIds(given, { keys: "random" }, { snapshot: { ...texts, items: given }, seed, viewId });

  it("is the pinned one for a seed, a view and a set of items", () => {
    expect(shuffled(ids)).toEqual(["t-2", "t-4", "t-6", "t-7", "t-3", "t-5", "t-8", "t-1"]);
    expect(shuffled([...ids].reverse())).toEqual(shuffled(ids));
  });

  it("puts texts in code-unit order before the shuffle", () => {
    const given = ["b", "a", "B", "é", "10", "9"];
    expect(shuffled(given)).toEqual(["é", "a", "9", "b", "10", "B"]);
    expect(shuffled([...given].sort())).toEqual(shuffled(given));
  });

  it("keeps apart two sets whose ids would join into one line", () => {
    expect(shuffled(["a,b", "c"], 0, "")).toEqual(["c", "a,b"]);
    expect(shuffled(["a", "b", "c"], 0, "")).toEqual(["c", "b", "a"]);
  });

  it("writes the numbers of a list of both kinds apart from their texts", () => {
    const both = ["b", 2, "a", 10, 1] as unknown as string[];
    expect(shuffled(both)).toEqual([1, "b", 2, 10, "a"]);
    expect(shuffled(["b", "2", "a", "10", "1"])).toEqual(["b", "1", "a", "10", "2"]);
  });
});

describe("the revision of text ids", () => {
  it("is the pinned hash of the ids, the state and the total", () => {
    const list = { kind: "provided", id: "l", family: "stock", items: [3, 1] } as const;
    const shown = resolve(textRequest(requestFor(list)), texts);
    expect(shown.ids).toEqual(["item-3", "item-1"]);
    expect(shown.revision).toBe("ead9e8d9");
    expect(resolve(requestFor(list), numbers).revision).toBe("6067f0c3");
  });
});
