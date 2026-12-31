import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { authoring, type Request, type Schema } from "../src";
import { noon } from "./snapshot";

const schema = {
  fields: {
    pages: { kind: "number" },
    finished: { kind: "boolean" },
    bought: { kind: "date" },
  },
} as const satisfies Schema;
const q = authoring(schema);

// Every member of a request, each with a value of its own.
const FULL: Request = {
  source: q.library(q.field("pages", "lessThan", 300)),
  limit: 10,
  sort: q.sort(q.reversed("bought")),
  manualOrder: [3, 1],
  manualBase: q.sort("pages"),
  pinned: [3],
  hidden: [2],
  dedupeByName: true,
  unnamedPrefix: "Untitled",
  viewId: "short-reads",
  seed: 1,
  clock: noon,
  orders: { played: [1, 2] },
  definitions: { filters: {} },
  families: { kept: { membership: "library" } },
  nameSort: q.sort("title"),
  collation: { locale: "en" },
  bounded: true,
};

type Setter = (value: unknown) => Built;
type Built = Record<string, Setter> & { request: () => Request };

function built(members: readonly (readonly [string, unknown])[]): Request {
  let at = q.view(FULL.viewId) as unknown as Built;
  for (const [key, value] of members) at = (at[key] as Setter)(value);
  return at.request();
}

describe("the view builder", () => {
  it("gives what request gives for the same members, set in any order", () => {
    const members = Object.entries(FULL).filter(([key]) => key !== "viewId");
    fc.assert(
      fc.property(fc.shuffledSubarray(members), (order) => {
        const same = { viewId: FULL.viewId, ...Object.fromEntries(order) } as Request;
        expect(built(order)).toEqual(q.request(same));
      }),
    );
    expect(built(members)).toEqual(FULL);
    fc.assert(
      fc.property(fc.shuffledSubarray(members, { minLength: members.length }), (order) => {
        expect(built(order)).toEqual(FULL);
      }),
    );
  });

  it("keeps the later value of a member set twice, and leaves one set as undefined out", () => {
    const request = q
      .view("v")
      .source(q.library())
      .limit(5)
      .limit(7)
      .seed(1)
      .clock(noon)
      .sort(undefined)
      .request();
    expect(request).toEqual({
      viewId: "v",
      source: { kind: "filter" },
      limit: 7,
      seed: 1,
      clock: noon,
    });
  });

  it("leaves a builder and the requests it gave as they were when another is made from it", () => {
    const base = q.view("v").source(q.library()).seed(1).clock(noon);
    const ten = base.limit(10);
    const five = base.limit(5);
    const first = ten.request();
    const kept = structuredClone(first);
    ten.sort(q.sort("pages")).hidden([1]);
    expect([ten.request(), five.request()]).toEqual([{ ...kept }, { ...kept, limit: 5 }]);
    expect(first).toEqual(kept);
    expect(ten.request()).not.toBe(first);
  });

  it("asks for the source, the limit, the seed and the clock before it gives a request", () => {
    const partial = q.view("v").limit(1).seed(1);
    // @ts-expect-error: no source and no clock yet
    expect(() => partial.request()).not.toThrow();
    // @ts-expect-error: no clock yet
    partial.source(q.library()).request();
    expect(partial.source(q.library()).clock(noon).request()).toMatchObject({ limit: 1 });
  });

  it("builds the short reads not finished, newest first", () => {
    const unfinished = q.not(q.field("finished", "equals", true));
    const shortReads = q
      .view("short-reads")
      .source(q.library(q.all(q.field("pages", "lessThan", 300), unfinished)))
      .sort(q.sort(q.reversed("bought")))
      .limit(10)
      .seed(1)
      .clock({ now: 0, offsetMinutes: -180 })
      .request();
    expect(shortReads).toEqual({
      viewId: "short-reads",
      source: {
        kind: "filter",
        condition: {
          match: "all",
          conditions: [
            { field: "pages", operator: "lessThan", value: 300 },
            { field: "finished", operator: "equals", value: true, negate: true },
          ],
        },
      },
      sort: { keys: "bought", reverse: true },
      limit: 10,
      seed: 1,
      clock: { now: 0, offsetMinutes: -180 },
    });
  });
});
