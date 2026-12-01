// Sorting item ids: keys a definition gives, field keys, order providers' answers, a seeded random
// order and the manual order. Equal keys keep their incoming order.
import { knownValue } from "./cells";
import { evaluate } from "./conditions";
import { definitionCondition } from "./definitions";
import { seededShuffle } from "./random";
import type { ItemId, Clock, Definitions, FieldType, Snapshot, Sort, SortPart } from "./types";

type Compare = (a: ItemId, b: ItemId) => number;
type Key = number | string | undefined;

/** What a sort reads: the snapshot, the definitions, the providers' orders and the random seed. */
export interface SortContext {
  readonly snapshot: Snapshot;
  readonly definitions?: Definitions;
  readonly orders?: Readonly<Record<string, readonly ItemId[]>>;
  /** The order the manual key alone stands on. */
  readonly nameSort?: Sort;
  readonly seed: number;
  readonly viewId: string;
  readonly clock?: Clock;
}

const ORDER_ONLY = new Set(["manual", "random", "source_order"]);
const EPOCH: Clock = { now: 0, offsetMinutes: 0 };

const compareKeys = (x: Key, y: Key): number => {
  if (x === undefined || y === undefined) return x === y ? 0 : x === undefined ? 1 : -1;
  if (typeof x === "string" && typeof y === "string") return x.localeCompare(y);
  return x < y ? -1 : x > y ? 1 : 0;
};

function keyOf(type: FieldType | undefined, value: unknown): Key {
  if (value === undefined) return undefined;
  if (type?.kind === "enum") return type.values.indexOf(String(value));
  if (Array.isArray(value)) return value.length;
  if (typeof value === "boolean") return value ? 1 : 0;
  return typeof value === "number" || typeof value === "string" ? value : undefined;
}

function partCompare(part: SortPart, ctx: SortContext): Compare {
  const { snapshot: s } = ctx;
  const sign = part.descending ? -1 : 1;
  if ("condition" in part) {
    const clock = ctx.clock ?? EPOCH;
    const condition = definitionCondition(part.condition, clock);
    const passes = (item: ItemId) =>
      condition && evaluate(condition, item, s, clock) === true ? 1 : 0;
    return (a, b) => sign * (passes(a) - passes(b));
  }
  const type = s.fields[part.field];
  const key = (item: ItemId) => keyOf(type, knownValue(s, item, part.field) ?? part.unknownAs);
  return (a, b) => {
    const [x, y] = [key(a), key(b)];
    // The items with no value stay last in the part's own direction.
    if (x === undefined || y === undefined) return compareKeys(x, y);
    return sign * compareKeys(x, y);
  };
}

function definedCompare(key: string, ctx: SortContext): Compare | undefined {
  const parts = ctx.definitions?.sorts?.[key]?.parts;
  if (!parts) return undefined;
  const compares = parts.map((part) => partCompare(part, ctx));
  return (a, b) => {
    for (const compare of compares) {
      const r = compare(a, b);
      if (r !== 0) return r;
    }
    return 0;
  };
}

// A field's known values in order, the items without one last in both directions.
function fieldCompare(type: FieldType, field: string, reversed: boolean, s: Snapshot): Compare {
  return (a, b) => {
    const [x, y] = [keyOf(type, knownValue(s, a, field)), keyOf(type, knownValue(s, b, field))];
    if (x === undefined || y === undefined) return compareKeys(x, y);
    return (reversed ? -1 : 1) * compareKeys(x, y);
  };
}

function providerCompare(order: readonly ItemId[], reversed: boolean): Compare {
  const place = new Map(order.map((id, i) => [id, i] as const));
  const at = (item: ItemId) => place.get(item) ?? Number.MAX_SAFE_INTEGER;
  return (a, b) => (reversed ? -1 : 1) * (at(a) - at(b));
}

/** Whether a sort key is held: defined, one of every source's orders, a field or a provider's. */
export function holdsSortKey(
  key: string,
  ctx: Pick<SortContext, "snapshot" | "orders" | "definitions">,
): boolean {
  return (
    !!ctx.definitions?.sorts?.[key] ||
    ORDER_ONLY.has(key) ||
    key in ctx.snapshot.fields ||
    !!ctx.orders?.[key]
  );
}

const keysOf = (sort: Sort): string[] =>
  (Array.isArray(sort.keys) ? sort.keys : [sort.keys]).filter(
    (k) => typeof k === "string" && k !== "",
  );
const reverseAt = (sort: Sort, i: number): boolean =>
  Array.isArray(sort.reverse) ? sort.reverse[i] === true : sort.reverse === true;

/** The comparator of one key in a chain; manual, random and `source_order` have none. */
function comparator(key: string, reversed: boolean, ctx: SortContext): Compare | undefined {
  if (ORDER_ONLY.has(key)) return undefined;
  const defined = definedCompare(key, ctx);
  if (defined) return reversed ? (a, b) => -defined(a, b) : defined;
  const type = ctx.snapshot.fields[key];
  if (type) return fieldCompare(type, key, reversed, ctx.snapshot);
  const order = ctx.orders?.[key];
  return order ? providerCompare(order, reversed) : undefined;
}

export function sortIds(
  ids: readonly ItemId[],
  sort: Sort | undefined,
  ctx: SortContext,
): ItemId[] {
  const keys = sort ? keysOf(sort) : [];
  if (!sort || keys.length === 0) return [...ids];
  if (keys.length > 1) {
    const compares = keys.flatMap((k, i) => comparator(k, reverseAt(sort, i), ctx) ?? []);
    return [...ids].sort((a, b) => {
      for (const compare of compares) {
        const r = compare(a, b);
        if (r !== 0) return r;
      }
      return 0;
    });
  }
  const key = keys[0] as string;
  const reversed = reverseAt(sort, 0);
  // Alone, the manual key orders by name: the manual order goes over it.
  if (key === "manual") return ctx.nameSort ? sortIds(ids, ctx.nameSort, ctx) : [...ids];
  if (key === "random") return seededShuffle(ids, ctx.seed, ctx.viewId);
  if (key === "source_order") return reversed ? [...ids].reverse() : [...ids];
  // A defined key reversed alone reverses the whole order, its ties included.
  const defined = definedCompare(key, ctx);
  if (defined) {
    const sorted = [...ids].sort(defined);
    return reversed ? sorted.reverse() : sorted;
  }
  const compare = comparator(key, reversed, ctx);
  return compare ? [...ids].sort(compare) : [...ids];
}

/** The manual order over a base order: placed items the source gives, the others, then the rest. */
export function placeManually(
  ids: readonly ItemId[],
  manualOrder: readonly ItemId[] | undefined,
  hidden?: ReadonlySet<ItemId>,
): ItemId[] {
  if (!manualOrder?.length) return [...ids];
  const present = new Set(ids);
  const seen = new Set<ItemId>();
  const inSource: ItemId[] = [];
  const outside: ItemId[] = [];
  for (const id of manualOrder) {
    if (seen.has(id)) continue;
    seen.add(id);
    if (hidden?.has(id)) continue;
    (present.has(id) ? inSource : outside).push(id);
  }
  return [...inSource, ...ids.filter((id) => !seen.has(id)), ...outside];
}
