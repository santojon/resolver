// A random order that is a function of its seed, the view and the set of items, so the same inputs
// always give the same shuffle.
import type { AnyId } from "./snapshot-types";

function hash(text: string, start = 0x811c9dc5): number {
  let h = start;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h;
}

// Each call advances the state and gives a number in [0, 1).
function generator(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x9e3779b9) >>> 0;
    let z = state;
    z = Math.imul(z ^ (z >>> 16), 0x85ebca6b) >>> 0;
    z = Math.imul(z ^ (z >>> 13), 0xc2b2ae35) >>> 0;
    return ((z ^ (z >>> 16)) >>> 0) / 4_294_967_296;
  };
}

/** Numbers by value and texts by code unit. */
export const ascending = (a: AnyId, b: AnyId): number => (a < b ? -1 : a > b ? 1 : 0);

// A text enters as its JSON text, so the ids `a,b` and the ids `a` and `b` never hash alike.
const written = (id: AnyId): string => (typeof id === "string" ? JSON.stringify(id) : String(id));

const isNumber = (id: AnyId): id is number => typeof id === "number";
const byValue = (a: AnyId, b: AnyId): number => (a as number) - (b as number);

export function seededShuffle<Id extends AnyId>(
  ids: readonly Id[],
  seed: number,
  viewId: string,
): Id[] {
  const numeric = ids.every(isNumber);
  const out = [...ids].sort(numeric ? byValue : ascending);
  const line = numeric ? out.join(",") : out.map(written).join(",");
  const next = generator(hash(`${viewId}\u0000${line}`, hash(String(seed))));
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(next() * (i + 1));
    [out[i], out[j]] = [out[j] as Id, out[i] as Id];
  }
  return out;
}

/** A short text that changes whenever the value's JSON does. */
export function revisionOf(value: unknown): string {
  return hash(JSON.stringify(value)).toString(16).padStart(8, "0");
}
