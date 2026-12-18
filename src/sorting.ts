// Sorting item ids: keys a definition gives, field keys, order providers' answers, a seeded random
// order and the manual order. Equal keys keep their incoming order.
import { knownValue } from "./cells";
import { type Collation, type TextCompare, textCompare } from "./collation";
import { evaluate } from "./conditions";
import { definitionCondition } from "./definitions";
import type { Definitions, SortPart } from "./definition-types";
import { seededShuffle } from "./random";
import { scorer } from "./ranking";
import type { Ranking } from "./ranking-types";
import type { Clock, FieldType, AnyId, Snapshot } from "./snapshot-types";
import type { Sort } from "./source-types";
import { own } from "./own";
import { type Parts, type Room, sortedIn, whole } from "./parts";

type Compare = (a: AnyId, b: AnyId) => number;
type Key = number | string | undefined;

/** What a sort reads: the snapshot, the definitions, the providers' orders and the random seed. */
export interface SortContext<Id extends number | string = number> {
  /** Where field keys read the items' values. */
  readonly snapshot: Snapshot<Id>;
  /** What the defined keys mean. */
  readonly definitions?: Definitions;
  /** The order each provider gave, by sort key. */
  readonly orders?: Readonly<Record<string, readonly Id[]>>;
  /** The order the manual key alone stands on. */
  readonly nameSort?: Sort;
  /** With the view's id, sets the random order. */
  readonly seed: number;
  /** The view the order is for. */
  readonly viewId: string;
  /** The time a condition part reads; the epoch at offset zero without it. */
  readonly clock?: Clock;
  /** How text orders; the runtime's default without it. */
  readonly collation?: Collation;
  /**
   * What a key that nothing else holds orders by: the score of each item in the ranking of that
   * id.
   *
   * @since 0.2.0
   */
  readonly rankings?: Readonly<Record<string, Ranking>>;
}

// The context as the sort reads it, with the text order worked out once.
type Sorting = SortContext<AnyId> & { readonly text: TextCompare };

const ORDER_ONLY = new Set(["manual", "random", "source_order"]);
const EPOCH: Clock = { now: 0, offsetMinutes: 0 };

function compareMissing(x: Key, y: Key): number {
  if (x === y) return 0;
  return x === undefined ? 1 : -1;
}

const ascending = (x: number | string, y: number | string): number => (x < y ? -1 : x > y ? 1 : 0);

const compareKeys = (x: Key, y: Key, text: TextCompare): number => {
  if (x === undefined || y === undefined) return compareMissing(x, y);
  if (typeof x === "string" && typeof y === "string") return text(x, y);
  return ascending(x, y);
};

function plainKey(value: unknown): Key {
  if (Array.isArray(value)) return value.length;
  if (typeof value === "boolean") return Number(value);
  return typeof value === "number" || typeof value === "string" ? value : undefined;
}

// A value outside an enum's declared ones has no place among them, and orders as no value.
function placeAmong(values: readonly string[], value: string): Key {
  const place = values.indexOf(value);
  return place < 0 ? undefined : place;
}

function keyOf(type: FieldType | undefined, value: unknown): Key {
  if (value === undefined) return undefined;
  if (type?.kind === "enum") return placeAmong(type.values, String(value));
  return plainKey(value);
}

// A sort compares each item many times; its key is read on the first.
function once<V>(read: (item: AnyId) => V): (item: AnyId) => V {
  const known = new Map<AnyId, V>();
  return (item) => {
    if (known.has(item)) return known.get(item) as V;
    const value = read(item);
    known.set(item, value);
    return value;
  };
}

