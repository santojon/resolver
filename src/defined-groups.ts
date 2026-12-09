// A group definition, from what its members read as: a member that always passes or always fails
// is settled here, and the rest is the group left to evaluate.
import type { Condition, ConditionGroup } from "./condition-types";
import { counted } from "./conditions";
import { definedValue, missing, type Options, UNREADABLE, type Value } from "./defined-values";
import type { DefinedGroup, DefinedValue } from "./definition-types";
import type { Clock } from "./snapshot-types";
import { own } from "./own";

/** A tree, a constant for a definition that passes or fails every item, or unreadable. */
export type Read = Condition | boolean | undefined;

export function negated(read: Read, negate: boolean | undefined): Read {
  if (!negate || read === undefined) return read;
  if (typeof read === "boolean") return !read;
  return { ...read, negate: !read.negate } as Condition;
}

function storedWeights(d: DefinedGroup, options: Options): unknown {
  const { weights } = d;
  if (!weights || Array.isArray(weights)) return weights;
  return own(options, (weights as { option: string }).option);
}

function weightAt(listed: unknown, i: number): number {
  const w = Array.isArray(listed) ? Number(listed[i] ?? 1) : 1;
  return Number.isFinite(w) ? w : 1;
}

const thresholdOf = (stated: unknown): number =>
  typeof stated === "number" && Number.isFinite(stated) ? stated : 1;

// A member that always passes lowers what the others must reach by its weight; one that always
// fails drops out.
function pending(members: (Condition | boolean)[], listed: unknown, threshold: number) {
  const conditions: Condition[] = [];
  const weights: number[] = [];
  let needed = threshold;
  members.forEach((m, i) => {
    if (m === true) needed -= weightAt(listed, i);
    else if (m !== false) {
      conditions.push(m);
      weights.push(weightAt(listed, i));
    }
  });
  return { conditions, weights, threshold: needed };
}

function weightedOf(
  d: DefinedGroup,
  members: (Condition | boolean)[],
  options: Options,
  clock: Clock,
): Read {
  const stated = definedValue(d.threshold, options, clock);
  if (stated === UNREADABLE) return undefined;
  const left = pending(members, storedWeights(d, options), thresholdOf(stated));
  if (left.conditions.length === 0) return negated(left.threshold <= 0, d.negate);
  return negated({ match: "weighted", ...left }, d.negate);
}

// A bound left out or null is none.
function boundRead(stated: DefinedValue | undefined, options: Options, clock: Clock): Value {
  return missing(stated) ? undefined : definedValue(stated, options, clock);
}

// A member that always passes lowers a stated bound by one. A bound that is no number is kept as
// read, and leaves its group unknown.
function boundLeft(key: "atLeast" | "atMost", stated: unknown, passed: number) {
  if (stated === undefined) return {};
  return { [key]: typeof stated === "number" ? stated - passed : stated };
}

function countOf(
  d: DefinedGroup,
  members: (Condition | boolean)[],
  options: Options,
  clock: Clock,
): Read {
  const atLeast = boundRead(d.atLeast, options, clock);
  const atMost = boundRead(d.atMost, options, clock);
  if (atLeast === UNREADABLE || atMost === UNREADABLE) return undefined;
  const passed = members.filter((m) => m === true).length;
  const left = {
    match: "count",
    conditions: members.filter((m): m is Condition => typeof m !== "boolean"),
    ...boundLeft("atLeast", atLeast, passed),
    ...boundLeft("atMost", atMost, passed),
  } as ConditionGroup;
  // With no member left the count is zero, and the bounds settle the group.
  const settled = left.conditions.length === 0 ? counted(left, []) : undefined;
  return negated(settled ?? left, d.negate);
}

/** The group a definition gives once each of its members is read. */
export function groupOf(d: DefinedGroup, members: Read[], options: Options, clock: Clock): Read {
  if (members.includes(undefined)) return undefined;
  const read = members as (Condition | boolean)[];
  if (d.match === "weighted") return weightedOf(d, read, options, clock);
  if (d.match === "count") return countOf(d, read, options, clock);
  const decisive = d.match === "any";
  if (members.includes(decisive)) return negated(decisive, d.negate);
  const trees = members.filter((m): m is Condition => typeof m !== "boolean");
  if (trees.length === 0) return negated(!decisive, d.negate);
  return negated({ match: d.match, conditions: trees }, d.negate);
}
