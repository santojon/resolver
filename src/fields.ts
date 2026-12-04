// Field conditions: each operator over a known value, unknown for anything else unless the
// condition says what a value not known reads as.
import { cellOf, dayEnd, dayStart, localDay, plainText } from "./cells";
import type { Cell, ItemId, Clock, FieldCondition, FieldType, Snapshot } from "./types";

export type Truth = boolean | undefined;

const COMPARE = ["lessThan", "lessThanOrEqual", "greaterThan", "greaterThanOrEqual"] as const;
const NUMBERS = ["equals", ...COMPARE, "between", "isAnyOf"] as const;
const DAYS = ["before", "after", "between", "withinLastDays"] as const;

/** The operators each field type offers, besides `isKnown` and `isUnknown`. */
export const OPERATORS = {
  boolean: ["equals"],
  number: NUMBERS,
  percentage: NUMBERS,
  duration: NUMBERS,
  enum: ["isAnyOf"],
  string: ["contains", "startsWith", "matches", "isAnyOf"],
  date: DAYS,
  datetime: [...DAYS, ...COMPARE],
  set: ["has", "hasAnyOf", "hasAllOf", "isEmpty"],
} as const satisfies Readonly<Record<FieldType["kind"], readonly string[]>>;

/** The operators of each field type, by type. */
export type Operators = typeof OPERATORS;

// Text compared as the condition asks: with or without case, and without marks or punctuation
// when it says so.
function folder(condition: FieldCondition): (text: string) => string {
  if (condition.matchMarks === false) return (text) => plainText(text);
  return condition.matchCase ? (text) => text : (text) => text.toLowerCase();
}

const isNumber = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const isTexts = (v: unknown): v is string[] =>
  Array.isArray(v) && v.every((item) => typeof item === "string");

function withinNumbers(have: number, want: unknown): Truth {
  if (!Array.isArray(want) || !isNumber(want[0]) || !isNumber(want[1])) return undefined;
  return have >= want[0] && have <= want[1];
}

const COMPARATORS = new Map<string, (have: number, want: number) => boolean>([
  ["equals", (have, want) => have === want],
  ["lessThan", (have, want) => have < want],
  ["lessThanOrEqual", (have, want) => have <= want],
  ["greaterThan", (have, want) => have > want],
]);
const atLeast = (have: number, want: number) => have >= want;

const oneOf = (have: unknown, want: unknown): Truth =>
  Array.isArray(want) ? want.includes(have) : undefined;

function compareNumber(operator: string, have: number, want: unknown): Truth {
  if (operator === "between") return withinNumbers(have, want);
  if (operator === "isAnyOf") return oneOf(have, want);
  if (!isNumber(want)) return undefined;
  return (COMPARATORS.get(operator) ?? atLeast)(have, want);
}

type Span = [start: number, end: number];

function dayBounds(first: unknown, last: unknown, clock: Clock): Span | undefined {
  if (typeof first !== "string" || typeof last !== "string") return undefined;
  const start = dayStart(first, clock);
  const end = dayEnd(last, clock);
  return start === undefined || end === undefined ? undefined : [start, end];
}

function lastDays(days: unknown, clock: Clock): Span | undefined {
  if (!Number.isInteger(days) || (days as number) < 0) return undefined;
  return dayBounds(localDay(clock, days as number), localDay(clock), clock);
}

const dayRange = (want: unknown, clock: Clock): Span | undefined =>
  Array.isArray(want) ? dayBounds(want[0], want[1], clock) : undefined;

function dateSpan(operator: string, want: unknown, clock: Clock): Span | undefined {
  if (operator === "before" || operator === "after") return dayBounds(want, want, clock);
  if (operator === "between") return dayRange(want, clock);
  return operator === "withinLastDays" ? lastDays(want, clock) : undefined;
}

// A time before or after a span is judged against its start or its end; a day after one, against
// its start.
function againstSpan(operator: string, at: number, [start, end]: Span, isTime: boolean): boolean {
  if (operator === "before") return at < start;
  if (operator === "after") return isTime ? at > end : at > start;
  return at >= start && at <= end;
}

const compareTime = (operator: string, have: number | string, want: unknown): Truth =>
  typeof have === "number" ? compareNumber(operator, have, want) : undefined;

// A `datetime` compares by its time, with local day bounds for days; a `date` by its day.
function compareDate(operator: string, have: number | string, want: unknown, clock: Clock): Truth {
  if ((COMPARE as readonly string[]).includes(operator)) return compareTime(operator, have, want);
  const span = dateSpan(operator, want, clock);
  const at = typeof have === "number" ? have : dayStart(have, clock);
  if (!span || at === undefined) return undefined;
  return againstSpan(operator, at, span, typeof have === "number");
}

