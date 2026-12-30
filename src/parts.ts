// Work done in parts: a generator that stops once a part holds as many items as the room allows,
// and the same work done at once when there is no room.

/** Work that stops after each part and gives its result when it ends. */
export type Parts<T> = Generator<void, T, void>;

/** How many items a part reads, and how many the current part has read. */
export interface Room {
  readonly size: number;
  used: number;
}

export const roomOf = (size: number): Room => ({ size: Math.max(1, Math.floor(size)), used: 0 });

// Counts the items read and ends the part once it holds the room's size.
function* spend(room: Room | undefined, read: number): Parts<void> {
  if (!room) return;
  room.used += read;
  if (room.used < room.size) return;
  room.used = 0;
  yield;
}

/** What work in parts checks between parts to know it should end: an `AbortSignal` will do. */
export interface Signal {
  readonly aborted: boolean;
  readonly reason: unknown;
}

const endIf = (signal: Signal) => {
  if (signal.aborted) throw signal.reason;
};

/** The same work, ended before its next part once the signal is aborted. */
export function* untilAborted<T>(parts: Parts<T>, signal: Signal | undefined): Parts<T> {
  if (!signal) return yield* parts;
  for (;;) {
    endIf(signal);
    const next = parts.next();
    if (next.done) return next.value;
    yield;
  }
}

/** The result of work in parts, done at once. */
export function whole<T>(parts: Parts<T>): T {
  for (;;) {
    const next = parts.next();
    if (next.done) return next.value;
  }
}

/** Each item in order, a part at a time. */
export function* eachIn<T>(
  items: readonly T[],
  room: Room | undefined,
  visit: (item: T) => void,
): Parts<void> {
  const size = room?.size ?? items.length;
  for (let from = 0; from < items.length; from += size) {
    const to = Math.min(items.length, from + size);
    for (let at = from; at < to; at++) visit(items[at] as T);
    yield* spend(room, to - from);
  }
}

/** The items that keep holds for, in order, read a part at a time. */
export function* keptIn<T>(
  items: readonly T[],
  room: Room | undefined,
  keep: (item: T) => boolean,
): Parts<T[]> {
  const out: T[] = [];
  yield* eachIn(items, room, (item) => {
    if (keep(item)) out.push(item);
  });
  return out;
}

// Two sorted lists as one, the first list's item ahead on a tie, so the order stays stable.
function* merged<T>(
  a: readonly T[],
  b: readonly T[],
  compare: (x: T, y: T) => number,
  room: Room,
): Parts<T[]> {
  const out: T[] = [];
  let j = 0;
  yield* eachIn(a, room, (x) => {
    while (j < b.length && compare(x, b[j] as T) > 0) out.push(b[j++] as T);
    out.push(x);
  });
  for (; j < b.length; j++) out.push(b[j] as T);
  return out;
}

function* mergedPairs<T>(
  groups: readonly T[][],
  compare: (x: T, y: T) => number,
  room: Room,
): Parts<T[][]> {
  const out: T[][] = [];
  for (let i = 0; i < groups.length; i += 2) {
    out.push(yield* merged(groups[i] as T[], groups[i + 1] ?? [], compare, room));
  }
  return out;
}

/**
 * The items in a stable order of the compare: each part of the room's size sorted, then the parts
 * merged. For a compare that orders consistently it is the order `Array.prototype.sort` gives.
 */
export function* sortedIn<T>(
  items: readonly T[],
  compare: (x: T, y: T) => number,
  room: Room | undefined,
): Parts<T[]> {
  if (!room) return [...items].sort(compare);
  let groups: T[][] = [];
  let group: T[] = [];
  yield* eachIn(items, room, (item) => {
    group.push(item);
    if (group.length < room.size) return;
    groups.push(group.sort(compare));
    group = [];
  });
  if (group.length) groups.push(group.sort(compare));
  while (groups.length > 1) groups = yield* mergedPairs(groups, compare, room);
  return groups[0] ?? [];
}
