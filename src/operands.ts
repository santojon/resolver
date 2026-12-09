// The shapes an operator's value and a field type's known value take, with the calendar a day is
// checked against.
import type { FieldType } from "./snapshot-types";

/** The shape of an operator's value: what an editor draws for it and what validation takes. */
export type OperandShape =
  | "none"
  | "flag"
  | "number"
  | "numberPair"
  | "numberList"
  | "text"
  | "textList"
  | "pattern"
  | "day"
  | "dayPair"
  | "dayCount"
  | "member"
  | "memberList";

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

export const isNumber = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const isText = (v: unknown): v is string => typeof v === "string";
const isDay = (v: unknown): v is string => isText(v) && DAY.test(v);
const isMember = (v: unknown): boolean => isText(v) || isNumber(v);
const listOf = (v: unknown, each: (x: unknown) => boolean): boolean =>
  Array.isArray(v) && v.every(each);
const pairOf = (v: unknown, each: (x: unknown) => boolean): boolean =>
  Array.isArray(v) && each(v[0]) && each(v[1]);

const FITS: Readonly<Record<OperandShape, (v: unknown) => boolean>> = {
  none: () => true,
  flag: (v) => typeof v === "boolean",
  number: isNumber,
  numberPair: (v) => pairOf(v, isNumber),
  numberList: (v) => listOf(v, isNumber),
  text: isText,
  textList: (v) => listOf(v, isText),
  pattern: isText,
  day: isDay,
  dayPair: (v) => pairOf(v, isDay),
  dayCount: (v) => Number.isInteger(v) && (v as number) >= 0,
  member: isMember,
  memberList: (v) => listOf(v, isMember),
};

/** Whether a value fits an operator's shape; a pattern that does not compile is checked apart. */
export const fits = (shape: OperandShape, value: unknown): boolean => FITS[shape](value);

const isTime = (v: unknown): boolean => isNumber(v) || isDay(v);

const KNOWN: Readonly<Record<FieldType["kind"], (v: unknown) => boolean>> = {
  boolean: FITS.flag,
  number: isNumber,
  percentage: isNumber,
  duration: isNumber,
  string: isText,
  enum: isText,
  set: FITS.textList,
  date: isTime,
  datetime: isTime,
};

/** Whether a value fits the known value of a field type. */
export const fitsType = (type: FieldType, value: unknown): boolean => KNOWN[type.kind](value);

/** The field kinds a snapshot may declare. */
export const FIELD_KINDS = Object.keys(KNOWN);

/** The thirteen shapes, in the order of their table. */
export const SHAPES = Object.keys(FITS) as OperandShape[];

/** The days of a month, 1 to 12, in a year of the proleptic calendar. */
export function daysIn(year: number, month: number): number {
  const date = new Date(0);
  date.setUTCFullYear(year, month, 0);
  return date.getUTCDate();
}

/** Whether a day written `YYYY-MM-DD` is one the calendar holds. */
export function inCalendar(day: string): boolean {
  const [, year, month, date] = (DAY.exec(day) ?? []).map(Number);
  if (year === undefined || month === undefined || date === undefined) return false;
  return month >= 1 && month <= 12 && date >= 1 && date <= daysIn(year, month);
}
