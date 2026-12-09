// Times every scenario at every size against the built package and prints the medians. It keeps
// nothing: a baseline is whatever the reader saves of this output.
//
//   pnpm run perf            every size
//   pnpm run perf 100 1500   only these sizes
import { performance } from "node:perf_hooks";
import { type Engine, SIZES, scenarios, worldOf } from "./scenarios.ts";

const engine: Engine = await import(new URL("../dist/index.js", import.meta.url).href);

// Fewer runs for a larger world, never under three.
const runsFor = (size: number): number => Math.max(3, Math.min(200, Math.round(20_000 / size)));

function median(times: readonly number[]): number {
  const sorted = [...times].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] as number;
}

// The first run is left out: it pays for what the runtime compiles.
function timed(run: () => number, runs: number): number {
  run();
  const times = Array.from({ length: runs }, () => {
    const start = performance.now();
    run();
    return performance.now() - start;
  });
  return median(times);
}

const asked = process.argv
  .slice(2)
  .map(Number)
  .filter((size) => size > 0);

for (const size of asked.length > 0 ? asked : SIZES) {
  const world = worldOf(size);
  const runs = runsFor(size);
  console.log(`\n${size} items, median of ${runs} runs`);
  for (const { name, run } of scenarios) {
    const ms = timed(() => run(engine, world), runs);
    console.log(`  ${name.padEnd(46)} ${ms.toFixed(3).padStart(10)} ms`);
  }
}
