// Clock conditions: the request's clock read in local time, and the next hour at which a condition
// over a snapshot gives another result.
import type { ClockCondition, Truth } from "./condition-types";
import type { Clock } from "./snapshot-types";

const HOUR_MS = 3_600_000;
const HOURS_AHEAD = 192;

const isWhole = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** The part of the local time a clock condition tests. */
export function partOf(c: ClockCondition, clock: Clock): number | string {
  const local = new Date(clock.now + clock.offsetMinutes * 60_000);
  switch (c.clock) {
    case "hour":
      return local.getUTCHours();
    case "weekday":
      return local.getUTCDay();
    case "month":
      return local.getUTCMonth() + 1;
    case "day":
      return `${String(local.getUTCMonth() + 1).padStart(2, "0")}-${String(local.getUTCDate()).padStart(2, "0")}`;
  }
}

// A range runs up to its last value, or through it when `closed`, and passes midnight or the new
// year when the last comes first.
function inRange<T extends number | string>(at: T, first: T, last: T, closed: boolean): boolean {
  const before = closed ? at <= last : at < last;
  return first <= last ? at >= first && before : at >= first || before;
}

function withinDays(first: unknown, last: unknown, at: unknown): Truth {
  if (typeof first !== "string" || typeof last !== "string" || typeof at !== "string") {
    return undefined;
  }
  return inRange(at, first, last, true);
}

function withinHours(first: unknown, last: unknown, at: unknown): Truth {
  if (!isWhole(first) || !isWhole(last) || typeof at !== "number") return undefined;
  return first === last || inRange(at, first, last, false);
}

// An hour range runs up to its last hour and a day range through it.
function within(c: ClockCondition, at: number | string): Truth {
  const range = c.value;
  if (!Array.isArray(range) || range.length !== 2) return undefined;
  const [first, last] = range;
  return c.clock === "day" ? withinDays(first, last, at) : withinHours(first, last, at);
}

function holds(c: ClockCondition, at: number | string): Truth {
  if (c.operator === "within") return within(c, at);
  if (c.operator === "isAnyOf") return Array.isArray(c.value) ? c.value.includes(at) : undefined;
  return undefined;
}

export function evaluateClock(c: ClockCondition, clock: Clock): Truth {
  const truth = holds(c, partOf(c, clock));
  return truth === undefined || !c.negate ? truth : !truth;
}

/** The start of the local hour that holds `now`. */
export function hourStart(clock: Clock): number {
  const local = clock.now + clock.offsetMinutes * 60_000;
  return clock.now - (((local % HOUR_MS) + HOUR_MS) % HOUR_MS);
}

/** The last start of a local hour compared, eight days ahead. */
export const lastHourCompared = (clock: Clock): number => hourStart(clock) + HOURS_AHEAD * HOUR_MS;

/**
 * The first start of a local hour, up to eight days ahead, at which `result` differs from its
 * value now; undefined when it never does.
 */
export function nextHourChange<T>(clock: Clock, result: (clock: Clock) => T): number | undefined {
  const now = result(clock);
  const start = hourStart(clock);
  for (let i = 1; i <= HOURS_AHEAD; i++) {
    const at = start + i * HOUR_MS;
    if (result({ ...clock, now: at }) !== now) return at;
  }
  return undefined;
}
