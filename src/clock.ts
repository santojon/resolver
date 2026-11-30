// Clock conditions: the request's clock read in local time, and the next hour at which a condition
// over a snapshot gives another result.
import type { Truth } from "./fields";
import type { ClockCondition, Clock } from "./types";

const HOUR_MS = 3_600_000;
const HOURS_AHEAD = 192;

const isWhole = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

function partOf(c: ClockCondition, clock: Clock): number | string {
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

// An hour range runs up to its last hour and a day range through it; both pass midnight or the new
// year when the last comes first.
function within(c: ClockCondition, at: number | string): Truth {
  const range = c.value;
  if (!Array.isArray(range) || range.length !== 2) return undefined;
  const [first, last] = range;
  if (c.clock === "day") {
    if (typeof first !== "string" || typeof last !== "string" || typeof at !== "string")
      return undefined;
    return first <= last ? at >= first && at <= last : at >= first || at <= last;
  }
  if (!isWhole(first) || !isWhole(last) || typeof at !== "number") return undefined;
  if (first === last) return true;
  return first < last ? at >= first && at < last : at >= first || at < last;
}

export function evaluateClock(c: ClockCondition, clock: Clock): Truth {
  const at = partOf(c, clock);
  let truth: Truth;
  if (c.operator === "within") truth = within(c, at);
  else if (c.operator === "isAnyOf")
    truth = Array.isArray(c.value) ? c.value.includes(at) : undefined;
  if (truth === undefined) return undefined;
  return c.negate ? !truth : truth;
}

/** The start of the local hour that holds `now`. */
export function hourStart(clock: Clock): number {
  const local = clock.now + clock.offsetMinutes * 60_000;
  return clock.now - (((local % HOUR_MS) + HOUR_MS) % HOUR_MS);
}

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
