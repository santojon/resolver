// The checks of a field condition and of a clock condition.
import { type Checking, flagsOf, memberIn, memberIs, note, type Members } from "./check-members";
import type { DiagnosticPath } from "./diagnostic-types";
import { isRecord, kindOf, shown } from "./diagnostics";
import { descriptorOf, inUse } from "./operator-table";
import {
  daysIn,
  FIELD_KINDS,
  fits,
  fitsType,
  inCalendar,
  isNumber,
  type OperandShape,
} from "./operands";
import { own } from "./own";
import type { FieldType } from "./snapshot-types";

type Path = DiagnosticPath;
const readsState = (operator: unknown) => inUse().state.has(operator as string);
const stateNames = () => [...inUse().state.keys()];

const isType = (type: unknown): type is FieldType =>
  isRecord(type) && FIELD_KINDS.includes(type.kind as string);

const offered = (type: FieldType): string[] => [...inUse().operators[type.kind], ...stateNames()];

function compiles(pattern: string): boolean {
  try {
    new RegExp(pattern, "i");
    return true;
  } catch {
    return false;
  }
}

function checkPattern(pattern: string, at: Path, ctx: Checking): void {
  const longest = ctx.f.patternLength;
  if (longest !== undefined && pattern.length > longest) {
    note(ctx, "pattern.tooLong", at, { expected: longest, found: pattern.length });
    return;
  }
  if (!compiles(pattern)) note(ctx, "pattern.invalid", at);
}

function checkDay(day: string, at: Path, ctx: Checking): void {
  if (!inCalendar(day)) note(ctx, "day.outOfCalendar", at, { found: day });
}

function checkRange(pair: readonly unknown[], at: Path, ctx: Checking): void {
  if ((pair[0] as number | string) > (pair[1] as number | string)) note(ctx, "range.reversed", at);
}

function checkDays(pair: readonly string[], at: Path, ctx: Checking): void {
  checkDay(pair[0] as string, [...at, 0], ctx);
  checkDay(pair[1] as string, [...at, 1], ctx);
  checkRange(pair, at, ctx);
}

function checkMembers(type: FieldType, members: readonly string[], at: Path, ctx: Checking) {
  if (type.kind !== "enum") return;
  members.forEach((member, i) => {
    if (!type.values.includes(member)) note(ctx, "enum.undeclared", [...at, i], { found: member });
  });
}

// What a value that fits its shape can still say: a pattern that does not compile, an enum
// member or a day that is not there, a range whose ends are reversed.
const FINER: Partial<
  Record<OperandShape, (v: never, type: FieldType, at: Path, ctx: Checking) => void>
> = {
  pattern: (v: string, _, at, ctx) => checkPattern(v, at, ctx),
  textList: (v: string[], type, at, ctx) => checkMembers(type, v, at, ctx),
  day: (v: string, _, at, ctx) => checkDay(v, at, ctx),
  dayPair: (v: string[], _, at, ctx) => checkDays(v, at, ctx),
  numberPair: (v: number[], _, at, ctx) => checkRange(v, at, ctx),
};

function checkOperand(c: Members, type: FieldType, path: Path, ctx: Checking): void {
  const shape = descriptorOf(type, c.operator as string)?.operand;
  if (!shape) {
    note(ctx, "operator.notOffered", [...path, "operator"], {
      expected: offered(type),
      found: c.operator as string,
    });
    return;
  }
  const at = [...path, "value"];
  if (!fits(shape, c.value)) {
    note(ctx, "value.unfit", at, { expected: shape, found: kindOf(c.value) });
    return;
  }
  FINER[shape]?.(c.value as never, type, at, ctx);
}

