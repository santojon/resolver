// Field conditions: the operator's descriptor tests a known value, and anything else is unknown
// unless the condition says what a value not known reads as.
import { cellOf, plainText } from "./cells";
import type { FieldCondition, Truth } from "./condition-types";
import { type BuiltIn, BUILT_INS } from "./descriptors";
import { BUILT_IN, descriptorOf, inUse, within } from "./operator-table";
import type { OperatorContext, OperatorDescriptor } from "./operator-types";
import { fits, fitsType } from "./operands";
import { own } from "./own";
import { patternOf } from "./patterns";
import type { Cell, Clock, FieldType, Snapshot } from "./snapshot-types";

type Kind = FieldType["kind"];
type Offered<K extends Kind> = (typeof BUILT_INS)[number] extends infer D
  ? D extends BuiltIn<infer N, infer T>
    ? K extends T
      ? Exclude<N, "isKnown" | "isUnknown">
      : never
    : never
  : never;

/** The operators of each field type, by type. */
export type Operators = { readonly [K in Kind]: readonly Offered<K>[] };

/** The operators each field type offers, besides `isKnown` and `isUnknown`. */
// The names are read from the descriptors, which the type above reads too.
export const OPERATORS = BUILT_IN.operators as Operators;

const plain = (text: string) => plainText(text);
const asWritten = (text: string) => text;
const lowered = (text: string) => text.toLowerCase();

/** Text compared as a condition or a key dedupe asks: with or without case, and without marks or
 *  punctuation when it says so. */
export function folder(
  condition: Pick<FieldCondition, "matchCase" | "matchMarks">,
): (text: string) => string {
  if (condition.matchMarks === false) return plain;
  return condition.matchCase ? asWritten : lowered;
}

// Whether an operand fits as the engine reads it: a pattern fits only when it compiles.
const operandFits = (d: OperatorDescriptor, value: unknown): boolean =>
  fits(d.operand, value) && (d.operand !== "pattern" || !!patternOf(value as string, true));

function contextOf(
  condition: FieldCondition,
  type: FieldType,
  d: OperatorDescriptor,
  clock: Clock,
): OperatorContext {
  const members = d.clock ?? [];
  const context = {
    type,
    matchCase: condition.matchCase === true,
    matchMarks: condition.matchMarks !== false,
    fold: folder(condition),
  };
  if (members.length === 0) return context;
  return { ...context, clock: Object.fromEntries(members.map((m) => [m, clock[m]])) };
}

type Test = (have: unknown, want: unknown, context: OperatorContext) => unknown;

// A test that throws, or answers anything but a flag or nothing, leaves the condition unknown. A
// registered test runs with the built-in operators, so what it calls reads no engine's. The
// built-in tests answer a flag or nothing for any value that fits and call nothing, so they are
// called as they are.
const TOTAL = new Set<OperatorDescriptor>(BUILT_INS);
function guarded(test: Test, have: unknown, want: unknown, context: OperatorContext): Truth {
  try {
    const out = within(BUILT_IN, () => test(have, want, context));
    return typeof out === "boolean" ? out : undefined;
  } catch {
    return undefined;
  }
}

function answer(d: OperatorDescriptor, have: unknown, want: unknown, context: OperatorContext) {
  const test = d.test as Test;
  if (!TOTAL.has(d)) return guarded(test, have, want, context);
  return test(have, want, context) as Truth;
}

function tested(
  d: OperatorDescriptor,
  condition: FieldCondition,
  type: FieldType,
  have: unknown,
  clock: Clock,
): Truth {
  if (!operandFits(d, condition.value) || !fitsType(type, have)) return undefined;
  return answer(d, have, condition.value, contextOf(condition, type, d, clock));
}

// What a condition says over a cell that is not known: what it reads as, else unknown.
function whenUnknown(
  condition: FieldCondition,
  d: OperatorDescriptor | undefined,
  type: FieldType | undefined,
  clock: Clock,
): Truth {
  if (condition.ifUnknown !== undefined) return condition.ifUnknown;
  if (condition.unknownAs === undefined || !d) return undefined;
  return tested(d, condition, type as FieldType, condition.unknownAs, clock);
}

// The operators that read the state are found on a field of any type, declared or not.
const operatorOf = (condition: FieldCondition, type: FieldType | undefined) =>
  descriptorOf(type, condition.operator) ?? inUse().state.get(condition.operator);

function truthOf(
  condition: FieldCondition,
  cell: Cell | undefined,
  type: FieldType | undefined,
  clock: Clock,
): Truth {
  const known = cell?.state === "known" || cell?.state === "stale";
  const d = operatorOf(condition, type);
  if (d?.reads === "state") return (d.test as (known: boolean) => boolean)(known);
  if (!known) return whenUnknown(condition, d, type, clock);
  return d ? tested(d, condition, type as FieldType, cell?.value, clock) : undefined;
}

/** True, false or unknown; negation keeps unknown unknown. */
export function evaluateField<Id extends number | string = number>(
  condition: FieldCondition,
  item: Id,
  snapshot: Snapshot<Id>,
  clock: Clock,
): Truth {
  const cell = cellOf(snapshot, item, condition.field);
  const truth = truthOf(condition, cell, own(snapshot.fields, condition.field), clock);
  return truth === undefined || !condition.negate ? truth : !truth;
}
