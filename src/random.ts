// A random order that is a function of its seed, the view and the set of items, so the same inputs
// always give the same shuffle.
import type { ItemId } from "./types";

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

export function seededShuffle(ids: readonly ItemId[], seed: number, viewId: string): ItemId[] {
  const out = [...ids].sort((a, b) => a - b);
  const next = generator(hash(`${viewId}\u0000${out.join(",")}`, hash(String(seed))));
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(next() * (i + 1));
    [out[i], out[j]] = [out[j] as ItemId, out[i] as ItemId];
  }
  return out;
}

/** A short text that changes whenever the value's JSON does. */
export function revisionOf(value: unknown): string {
  return hash(JSON.stringify(value)).toString(16).padStart(8, "0");
}
