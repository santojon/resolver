// The timing scenarios, run small: they must keep working, whatever time they take.
import { describe, expect, it } from "vitest";
import * as engine from "../src";
import { SIZES, scenarios, worldOf } from "../perf/scenarios";

describe("the timing scenarios", () => {
  it.each(scenarios)("$name gives the same answer for the same world", ({ run }) => {
    const answer = run(engine, worldOf(400));
    expect(answer).toBeGreaterThan(0);
    expect(run(engine, worldOf(400))).toBe(answer);
  });

  it("have a name each", () => {
    expect(new Set(scenarios.map(({ name }) => name)).size).toBe(scenarios.length);
  });

  it("come in four sizes, the largest a hundred thousand items", () => {
    expect(SIZES).toEqual([100, 1_500, 10_000, 100_000]);
  });
});

describe("a scenario world", () => {
  it("is the same for the same seed and another for another", () => {
    const cells = (seed: number) => [...(worldOf(50, seed).cells.get("size")?.values() ?? [])];
    expect(cells(1)).toEqual(cells(1));
    expect(cells(1)).not.toEqual(cells(2));
  });

  it("holds every item, with cells that have not arrived among the known ones", () => {
    const world = worldOf(400);
    const scores = [...(world.cells.get("score")?.values() ?? [])];
    expect(world.items).toHaveLength(400);
    expect(scores.some((cell) => cell.state === "loading")).toBe(true);
    expect(scores.some((cell) => cell.state === "known")).toBe(true);
  });
});
