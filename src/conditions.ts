// The condition tree: field and clock conditions may give unknown, and groups join them with
// three-valued logic. A filter condition reaches here only when no definition read it, and is
// absent.
import { evaluateClock, nextHourChange } from "./clock";
import { evaluateField, type Truth } from "./fields";
import type {
  ItemId,
  ClockCondition,
  Clock,
  Condition,
  ConditionGroup,
  FilterCondition,
  Snapshot,
} from "./types";

export const MAX_DEPTH = 32;

export const isGroup = (c: Condition): c is ConditionGroup => "match" in c;
export const isFilter = (c: Condition): c is FilterCondition => "filter" in c;
export const isClock = (c: Condition): c is ClockCondition => "clock" in c;

const finiteOr = (n: unknown, fallback: number) =>
  typeof n === "number" && Number.isFinite(n) ? n : fallback;

// What a member adds to the least and to the most its group can reach: a passing member its weight
// to both, an unknown one its weight to the most, or to the least when the weight is negative.
function share(truth: Truth, weight: number): [least: number, most: number] {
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

function joined(group: ConditionGroup, truths: Truth[]): Truth {
  if (group.match === "weighted") return weighted(group, truths);
  const decisive = group.match === "any";
  if (truths.includes(decisive)) return decisive;
  return truths.includes(undefined) ? undefined : !decisive;
}

function evaluateGroup(
  c: ConditionGroup,
  item: ItemId,
  s: Snapshot,
  clock: Clock,
  depth: number,
): Truth {
  if (c.conditions.length === 0 && c.match !== "weighted") return true;
  const truth = joined(
    c,
    c.conditions.map((x) => evaluate(x, item, s, clock, depth + 1)),
  );
  return truth === undefined || !c.negate ? truth : !truth;
}

/** True, false or unknown for one item. */
export function evaluate(c: Condition, item: ItemId, s: Snapshot, clock: Clock, depth = 0): Truth {
  if (depth > MAX_DEPTH || isFilter(c)) return undefined;
  if (isClock(c)) return evaluateClock(c, clock);
  return isGroup(c) ? evaluateGroup(c, item, s, clock, depth) : evaluateField(c, item, s, clock);
}

/** The items a condition passes; an unknown at the top leaves the item out. */
export function passing(
  c: Condition | undefined,
  items: readonly ItemId[],
  s: Snapshot,
  clock: Clock,
): ItemId[] {
  return c ? items.filter((item) => evaluate(c, item, s, clock) === true) : [...items];
}

/** Every filter type the tree still names, at any depth. */
export function filterTypes(c: Condition | undefined, depth = 0, out: string[] = []): string[] {
  if (!c || depth > MAX_DEPTH) return out;
  if (isGroup(c)) {
    c.conditions.forEach((x) => {
      filterTypes(x, depth + 1, out);
    });
    return out;
  }
  if (isFilter(c)) out.push(c.filter || "(empty)");
  return out;
}

function readsClock(c: Condition, depth = 0): boolean {
  if (depth > MAX_DEPTH) return false;
  if (isClock(c)) return true;
  return isGroup(c) && c.conditions.some((x) => readsClock(x, depth + 1));
}

/**
 * The first start of a local hour, up to eight days ahead, at which the condition gives the item
 * another result; undefined when it reads no clock or never changes.
 */
export function nextChange(
  c: Condition,
  item: ItemId,
  s: Snapshot,
  clock: Clock,
): number | undefined {
  if (!readsClock(c)) return undefined;
  return nextHourChange(clock, (at) => evaluate(c, item, s, at));
}