function checkStandIn(c: Members, type: FieldType, path: Path, ctx: Checking): void {
  const at = [...path, "unknownAs"];
  if (c.unknownAs === undefined) return;
  if (!fitsType(type, c.unknownAs)) {
    note(ctx, "value.unfit", at, { expected: type.kind, found: kindOf(c.unknownAs) });
    return;
  }
  if (type.kind === "enum" && !type.values.includes(c.unknownAs as string)) {
    note(ctx, "enum.undeclared", at, { found: c.unknownAs as string });
  }
}

// A field the schema declares with a kind it does not know offers only the operators every type
// offers.
function checkUnknownType(c: Members, path: Path, ctx: Checking): void {
  if (readsState(c.operator)) return;
  note(ctx, "operator.notOffered", [...path, "operator"], {
    expected: stateNames(),
    found: c.operator as string,
  });
}

function checkDeclared(c: Members, type: unknown, path: Path, ctx: Checking): void {
  if (!isType(type)) {
    checkUnknownType(c, path, ctx);
    return;
  }
  checkStandIn(c, type, path, ctx);
  if (!readsState(c.operator)) checkOperand(c, type, path, ctx);
}

export function checkField(c: Members, path: Path, ctx: Checking): void {
  const named = memberIs(ctx, c, "field", path, "text", true);
  const operator = memberIs(ctx, c, "operator", path, "text", true);
  flagsOf(ctx, c, ["negate", "matchCase", "matchMarks", "ifUnknown"], path);
  if (!named || !operator) return;
  const type = own(ctx.fields, c.field as string);
  if (type === undefined) {
    note(ctx, "field.undeclared", [...path, "field"], { found: c.field as string });
    return;
  }
  checkDeclared(c, type, path, ctx);
}

const PARTS = ["hour", "weekday", "month", "day"];
const RANGES: Readonly<Record<string, [number, number]>> = {
  hour: [0, 23],
  weekday: [0, 6],
  month: [1, 12],
};
const MONTH_DAY = /^(\d{2})-(\d{2})$/;

function isMonthDay(v: unknown): boolean {
  const [, month, day] = (MONTH_DAY.exec(String(v)) ?? []).map(Number);
  if (typeof v !== "string" || month === undefined || day === undefined) return false;
  return month >= 1 && month <= 12 && day >= 1 && day <= daysIn(2000, month);
}

// Whether the part ever takes the value: a whole number in its range, or a day of the calendar.
function takes(part: string, v: unknown): boolean {
  const [low, high] = RANGES[part] ?? [];
  if (low === undefined || high === undefined) return isMonthDay(v);
  return Number.isInteger(v) && (v as number) >= low && (v as number) <= high;
}

function checkTaken(part: string, values: readonly unknown[], at: Path, ctx: Checking): void {
  values.forEach((v, i) => {
    if (!takes(part, v)) note(ctx, "clock.outOfRange", [...at, i], { found: shown(v) });
  });
}

const isPair = (part: string, v: unknown): v is unknown[] =>
  Array.isArray(v) &&
  v.length === 2 &&
  v.every(part === "day" ? (x) => typeof x === "string" : isNumber);

function checkClockValue(c: Members, path: Path, ctx: Checking): void {
  const part = c.clock as string;
  const at = [...path, "value"];
  const list = c.operator === "isAnyOf";
  const fit = list ? Array.isArray(c.value) : isPair(part, c.value);
  if (fit) {
    checkTaken(part, c.value as unknown[], at, ctx);
    return;
  }
  const pair = part === "day" ? "textPair" : "numberPair";
  note(ctx, "value.unfit", at, { expected: list ? "list" : pair, found: kindOf(c.value) });
}

export function checkClock(c: Members, path: Path, ctx: Checking): void {
  if (!memberIn(ctx, c, "clock", path, PARTS, true)) return;
  flagsOf(ctx, c, ["negate"], path);
  if (c.operator === "isAnyOf" || c.operator === "within") {
    checkClockValue(c, path, ctx);
    return;
  }
  note(ctx, "operator.notOffered", [...path, "operator"], {
    expected: ["isAnyOf", "within"],
    found: shown(c.operator),
  });
}
