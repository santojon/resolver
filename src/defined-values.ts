// The values of a definition: a constant, a stored option, a property of a stored list's member,
// or a time some seconds before now.
import type { DefinedValue, MemberValue, OptionValue } from "./definition-types";
import type { Clock } from "./snapshot-types";
import { own } from "./own";

export type Options = Readonly<Record<string, unknown>>;

export const UNREADABLE = Symbol("unreadable");
export type Value = unknown | typeof UNREADABLE;

/** Where options that carry it note each option a reading stopped at. */
export const STOPS = Symbol("stops");

function stoppedAt(options: Options, option: string): typeof UNREADABLE {
  (options as { readonly [STOPS]?: string[] })[STOPS]?.push(option);
  return UNREADABLE;
}

export const missing = (v: unknown) => v === undefined || v === null;
export const isList = (v: unknown): v is readonly unknown[] => Array.isArray(v);
const isRecord = (v: unknown): v is Readonly<Record<string, unknown>> =>
  !!v && typeof v === "object" && !Array.isArray(v);
const isOption = (v: unknown): v is OptionValue => isRecord(v) && "option" in v;
const isMember = (v: unknown): v is MemberValue => isRecord(v) && "member" in v;

function kindOf(v: unknown): string {
  return Array.isArray(v) ? "list" : typeof v;
}

// A number reads as JavaScript reads one, so numeric text counts; anything else keeps its kind.
function sameKind(stored: unknown, fallback: unknown): unknown {
  if (kindOf(fallback) === "number") {
    const n = Number(stored);
    return Number.isFinite(n) ? n : fallback;
  }
  return kindOf(stored) === kindOf(fallback) ? stored : fallback;
}

// The option's stored value, or its default; a stored value of another kind than the default reads
// as the default.
function stored(v: OptionValue, options: Options): Value {
  const value = own(options, v.option);
  if (missing(value)) return v.default === undefined ? UNREADABLE : v.default;
  return v.default === undefined ? value : sameKind(value, v.default);
}

function mapped(table: NonNullable<OptionValue["map"]>, value: unknown): Value {
  const through = (x: unknown) => (Object.hasOwn(table, String(x)) ? table[String(x)] : UNREADABLE);
  const out = Array.isArray(value) ? value.map(through) : through(value);
  return out === UNREADABLE || (Array.isArray(out) && out.includes(UNREADABLE)) ? UNREADABLE : out;
}

function scaled(value: unknown, times: number): Value {
  const n = Number(value);
  return !Number.isFinite(n) || typeof value === "boolean" ? UNREADABLE : n * times;
}

function optionValue(v: OptionValue, options: Options): Value {
  const value = stored(v, options);
  const read = value !== UNREADABLE && v.map ? mapped(v.map, value) : value;
  const out = read === UNREADABLE || v.times === undefined ? read : scaled(read, v.times);
  return out === UNREADABLE ? stoppedAt(options, v.option) : out;
}

// A member property that is missing reads as unreadable too, and its member then fails.
function memberValue(v: MemberValue, member: unknown): Value {
  const value = isRecord(member) ? member[v.member] : undefined;
  return missing(value) ? UNREADABLE : value;
}

function definedList(
  v: readonly unknown[],
  options: Options,
  clock: Clock,
  member: unknown,
): Value {
  if (!v.some(isRecord)) return v;
  const read = v.map((x) => definedValue(x as DefinedValue, options, clock, member));
  return read.includes(UNREADABLE) ? UNREADABLE : read;
}

function secondsAgo(
  v: { readonly secondsAgo: number | OptionValue },
  options: Options,
  clock: Clock,
) {
  const seconds =
    typeof v.secondsAgo === "number" ? v.secondsAgo : optionValue(v.secondsAgo, options);
  if (typeof seconds !== "number") return stoppedAt(options, (v.secondsAgo as OptionValue).option);
  return (Math.floor(clock.now / 1000) - Math.floor(seconds)) * 1000;
}

export function definedValue(
  v: DefinedValue | undefined,
  options: Options,
  clock: Clock,
  member?: unknown,
): Value {
  if (v === undefined || typeof v !== "object") return v;
  if (isList(v)) return definedList(v, options, clock, member);
  if (isOption(v)) return optionValue(v, options);
  if (isMember(v)) return memberValue(v, member);
  return secondsAgo(v, options, clock);
}
