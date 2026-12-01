// Field conditions: each operator over a known value, unknown for anything else unless the
// condition says what a value not known reads as.
import { cellOf, dayEnd, dayStart, localDay, plainText } from "./cells";
import type { ItemId, Clock, FieldCondition, FieldType, Snapshot } from "./types";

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

function compareNumber(operator: string, have: number, want: unknown): Truth {
  if (operator === "between") {
    if (!Array.isArray(want) || !isNumber(want[0]) || !isNumber(want[1])) return undefined;
    return have >= want[0] && have <= want[1];
  }
  if (operator === "isAnyOf") return Array.isArray(want) ? want.includes(have) : undefined;
  if (!isNumber(want)) return undefined;
  if (operator === "equals") return have === want;
  if (operator === "lessThan") return have < want;
  if (operator === "lessThanOrEqual") return have <= want;
  if (operator === "greaterThan") return have > want;
  return have >= want;
}

// A `datetime` compares by its time, with local day bounds for days; a `date` by its day.
function compareDate(operator: string, have: number | string, want: unknown, clock: Clock): Truth {
  if ((COMPARE as readonly string[]).includes(operator)) {
    return typeof have === "number" ? compareNumber(operator, have, want) : undefined;
  }
  const bounds = (first: unknown, last: unknown): [number, number] | undefined => {
    if (typeof first !== "string" || typeof last !== "string") return undefined;
    const start = dayStart(first, clock);
    const end = dayEnd(last, clock);
    return start === undefined || end === undefined ? undefined : [start, end];
  };
  let range: [number, number] | undefined;
  if (operator === "before" || operator === "after") range = bounds(want, want);
  else if (operator === "between" && Array.isArray(want)) range = bounds(want[0], want[1]);
  else if (operator === "withinLastDays" && Number.isInteger(want) && (want as number) >= 0) {
    range = bounds(localDay(clock, want as number), localDay(clock));
  }
  if (!range) return undefined;
  const at = typeof have === "number" ? have : dayStart(have, clock);
  if (at === undefined) return undefined;
  if (operator === "before") return at < range[0];
  if (operator === "after") return typeof have === "number" ? at > range[1] : at > range[0];
  return at >= range[0] && at <= range[1];
}

function compareText(condition: FieldCondition, have: string): Truth {
  const { operator, value } = condition;
  const fold = folder(condition);
  if (operator === "isAnyOf")
    return isTexts(value) ? value.map(fold).includes(fold(have)) : undefined;
  if (typeof value !== "string") return undefined;
  if (operator === "matches") {
    try {
      return new RegExp(value, condition.matchCase ? "" : "i").test(have);
    } catch {
      return undefined;
    }
  }
  const [a, b] = [fold(have), fold(value)];
  return operator === "contains" ? a.includes(b) : a.startsWith(b);
}

function compareSet(condition: FieldCondition, have: readonly string[]): Truth {
  const { operator, value } = condition;
  if (operator === "isEmpty") return have.length === 0;
  const fold = folder(condition);
  const held = new Set(have.map(fold));
  if (operator === "has") return typeof value === "string" ? held.has(fold(value)) : undefined;
  if (!isTexts(value)) return undefined;
  return operator === "hasAllOf"
    ? value.every((v) => held.has(fold(v)))
    : value.some((v) => held.has(fold(v)));
}

function test(condition: FieldCondition, type: FieldType, have: unknown, clock: Clock): Truth {
  const { operator, value } = condition;
  switch (type.kind) {
    case "boolean":
      return typeof have === "boolean" && typeof value === "boolean" ? have === value : undefined;
    case "number":
    case "percentage":
    case "duration":
      return isNumber(have) ? compareNumber(operator, have, value) : undefined;
    case "enum":
      return typeof have === "string" && isTexts(value) ? value.includes(have) : undefined;
    case "string":
      return typeof have === "string" ? compareText(condition, have) : undefined;
    case "date":
    case "datetime":
      return isNumber(have) || typeof have === "string"
        ? compareDate(operator, have, value, clock)
        : undefined;
    case "set":
      return isTexts(have) ? compareSet(condition, have) : undefined;
  }
}

/** True, false or unknown; negation keeps unknown unknown. */
export function evaluateField(
  condition: FieldCondition,
  item: ItemId,
  snapshot: Snapshot,
  clock: Clock,
): Truth {
  const cell = cellOf(snapshot, item, condition.field);
  const known = cell?.state === "known" || cell?.state === "stale";
  const type = snapshot.fields[condition.field];
  const offered = type && (OPERATORS[type.kind] as readonly string[]).includes(condition.operator);
  let truth: Truth;
  if (condition.operator === "isKnown") truth = known;
  else if (condition.operator === "isUnknown") truth = !known;
  else if (known) truth = offered ? test(condition, type, cell?.value, clock) : undefined;
  else if (condition.ifUnknown !== undefined) truth = condition.ifUnknown;
  else if (condition.unknownAs !== undefined && offered)
    truth = test(condition, type, condition.unknownAs, clock);
  if (truth === undefined) return undefined;
  return condition.negate ? !truth : truth;
}
