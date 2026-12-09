import { describe, expect, it } from "vitest";
import {
  absentIn,
  type Condition,
  type Definitions,
  dedupeAdded,
  evaluate,
  expandCondition,
  nextChange,
  passing,
  placeManually,
  type Request,
  resolve,
  sortIds,
} from "../src";
import { noon, snapshotOf } from "./snapshot";

const members = (value: object): unknown[] =>
  value instanceof Map ? [...value.values()] : Object.values(value);

function frozen<T>(value: T): T {
  if (value === null || typeof value !== "object" || Object.isFrozen(value)) return value;
  Object.freeze(value);
  members(value).forEach(frozen);
  return value;
}

const definitions: Definitions = {
  filters: {
    short: {
      condition: { field: "pages", operator: "lessThan", value: { option: "max", default: 250 } },
      joined: true,
    },
  },
  sorts: { longest: { parts: [{ field: "pages", descending: true, unknownAs: 0 }] } },
};
const evenings: Condition = { clock: "hour", operator: "within", value: [18, 24] };
const request: Request = {
  source: {
    kind: "composite",
    combine: "union",
    childFilter: {
      match: "any",
      conditions: [{ filter: "short", options: { max: 500 } }, evenings],
    },
    joinedFilter: { filter: "short", negate: true },
    children: [
      { source: { kind: "filter", sort: { keys: "longest" } }, limit: 3 },
      {
        source: { kind: "provided", id: "shelf", family: "album", items: [4, 2, 2, 1] },
        sort: { keys: "manual" },
        placed: [2],
      },
    ],
  },
  limit: 3,
  sort: { keys: "manual" },
  manualOrder: [3, 1],
  manualBase: { keys: ["rank", "title"], reverse: [true, false] },
  hidden: [5],
  dedupeByName: true,
  viewId: "row",
  seed: 7,
  clock: noon,
  orders: { rank: [2, 3] },
  definitions,
  nameSort: { keys: "title" },
};

describe("the engine", () => {
  const build = () =>
    snapshotOf(
      {
        title: { kind: "string" },
        pages: { kind: "number" },
        gone: { kind: "boolean" },
        own: { kind: "boolean" },
      },
      {
        1: { title: "delta", pages: 100, own: true },
        2: { title: "alpha", pages: 400 },
        3: { title: "charlie", pages: 300, gone: true },
        4: { title: "bravo", pages: { state: "loading" } },
        5: { title: "alpha", pages: 200 },
      },
      { name: "title", hidden: "gone", added: "own" },
    );
  const snapshot = frozen(build());
  frozen(request);

  it("gives equal results for equal arguments", () => {
    const first = resolve(request, snapshot);
    expect(first.state).toBe("ready");
    expect(resolve(request, snapshot)).toEqual(first);
    expect(resolve(structuredClone(request), build())).toEqual(first);
  });

  it("writes to none of its arguments", () => {
    const ids = frozen([5, 3, 1, 2, 4]);
    const sorting = frozen({
      snapshot,
      definitions,
      orders: request.orders,
      seed: 7,
      viewId: "row",
    });
    const childFilter = (request.source as { childFilter: Condition }).childFilter;
    absentIn(request, snapshot);
    sortIds(ids, request.manualBase, sorting);
    sortIds(ids, { keys: "random" }, sorting);
    placeManually(ids, request.manualOrder, new Set(request.hidden));
    dedupeAdded(ids, snapshot);
    passing(expandCondition(childFilter, definitions, noon), ids, snapshot, noon);
    evaluate(childFilter, 1, snapshot, noon);
    nextChange(childFilter, 1, snapshot, noon);
    expect(snapshot).toEqual(build());
  });
});