// The items with no value stay last in the direction of the compare.
function byKey(read: (item: AnyId) => Key, sign: number, text: TextCompare): Compare {
  const key = once(read);
  return (a, b) => {
    const [x, y] = [key(a), key(b)];
    const order = compareKeys(x, y, text);
    return x === undefined || y === undefined ? order : sign * order;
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
  ctx: Sorting,
): Compare {
  const clock = ctx.clock ?? EPOCH;
  const condition = definitionCondition(part.condition, clock);
  const passes = once((item: AnyId) =>
    condition && evaluate(condition, item, ctx.snapshot, clock) === true ? 1 : 0,
  );
  return (a, b) => sign * (passes(a) - passes(b));
}

function partCompare(part: SortPart, reversed: boolean, ctx: Sorting): Compare {
  const sign = (part.descending === true) === reversed ? 1 : -1;
  if ("condition" in part) return conditionCompare(part, sign, ctx);
  const { snapshot: s } = ctx;
  const type = own(s.fields, part.field);
  const key = (item: AnyId) => keyOf(type, knownValue(s, item, part.field) ?? part.unknownAs);
  return byKey(key, sign, ctx.text);
}

// Reversed, each part orders the other way, and the items with neither a value nor a stand-in
// stay last.
function definedCompare(key: string, ctx: Sorting, reversed = false): Compare | undefined {
  const parts = own(ctx.definitions?.sorts, key)?.parts;
  return parts && inTurn(parts.map((part) => partCompare(part, reversed, ctx)));
}

// A field's known values in order, the items without one last in both directions.
function fieldCompare(type: FieldType, field: string, reversed: boolean, ctx: Sorting): Compare {
  const s = ctx.snapshot;
  return byKey((item) => keyOf(type, knownValue(s, item, field)), reversed ? -1 : 1, ctx.text);
}

// The best score first: the higher sum of floor and ceiling, then the higher floor.
function rankingCompare(ranking: Ranking, reversed: boolean, ctx: Sorting): Compare {
  const score = once(scorer(ranking, ctx.snapshot, ctx.clock ?? EPOCH, ctx.definitions ?? {}));
  const sign = reversed ? -1 : 1;
  return (a, b) => {
    const [x, y] = [score(a), score(b)];
    return sign * (y.floor + y.ceiling - (x.floor + x.ceiling) || y.floor - x.floor);
  };
}

function providerCompare(order: readonly AnyId[], reversed: boolean): Compare {
  const place = new Map(order.map((id, i) => [id, i] as const));
  const at = (item: AnyId) => place.get(item) ?? Number.MAX_SAFE_INTEGER;
  return (a, b) => (reversed ? -1 : 1) * (at(a) - at(b));
}

type Holders = Pick<SortContext<AnyId>, "snapshot" | "orders" | "definitions" | "rankings">;

/** Whether a key is held before any ranking: defined, one of every source's orders, a field or a
 *  provider's. */
export function holdsBeforeRanking(key: string, ctx: Omit<Holders, "rankings">): boolean {
  return (
    !!own(ctx.definitions?.sorts, key) ||
    ORDER_ONLY.has(key) ||
    Object.hasOwn(ctx.snapshot.fields, key) ||
    !!own(ctx.orders, key)
  );
}

/** Whether a sort key is held: as {@link holdsBeforeRanking} says, or by a ranking. */
export const holdsSortKey = (key: string, ctx: Holders): boolean =>
  holdsBeforeRanking(key, ctx) || !!own(ctx.rankings, key);

/** The keys of a sort as written, a blank one included. */
export const writtenKeys = (sort: Sort | undefined): string[] =>
  sort ? (Array.isArray(sort.keys) ? [...sort.keys] : [sort.keys as string]) : [];

/** The key a sort starts with. */
export const primaryKey = (sort: Sort | undefined): string | undefined => writtenKeys(sort)[0];

const keysOf = (sort: Sort): string[] =>
  writtenKeys(sort).filter((k) => typeof k === "string" && k !== "");
const reverseAt = (sort: Sort, i: number): boolean =>
  Array.isArray(sort.reverse) ? sort.reverse[i] === true : sort.reverse === true;

function keyCompare(key: string, reversed: boolean, ctx: Sorting): Compare | undefined {
  const defined = definedCompare(key, ctx, reversed);
  if (defined) return defined;
  const type = own(ctx.snapshot.fields, key);
  if (type) return fieldCompare(type, key, reversed, ctx);
  const order = own(ctx.orders, key);
  if (order) return providerCompare(order, reversed);
  const ranking = own(ctx.rankings, key);
  return ranking ? rankingCompare(ranking, reversed, ctx) : undefined;
}

/** The comparator of one key in a chain; manual, random and `source_order` have none. */
function comparator(key: string, reversed: boolean, ctx: Sorting): Compare | undefined {
  return ORDER_ONLY.has(key) ? undefined : keyCompare(key, reversed, ctx);
}

// How a sort orders: a list already in its order, or a compare, the whole order reversed after it
// when a defined key alone asks.
type Plan<Id> = { readonly ids: Id[] } | { readonly compare: Compare; readonly reversed: boolean };

function orderOnly<Id extends AnyId>(
  ids: readonly Id[],
  key: string,
  reversed: boolean,
  ctx: Sorting,
): Plan<Id> {
  if (key === "random") return { ids: seededShuffle(ids, ctx.seed, ctx.viewId) };
  if (key === "source_order") return { ids: reversed ? [...ids].reverse() : [...ids] };
  // Alone, the manual key orders by name: the manual order goes over it. The name sort cannot
  // stand on itself, so inside it the key holds nothing.
  return ctx.nameSort
    ? planOf(ids, ctx.nameSort, { ...ctx, nameSort: undefined })
    : { ids: [...ids] };
}

// A defined key reversed alone reverses the whole order, its ties included.
function keyPlan<Id extends AnyId>(
  ids: readonly Id[],
  key: string,
  reversed: boolean,
  ctx: Sorting,
): Plan<Id> {
  if (ORDER_ONLY.has(key)) return orderOnly(ids, key, reversed, ctx);
  const defined = definedCompare(key, ctx);
  if (defined) return { compare: defined, reversed };
  const compare = comparator(key, reversed, ctx);
  return compare ? { compare, reversed: false } : { ids: [...ids] };
}

function planOf<Id extends AnyId>(
  ids: readonly Id[],
  sort: Sort | undefined,
  ctx: Sorting,
): Plan<Id> {
  const keys = sort ? keysOf(sort) : [];
  if (!sort || keys.length === 0) return { ids: [...ids] };
  if (keys.length === 1) return keyPlan(ids, keys[0] as string, reverseAt(sort, 0), ctx);
  const compares = keys.flatMap((k, i) => comparator(k, reverseAt(sort, i), ctx) ?? []);
  return { compare: inTurn(compares), reversed: false };
}

function* orderedIn<Id extends AnyId>(
  ids: readonly Id[],
  sort: Sort | undefined,
  ctx: Sorting,
  room?: Room,
): Parts<Id[]> {
  const plan = planOf(ids, sort, ctx);
  if ("ids" in plan) return plan.ids;
  const sorted = yield* sortedIn(ids, plan.compare, room);
  return plan.reversed ? sorted.reverse() : sorted;
}

/** The ids in the order of a sort, read a part at a time. */
export function sortIdsInParts<Id extends number | string = number>(
  ids: readonly Id[],
  sort: Sort | undefined,
  ctx: SortContext<Id>,
  room?: Room,
): Parts<Id[]> {
  return orderedIn(ids, sort, { ...ctx, text: textCompare(ctx.collation) } as Sorting, room);
}

/** The ids in the order of a sort; ids of either kind, as the snapshot holds them. */
export function sortIds<Id extends number | string = number>(
  ids: readonly Id[],
  sort: Sort | undefined,
  ctx: SortContext<Id>,
): Id[] {
  return whole(sortIdsInParts(ids, sort, ctx));
}

/** The manual order over a base order: placed items the source gives, the others, then the rest. */
export function placeManually<Id extends number | string = number>(
  ids: readonly Id[],
  manualOrder: readonly Id[] | undefined,
  hidden?: ReadonlySet<Id>,
): Id[] {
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