function matchesPattern(pattern: string, text: string, matchCase: boolean | undefined): Truth {
  try {
    return new RegExp(pattern, matchCase ? "" : "i").test(text);
  } catch {
    return undefined;
  }
}

const textIn = (fold: (text: string) => string, have: string, want: unknown): Truth =>
  isTexts(want) ? want.map(fold).includes(fold(have)) : undefined;

function compareText(condition: FieldCondition, have: string): Truth {
  const { operator, value } = condition;
  const fold = folder(condition);
  if (operator === "isAnyOf") return textIn(fold, have, value);
  if (typeof value !== "string") return undefined;
  if (operator === "matches") return matchesPattern(value, have, condition.matchCase);
  const [a, b] = [fold(have), fold(value)];
  return operator === "contains" ? a.includes(b) : a.startsWith(b);
}

const hasText = (
  held: ReadonlySet<string>,
  fold: (text: string) => string,
  want: unknown,
): Truth => (typeof want === "string" ? held.has(fold(want)) : undefined);

// Stored ids are often numbers while a set holds texts, so a member asked for as a number reads as
// its text.
const asMember = (v: unknown): unknown => (isNumber(v) ? String(v) : v);
const membersAsked = (v: unknown): unknown => (Array.isArray(v) ? v.map(asMember) : asMember(v));

function compareSet(condition: FieldCondition, have: readonly string[]): Truth {
  const { operator } = condition;
  if (operator === "isEmpty") return have.length === 0;
  const value = membersAsked(condition.value);
  const fold = folder(condition);
  const held = new Set(have.map(fold));
  if (operator === "has") return hasText(held, fold, value);
  if (!isTexts(value)) return undefined;
  return operator === "hasAllOf"
    ? value.every((v) => held.has(fold(v)))
    : value.some((v) => held.has(fold(v)));
}

type Test = (condition: FieldCondition, have: unknown, clock: Clock) => Truth;

const numeric: Test = (condition, have) =>
  isNumber(have) ? compareNumber(condition.operator, have, condition.value) : undefined;
const dated: Test = (condition, have, clock) =>
  isNumber(have) || typeof have === "string"
    ? compareDate(condition.operator, have, condition.value, clock)
    : undefined;

const TESTS = {
  boolean: (condition, have) =>
    typeof have === "boolean" && typeof condition.value === "boolean"
      ? have === condition.value
      : undefined,
  number: numeric,
  percentage: numeric,
  duration: numeric,
  enum: (condition, have) =>
    typeof have === "string" && isTexts(condition.value)
      ? condition.value.includes(have)
      : undefined,
  string: (condition, have) =>
    typeof have === "string" ? compareText(condition, have) : undefined,
  date: dated,
  datetime: dated,
  set: (condition, have) => (isTexts(have) ? compareSet(condition, have) : undefined),
} as const satisfies Readonly<Record<FieldType["kind"], Test>>;

const test = (condition: FieldCondition, type: FieldType, have: unknown, clock: Clock): Truth =>
  TESTS[type.kind](condition, have, clock);

const offers = (type: FieldType | undefined, operator: string): type is FieldType =>
  type !== undefined && (OPERATORS[type.kind] as readonly string[]).includes(operator);

// What a condition says over a cell that is not known: what it reads as, else unknown.
function whenUnknown(condition: FieldCondition, type: FieldType | undefined, clock: Clock): Truth {
  if (condition.ifUnknown !== undefined) return condition.ifUnknown;
  if (condition.unknownAs === undefined || !offers(type, condition.operator)) return undefined;
  return test(condition, type, condition.unknownAs, clock);
}

function truthOf(
  condition: FieldCondition,
  cell: Cell | undefined,
  type: FieldType | undefined,
  clock: Clock,
): Truth {
  const known = cell?.state === "known" || cell?.state === "stale";
  if (condition.operator === "isKnown") return known;
  if (condition.operator === "isUnknown") return !known;
  if (!known) return whenUnknown(condition, type, clock);
  return offers(type, condition.operator) ? test(condition, type, cell?.value, clock) : undefined;
}

/** True, false or unknown; negation keeps unknown unknown. */
export function evaluateField(
  condition: FieldCondition,
  item: ItemId,
  snapshot: Snapshot,
  clock: Clock,
): Truth {
  const cell = cellOf(snapshot, item, condition.field);
  const truth = truthOf(condition, cell, snapshot.fields[condition.field], clock);
  return truth === undefined || !condition.negate ? truth : !truth;
}
