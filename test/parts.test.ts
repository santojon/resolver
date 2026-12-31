import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import * as api from "../src";
import {
  createEngine,
  type OperatorDescriptor,
  type Request,
  resolve,
  resolveGradually,
} from "../src";
import { roomOf, sortedIn, whole } from "../src/parts";
import { request, snapshot } from "./arbitraries";
import { judge } from "./conformance-runner";
import { byName, listOf, requestFor, world } from "./items";

// Every part a resolution is read in, the result last.
function partsOf(parts: Generator<void, unknown, void>) {
  let count = 0;
  for (let next = parts.next(); ; next = parts.next(), count++) {
    if (next.done) return { count, value: next.value };
  }
}

const library = (count: number) =>
  world(
    Object.fromEntries(
      Array.from({ length: count }, (_, i) => [
        i + 1,
        { "item.name": `Title ${(i * 7919) % count}`, "item.playtime": (i * 31) % 97 },
      ]),
    ),
  );

const longest: Request = requestFor(
  {
    kind: "filter",
    condition: { field: "item.playtime", operator: "greaterThan", value: 10 },
    sort: { keys: "longest" },
  },
  { limit: 50 },
);

describe("a resolution read in parts", () => {
  it("gives what the whole resolution gives, whatever the size of the parts", () => {
    fc.assert(
      fc.property(request, snapshot, fc.integer({ min: 1, max: 4 }), (written, over, size) => {
        const asked = written as unknown as Request;
        const inParts = () => whole(resolveGradually(asked, over, { size }));
        let expected: unknown;
        try {
          expected = resolve(asked, over);
        } catch {
          expect(inParts).toThrow();
          return;
        }
        expect(inParts()).toEqual(expected);
      }),
    );
  });

  it("reads a large library in about as many parts as its size asks", () => {
    const items = library(2_000);
    const { count, value } = partsOf(resolveGradually(longest, items, { size: 250 }));
    expect(value).toEqual(resolve(longest, items));
    expect(count).toBeGreaterThanOrEqual(8);
    expect(partsOf(resolveGradually(longest, items)).count).toBeLessThan(count);
  });

  it("orders by a composite's sort and dedupes the added items in parts too", () => {
    const items = library(600);
    const asked = requestFor(
      {
        kind: "composite",
        combine: "union",
        children: [{ source: listOf([5, 3, 9, 1]) }, { source: { kind: "filter" } }],
      },
      { sort: byName, limit: 600 },
    );
    expect(whole(resolveGradually(asked, items, { size: 7 }))).toEqual(resolve(asked, items));
  });

  it("reads through an engine's own operators in every part", () => {
    const tens: OperatorDescriptor = {
      name: "sameTen",
      types: ["duration"],
      operand: "number",
      summary: "Passes a value of the same ten as the operand.",
      examples: [{ have: 12, want: 15, gives: true }],
      test: (have: number, want: number) => Math.floor(have / 10) === Math.floor(want / 10),
    };
    const { engine } = createEngine({ operators: [tens] });
    const items = library(300);
    const asked = requestFor({
      kind: "filter",
      condition: { field: "item.playtime", operator: "sameTen", value: 42 },
    });
    const parts = engine?.resolveGradually(asked, items, { size: 10 });
    const { count, value } = partsOf(parts as Generator<void, unknown, void>);
    expect(count).toBeGreaterThan(1);
    expect(value).toEqual(engine?.resolve(asked, items));
  });
});

describe("a resolution read in parts, given a signal", () => {
  const items = library(2_000);
  const stop = new Error("closed");

  it("reads nothing once the signal is aborted before it starts", () => {
    const controller = new AbortController();
    controller.abort(stop);
    const parts = resolveGradually(longest, items, { size: 250, signal: controller.signal });
    expect(() => parts.next()).toThrow(stop);
    expect(parts.next()).toEqual({ done: true, value: undefined });
  });

  it("ends at the next part once the signal is aborted between parts", () => {
    const controller = new AbortController();
    const parts = resolveGradually(longest, items, { size: 250, signal: controller.signal });
    expect(parts.next().done).toBe(false);
    expect(parts.next().done).toBe(false);
    controller.abort(stop);
    expect(() => parts.next()).toThrow(stop);
    expect(parts.next()).toEqual({ done: true, value: undefined });
  });

  it("keeps the result when the signal is aborted after the last part", () => {
    const controller = new AbortController();
    const parts = resolveGradually(longest, items, { size: 250, signal: controller.signal });
    const { value } = partsOf(parts);
    controller.abort(stop);
    expect(value).toEqual(resolve(longest, items));
    expect(parts.next()).toEqual({ done: true, value: undefined });
  });

  it("gives what the whole resolution gives when the signal is never aborted", () => {
    const { signal } = new AbortController();
    expect(whole(resolveGradually(longest, items, { size: 250, signal }))).toEqual(
      resolve(longest, items),
    );
  });

  it("ends an engine's resolution the same way", () => {
    const controller = new AbortController();
    const { engine } = createEngine();
    const parts = engine?.resolveGradually(longest, items, {
      size: 250,
      signal: controller.signal,
    });
    expect(parts?.next().done).toBe(false);
    controller.abort(stop);
    expect(() => parts?.next()).toThrow(stop);
  });
});

describe("sorting in parts", () => {
  it("is the stable order of a whole sort", () => {
    fc.assert(
      fc.property(
        fc.array(fc.integer({ min: 0, max: 5 }), { maxLength: 60 }),
        fc.integer({ min: 1, max: 9 }),
        (keys, size) => {
          const items = keys.map((key, at) => ({ key, at }));
          const compare = (x: { key: number }, y: { key: number }) => x.key - y.key;
          const sorted = whole(sortedIn(items, compare, roomOf(size)));
          expect(sorted).toEqual([...items].sort(compare));
        },
      ),
    );
  });
});

// The fixtures once more, each resolution read one item at a time.
describe("the conformance fixtures, read in parts", () => {
  judge({
    ...api,
    resolve: ((asked, over) =>
      whole(resolveGradually(asked, over, { size: 1 }))) as typeof api.resolve,
  });
});
