// Field conditions: the operator's descriptor tests a known value, and anything else is unknown
// unless the condition says what a value not known reads as.
import { plainText } from "./cells";
import type { FieldCondition, Truth } from "./condition-types";
import { type BuiltIn, BUILT_INS } from "./descriptors";
import { BUILT_IN, clockOf, descriptorOf, inUse, within } from "./operator-table";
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
export const operandFits = (d: OperatorDescriptor, value: unknown): boolean =>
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

// A built-in test is called as it is; any other runs guarded.
const testOf = (d: OperatorDescriptor): Test =>
  TOTAL.has(d)
    ? (d.test as Test)
    : (have, want, context) => guarded(d.test as Test, have, want, context);

// The answer of the first call, kept for the rest whatever they pass.
function kept<A extends unknown[], T>(read: (...args: A) => T): (...args: A) => T {
  let made = false;
  let value: T;
  return (...args) => {
    if (!made) value = read(...args);
    made = true;
    return value;
  };
}

type Known = (value: unknown) => Truth;

// The test of a value that is known, with what holds for every item worked out on the first. A
// registered test gets a context of its own on each call.
function knownTest(
  condition: FieldCondition,
  d: OperatorDescriptor,
  type: FieldType,
  clock: Clock,
): Known {
  const fitting = kept(() => operandFits(d, condition.value));
  const make = () => contextOf(condition, type, d, clock);
  const context = TOTAL.has(d) ? kept(make) : make;
  const test = testOf(d);
  return (have) =>
    fitting() && fitsType(type, have)
      ? (test(have, condition.value, context()) as Truth)
      : undefined;
}

// What a condition says over a cell that is not known: what it reads as, else unknown. A built-in
// test of the stand-in gives the same answer for every item.
function unknownTest(condition: FieldCondition, known: Known, d: OperatorDescriptor): () => Truth {
  const { ifUnknown, unknownAs } = condition;
  if (ifUnknown !== undefined || unknownAs === undefined) return () => ifUnknown;
  const read = () => known(unknownAs);
  return TOTAL.has(d) ? kept(read) : read;
}

/** The descriptor a field condition reads by: the operators that read the state are found on a
 *  field of any type, declared or not. */
export const operatorOf = (condition: FieldCondition, type: FieldType | undefined) =>
  descriptorOf(type, condition.operator) ?? inUse().state.get(condition.operator);

export const isKnown = (cell: Cell | undefined): cell is Cell =>
  cell?.state === "known" || cell?.state === "stale";

type CellTest = (cell: Cell | undefined) => Truth;

function cellTest(condition: FieldCondition, type: FieldType | undefined, clock: Clock): CellTest {
  const d = operatorOf(condition, type);
  if (d?.reads === "state") {
    const test = d.test as (known: boolean) => boolean;
    return (cell) => test(isKnown(cell));
  }
  if (!d) return (cell) => (isKnown(cell) ? undefined : condition.ifUnknown);
  const known = knownTest(condition, d, type as FieldType, clock);
  const unknown = unknownTest(condition, known, d);
  return (cell) => (isKnown(cell) ? known(cell.value) : unknown());
}

/** A field condition read once for a snapshot and a clock: true, false or unknown for an item. */
export function fieldReader<Id extends number | string = number>(
  condition: FieldCondition,
  snapshot: Snapshot<Id>,
  clock: Clock,
): (item: Id) => Truth {
  const cells = snapshot.cells.get(condition.field);
  const test = cellTest(condition, own(snapshot.fields, condition.field), clock);
  const negate = Boolean(condition.negate);
  return (item) => {
    const truth = test(cells?.get(item));
    return truth === undefined || !negate ? truth : !truth;
  };
}

/** A field condition read once for an item: true, false or unknown at a clock. A built-in operator
 *  that reads no clock gives the same answer at every clock. */
export function fieldAt<Id extends number | string = number>(
  condition: FieldCondition,
  item: Id,
  snapshot: Snapshot<Id>,
): (clock: Clock) => Truth {
  const at = (clock: Clock) => evaluateField(condition, item, snapshot, clock);
  const d = operatorOf(condition, own(snapshot.fields, condition.field));
  const steady = d !== undefined && TOTAL.has(d) && clockOf(d).length === 0;
  return steady ? kept(at) : at;
}

/** True, false or unknown; negation keeps unknown unknown. */
export function evaluateField<Id extends number | string = number>(
  condition: FieldCondition,
  item: Id,
  snapshot: Snapshot<Id>,
  clock: Clock,
): Truth {
  return fieldReader(condition, snapshot, clock)(item);
}
