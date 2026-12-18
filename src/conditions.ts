// The answer of a condition: field and clock conditions may give unknown, and groups join them with
// three-valued logic. A filter condition reaches here only when no definition read it, and is
// absent.
import { evaluateClock } from "./clock";
import type { Condition, ConditionGroup, RequirementsCondition, Truth } from "./condition-types";
import { fieldAt, fieldReader } from "./fields";
import { keptIn, type Parts, type Room, whole } from "./parts";
import type { Clock, Snapshot } from "./snapshot-types";
import {
  type Group,
  isClock,
  isFilter,
  isRequirements,
  type Leaf,
  requiredOf,
  type Walk,
  walk,
} from "./tree";

export const finiteOr = (n: unknown, fallback: number) =>
  typeof n === "number" && Number.isFinite(n) ? n : fallback;

// What a member adds to the least and to the most its group can reach: a passing member its weight
// to both, an unknown one its weight to the most, or to the least when the weight is negative.
export function share(truth: Truth, weight: number): [least: number, most: number] {
  if (truth === true) return [weight, weight];
  if (truth === false) return [0, 0];
  return weight < 0 ? [weight, 0] : [0, weight];
}

function weighted(group: ConditionGroup, truths: Truth[]): Truth {
  const threshold = finiteOr(group.threshold, 1);
  let least = 0;
  let most = 0;
  truths.forEach((truth, i) => {
    const [low, high] = share(truth, finiteOr(group.weights?.[i], 1));
    least += low;
    most += high;
  });
  if (least >= threshold) return true;
  return most < threshold ? false : undefined;
}

// A bound left out is none, and one that is no whole number leaves the group unknown.
export function bound(stated: unknown, open: number): number | undefined {
  if (stated === undefined || stated === null) return open;
  return typeof stated === "number" && Number.isInteger(stated) ? stated : undefined;
}

/** The count join. As many conditions pass as are true, or up to as many more as are unknown:
 *  false when no such count is within the bounds, true when every one is. */
export function counted(group: ConditionGroup, truths: Truth[]): Truth {
  const atLeast = bound(group.atLeast, 0);
  const atMost = bound(group.atMost, truths.length);
  if (atLeast === undefined || atMost === undefined) return undefined;
  const least = truths.filter((truth) => truth === true).length;
  const most = truths.length - truths.filter((truth) => truth === false).length;
  if (Math.max(least, atLeast) > Math.min(most, atMost)) return false;
  return atLeast <= least && most <= atMost ? true : undefined;
}

// `any` when the decisive answer is true, `all` when it is false.
function either(decisive: boolean, truths: Truth[]): Truth {
  if (truths.includes(decisive)) return decisive;
  return truths.includes(undefined) ? undefined : !decisive;
}

function joined(group: ConditionGroup, truths: Truth[]): Truth {
  if (group.match === "weighted") return weighted(group, truths);
  if (group.match === "count") return counted(group, truths);
  return either(group.match === "any", truths);
}

const not = (truth: Truth): Truth => (truth === undefined ? truth : !truth);

/** The requirements join: `all` of the required conditions and of the negation of `any` of the
 *  excluded ones. */
export function requirementsTruth(group: RequirementsCondition, truths: Truth[]): Truth {
  const n = requiredOf(group).length;
  return either(false, [either(false, truths.slice(0, n)), not(either(true, truths.slice(n)))]);
}

export function groupTruth(group: Group, truths: Truth[]): Truth {
  const truth = isRequirements(group) ? requirementsTruth(group, truths) : joined(group, truths);
  return truth === undefined || !group.negate ? truth : !truth;
}

const unknown = (): Truth => undefined;

type Reader<Id> = (item: Id) => Truth;

// A clock condition gives every item the same answer.
function leafReader<Id extends number | string>(
  x: Leaf,
  s: Snapshot<Id>,
  clock: Clock,
): Reader<Id> {
  if (isFilter(x)) return unknown;
  if (!isClock(x)) return fieldReader(x, s, clock);
  const truth = evaluateClock(x, clock);
  return () => truth;
}

const groupReader =
  <A>(group: Group, members: ((a: A) => Truth)[]) =>
  (a: A): Truth =>
    groupTruth(
      group,
      members.map((member) => member(a)),
    );

/** A condition read once for a snapshot and a clock: true, false or unknown for an item. */
export function readerOf<Id extends number | string = number>(
  c: Condition,
  s: Snapshot<Id>,
  clock: Clock,
  depth = 0,
): Reader<Id> {
  const leaf = (x: Leaf) => leafReader(x, s, clock);
  return walk<Reader<Id>>(c, { leaf, group: groupReader, cut: () => unknown }, depth);
}

type ClockReader = (clock: Clock) => Truth;

function leafAt<Id extends number | string>(x: Leaf, item: Id, s: Snapshot<Id>): ClockReader {
  if (isFilter(x)) return unknown;
  return isClock(x) ? (clock) => evaluateClock(x, clock) : fieldAt(x, item, s);
}

/** A condition read once for an item: true, false or unknown at a clock. */
export function readerAt<Id extends number | string = number>(
  c: Condition,
  item: Id,
  s: Snapshot<Id>,
): ClockReader {
  const leaf = (x: Leaf) => leafAt(x, item, s);
  return walk<ClockReader>(c, { leaf, group: groupReader, cut: () => unknown });
}

/** True, false or unknown for one item. */
export function evaluate<Id extends number | string = number>(
  c: Condition,
  item: Id,
  s: Snapshot<Id>,
  clock: Clock,
  depth = 0,
): Truth {
  return readerOf(c, s, clock, depth)(item);
}

/** The items a condition passes; an unknown at the top leaves the item out. */
export function passing<Id extends number | string = number>(
  c: Condition | undefined,
  items: readonly Id[],
  s: Snapshot<Id>,
  clock: Clock,
): Id[] {
  return whole(passingInParts(c, items, s, clock));
}

/** The items a condition passes, read a part at a time. */
export function* passingInParts<Id extends number | string>(
  c: Condition | undefined,
  items: readonly Id[],
  s: Snapshot<Id>,
  clock: Clock,
  room?: Room,
): Parts<Id[]> {
  if (!c) return [...items];
  if (items.length === 0) return [];
  const read = readerOf(c, s, clock);
  return yield* keptIn(items, room, (item) => read(item) === true);
}

const TYPES: Walk<string[]> = {
  leaf: (c) => (isFilter(c) ? [c.filter || "(empty)"] : []),
  group: (_, members) => members.flat(),
  cut: () => [],
};

/** Every filter type the tree still names, as far as it is read. */
export function filterTypes(c: Condition | undefined): string[] {
  return c ? walk(c, TYPES) : [];
}
