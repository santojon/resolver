// The condition tree: its kinds told apart, and the one walk every reading of it takes.
import type {
  ClockCondition,
  Condition,
  ConditionGroup,
  FieldCondition,
  FilterCondition,
  RequirementsCondition,
} from "./condition-types";

export const MAX_DEPTH = 32;

/** A condition that holds no other. */
export type Leaf = FilterCondition | FieldCondition | ClockCondition;

/** A condition that holds others. */
export type Group = ConditionGroup | RequirementsCondition;

export const isGroup = (c: Condition): c is ConditionGroup => "match" in c;
export const isRequirements = (c: Condition): c is RequirementsCondition =>
  "required" in c || "excluded" in c;
export const isFilter = (c: Condition): c is FilterCondition => "filter" in c;
export const isClock = (c: Condition): c is ClockCondition => "clock" in c;

// An object with the members of two kinds reads as a filter condition, then as a clock one, then
// as a group and a requirements condition, and only then as a field one.
export const isLeaf = (c: Condition): c is Leaf =>
  isFilter(c) || isClock(c) || (!isGroup(c) && !isRequirements(c));

const listOf = (v: unknown): readonly Condition[] => (Array.isArray(v) ? v : []);

/** The required conditions of a requirements condition, as listed. */
export const requiredOf = (c: RequirementsCondition) => listOf(c.required);

/** The excluded conditions of a requirements condition, as listed. */
export const excludedOf = (c: RequirementsCondition) => listOf(c.excluded);

/** A group's members: a requirements condition's required ones, then its excluded ones. */
export const membersOf = (c: Group): readonly Condition[] =>
  isGroup(c) ? c.conditions : [...requiredOf(c), ...excludedOf(c)];

/** What a reading gives for each part of the tree. */
export interface Walk<T> {
  /** For a condition that holds no other, with the number of groups it is under. */
  leaf(c: Leaf, depth: number): T;
  /** For a group, from what its members gave, in order. */
  group(c: Group, members: T[]): T;
  /** For what is not read: a condition more than `MAX_DEPTH` groups deep, and a group that holds
   *  itself where it comes up again. */
  cut(c: Condition): T;
}

/**
 * Reads a condition from its leaves up. A walk that goes on from another takes its `depth` and
 * `open`, the groups it is inside of.
 */
export function walk<T>(c: Condition, by: Walk<T>, depth = 0, open: Group[] = []): T {
  if (depth > MAX_DEPTH) return by.cut(c);
  if (isLeaf(c)) return by.leaf(c, depth);
  if (open.includes(c)) return by.cut(c);
  open.push(c);
  const members = membersOf(c).map((x) => walk(x, by, depth + 1, open));
  open.pop();
  return by.group(c, members);
}

/** Whether any condition of the tree that holds no other, as far as it is read, passes the test. */
export function anyIn(c: Condition, test: (leaf: Leaf) => boolean): boolean {
  return walk<boolean>(c, {
    leaf: test,
    group: (_, members) => members.includes(true),
    cut: () => false,
  });
}
