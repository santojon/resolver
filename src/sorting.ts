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

function compareMissing(x: Key, y: Key): number {
  if (x === y) return 0;
  return x === undefined ? 1 : -1;
}

const ascending = (x: number | string, y: number | string): number => (x < y ? -1 : x > y ? 1 : 0);

const compareKeys = (x: Key, y: Key): number => {
  if (x === undefined || y === undefined) return compareMissing(x, y);
  if (typeof x === "string" && typeof y === "string") return x.localeCompare(y);
  return ascending(x, y);
};

function plainKey(value: unknown): Key {
  if (Array.isArray(value)) return value.length;
  if (typeof value === "boolean") return Number(value);
  return typeof value === "number" || typeof value === "string" ? value : undefined;
}

function keyOf(type: FieldType | undefined, value: unknown): Key {
  if (value === undefined) return undefined;
  if (type?.kind === "enum") return type.values.indexOf(String(value));
  return plainKey(value);
}

// The items with no value stay last in the direction of the compare.
function byKey(key: (item: ItemId) => Key, sign: number): Compare {
  return (a, b) => {
    const [x, y] = [key(a), key(b)];
    return x === undefined || y === undefined ? compareKeys(x, y) : sign * compareKeys(x, y);
  };
}

function inTurn(compares: readonly Compare[]): Compare {
  return (a, b) => {
    for (const compare of compares) {
      const r = compare(a, b);
      if (r !== 0) return r;
    }
    return 0;
  };
}

function conditionCompare(
  part: Extract<SortPart, { condition: unknown }>,
  sign: number,
  ctx: SortContext,
): Compare {
  const clock = ctx.clock ?? EPOCH;
  const condition = definitionCondition(part.condition, clock);
  const passes = (item: ItemId) =>
    condition && evaluate(condition, item, ctx.snapshot, clock) === true ? 1 : 0;
  return (a, b) => sign * (passes(a) - passes(b));
}

function partCompare(part: SortPart, ctx: SortContext): Compare {
  const sign = part.descending ? -1 : 1;
  if ("condition" in part) return conditionCompare(part, sign, ctx);
  const { snapshot: s } = ctx;
  const type = s.fields[part.field];
  return byKey((item) => keyOf(type, knownValue(s, item, part.field) ?? part.unknownAs), sign);
}

function definedCompare(key: string, ctx: SortContext): Compare | undefined {
  const parts = ctx.definitions?.sorts?.[key]?.parts;
  return parts && inTurn(parts.map((part) => partCompare(part, ctx)));
}

// A field's known values in order, the items without one last in both directions.
function fieldCompare(type: FieldType, field: string, reversed: boolean, s: Snapshot): Compare {
  return byKey((item) => keyOf(type, knownValue(s, item, field)), reversed ? -1 : 1);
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

const flip =
  (compare: Compare): Compare =>
  (a, b) =>
    -compare(a, b);

function keyCompare(key: string, reversed: boolean, ctx: SortContext): Compare | undefined {
  const defined = definedCompare(key, ctx);
  if (defined) return reversed ? flip(defined) : defined;
  const type = ctx.snapshot.fields[key];
  if (type) return fieldCompare(type, key, reversed, ctx.snapshot);
  const order = ctx.orders?.[key];
  return order ? providerCompare(order, reversed) : undefined;
}

/** The comparator of one key in a chain; manual, random and `source_order` have none. */
function comparator(key: string, reversed: boolean, ctx: SortContext): Compare | undefined {
  return ORDER_ONLY.has(key) ? undefined : keyCompare(key, reversed, ctx);
}

function sortOrderOnly(
  ids: readonly ItemId[],
  key: string,
  reversed: boolean,
  ctx: SortContext,
): ItemId[] {
  if (key === "random") return seededShuffle(ids, ctx.seed, ctx.viewId);
  if (key === "source_order") return reversed ? [...ids].reverse() : [...ids];
  // Alone, the manual key orders by name: the manual order goes over it.
  return ctx.nameSort ? sortIds(ids, ctx.nameSort, ctx) : [...ids];
}

// A defined key reversed alone reverses the whole order, its ties included.
function sortDefined(ids: readonly ItemId[], defined: Compare, reversed: boolean): ItemId[] {
  const sorted = [...ids].sort(defined);
  return reversed ? sorted.reverse() : sorted;
}

function sortByKey(
  ids: readonly ItemId[],
  key: string,
  reversed: boolean,
  ctx: SortContext,
): ItemId[] {
  if (ORDER_ONLY.has(key)) return sortOrderOnly(ids, key, reversed, ctx);
  const defined = definedCompare(key, ctx);
  if (defined) return sortDefined(ids, defined, reversed);
  const compare = comparator(key, reversed, ctx);
  return compare ? [...ids].sort(compare) : [...ids];
}

export function sortIds(
  ids: readonly ItemId[],
  sort: Sort | undefined,
  ctx: SortContext,
): ItemId[] {
  const keys = sort ? keysOf(sort) : [];
  if (!sort || keys.length === 0) return [...ids];
  if (keys.length === 1) return sortByKey(ids, keys[0] as string, reverseAt(sort, 0), ctx);
  const compares = keys.flatMap((k, i) => comparator(k, reverseAt(sort, i), ctx) ?? []);
  return [...ids].sort(inTurn(compares));
}

/** The manual order over a base order: placed items the source gives, the others, then the rest. */
export function placeManually(
  ids: readonly ItemId[],
  manualOrder: readonly ItemId[] | undefined,
  hidden?: ReadonlySet<ItemId>,
): ItemId[] {
  if (!manualOrder?.length) return [...ids];
  const seen = new Set(manualOrder);
  const placed = [...seen].filter((id) => !hidden?.has(id));
  const present = new Set(ids);
  return [
    ...placed.filter((id) => present.has(id)),
    ...ids.filter((id) => !seen.has(id)),
    ...placed.filter((id) => !present.has(id)),
  ];
}
