import { describe, expect, it } from "vitest";
import {
  type Clock,
  type Condition,
  type Definitions,
  evaluate,
  expandCondition,
  nextChange,
} from "../src";
import { world } from "./items";
import { noon, snapshotOf } from "./snapshot";

const s = snapshotOf({ seen: { kind: "datetime" } }, { 1: { seen: 0 } });
const at = (iso: string, offsetMinutes = 0): Clock => ({
  now: Date.parse(`${iso}Z`),
  offsetMinutes,
});
const on = (c: object, clock: Clock) => evaluate(c as Condition, 1, s, clock);

describe("the clock's local time", () => {
  const lateThursday = "2026-10-15T23:30:00";
  const lists = (clock: string, value: unknown[], offsetMinutes: number) =>
    on({ clock, operator: "isAnyOf", value }, at(lateThursday, offsetMinutes));

  it("tests the hour, the weekday, the month and the day at the clock's offset", () => {
    expect([lists("hour", [23], 0), lists("hour", [23], 60)]).toEqual([true, false]);
    expect([lists("weekday", [4], 0), lists("weekday", [5], 60)]).toEqual([true, true]);
    expect([lists("day", ["10-15"], 0), lists("day", ["10-16"], 60)]).toEqual([true, true]);
    expect(lists("day", ["10-15"], -24 * 60)).toBe(false);
  });

  it("starts the month and the year where the local day does", () => {
    const newYearsEve = at("2026-12-31T23:30:00", 60);
    expect(on({ clock: "month", operator: "isAnyOf", value: [1] }, newYearsEve)).toBe(true);
    expect(on({ clock: "day", operator: "isAnyOf", value: ["01-01"] }, newYearsEve)).toBe(true);
  });
});

describe("a range on the weekday or the month", () => {
  const within = (clock: string, value: unknown[], iso: string) =>
    on({ clock, operator: "within", value }, at(iso));
  const thursday = "2026-10-15T12:00:00";
  const friday = "2026-10-16T12:00:00";
  const sunday = "2026-10-18T12:00:00";

  it("runs up to its last value, not through it", () => {
    expect([within("weekday", [1, 5], thursday), within("weekday", [1, 5], friday)]).toEqual([
      true,
      false,
    ]);
    expect(within("month", [10, 12], "2026-12-01T12:00:00")).toBe(false);
  });

  it("wraps when the last value is the smaller", () => {
    expect(within("weekday", [5, 1], sunday)).toBe(true);
    expect(within("weekday", [5, 1], thursday)).toBe(false);
    expect(within("month", [11, 2], "2027-01-10T12:00:00")).toBe(true);
  });

  it("passes every value when its ends are equal", () => {
    expect(within("weekday", [3, 3], sunday)).toBe(true);
    expect(within("month", [7, 7], thursday)).toBe(true);
  });

  it("compares ends outside the part's range as given", () => {
    expect(within("hour", [-5, 99], thursday)).toBe(true);
    expect(within("hour", [11.5, 12.5], thursday)).toBe(true);
    expect(within("month", [13, 20], thursday)).toBe(false);
    expect(within("day", ["0", "9"], thursday)).toBe(true);
    expect(within("day", ["a", "z"], thursday)).toBe(false);
  });
});

describe("a clock condition that does not fit", () => {
  const misfits: [string, object][] = [
    ["another operator", { clock: "hour", operator: "equals", value: 12 }],
    ["no list", { clock: "weekday", operator: "isAnyOf", value: 4 }],
    ["a pair of mixed kinds", { clock: "hour", operator: "within", value: [9, "17"] }],
    ["three ends", { clock: "hour", operator: "within", value: [9, 12, 17] }],
    ["numbers for the day", { clock: "day", operator: "within", value: [1001, 1031] }],
  ];

  it.each(misfits)("is unknown for %s, negated or not", (_, condition) => {
    const noon = at("2026-10-15T12:00:00");
    expect(on(condition, noon)).toBeUndefined();
    expect(on({ ...condition, negate: true }, noon)).toBeUndefined();
  });
});

describe("the next change", () => {
  const now = at("2026-10-15T15:20:00");
  const day = (value: string): Condition => ({ clock: "day", operator: "isAnyOf", value: [value] });
  const fromHour = (first: number): Condition => ({
    clock: "hour",
    operator: "within",
    value: [first, 24],
  });
  const both = (...conditions: Condition[]): Condition => ({ match: "all", conditions });

  it("is the start of the local hour at which the answer differs", () => {
    const india = { ...now, offsetMinutes: 330 };
    expect(nextChange(fromHour(22), 1, s, india)).toBe(Date.parse("2026-10-15T16:30:00Z"));
  });

  it("looks 192 hours ahead and no further", () => {
    const last = Date.parse("2026-10-23T15:00:00Z");
    expect(nextChange(both(day("10-23"), fromHour(15)), 1, s, now)).toBe(last);
    expect(nextChange(both(day("10-23"), fromHour(16)), 1, s, now)).toBeUndefined();
    expect(nextChange(day("10-25"), 1, s, now)).toBeUndefined();
  });

  it("counts a change between unknown and an answer", () => {
    const unknownAtNight: Condition = {
      match: "all",
      conditions: [fromHour(18), { field: "nothing", operator: "equals", value: 1 }],
    };
    expect(nextChange(unknownAtNight, 1, s, now)).toBe(Date.parse("2026-10-15T18:00:00Z"));
  });

  it("stops at a group that holds itself", () => {
    const conditions: Condition[] = [fromHour(18)];
    const holding: Condition = { match: "any", conditions };
    conditions.push(holding);
    expect(nextChange(holding, 1, s, now)).toBe(Date.parse("2026-10-15T18:00:00Z"));
  });

  it("gives nothing for an answer that never changes", () => {
    const always: Condition = { clock: "hour", operator: "within", value: [5, 5] };
    expect(nextChange(always, 1, s, now)).toBeUndefined();
  });

  it("follows a field tested against the clock's day to the local midnight", () => {
    const recent: Condition = { field: "seen", operator: "withinLastDays", value: 0 };
    const today = snapshotOf({ seen: { kind: "datetime" } }, { 1: { seen: now.now } });
    expect(evaluate(recent, 1, today, now)).toBe(true);
    expect(nextChange(recent, 1, today, now)).toBe(Date.parse("2026-10-16T00:00:00Z"));
  });

  it("reads no filter condition through its definition", () => {
    expect(nextChange({ filter: "evenings" }, 1, s, now)).toBeUndefined();
    expect(nextChange(both({ filter: "evenings" }), 1, s, now)).toBeUndefined();
  });
});

describe("clock conditions", () => {
  const empty = world({ 0: {} });
  const on = (c: Condition, iso: string, offsetMinutes = 0) =>
    evaluate(c, 0, empty, { now: Date.parse(iso), offsetMinutes });
  const hours = (first: unknown, last: unknown): Condition => ({
    clock: "hour",
    operator: "within",
    value: [first, last],
  });

  it("passes an hour range up to its last hour, past midnight, and all day when the ends meet", () => {
    expect(on(hours(9, 17), "2026-10-15T09:00:00Z")).toBe(true);
    expect(on(hours(9, 17), "2026-10-15T17:00:00Z")).toBe(false);
    expect(on(hours(22, 2), "2026-10-15T01:30:00Z")).toBe(true);
    expect(on(hours(22, 2), "2026-10-15T12:00:00Z")).toBe(false);
    expect(on(hours(5, 5), "2026-10-15T12:00:00Z")).toBe(true);
    expect(on(hours(9, 17), "2026-10-15T07:00:00Z", 180)).toBe(true);
  });

  it("lists weekdays and months, and passes a day range through its last day and the new year", () => {
    const thursday = "2026-10-15T12:00:00Z";
    expect(on({ clock: "weekday", operator: "isAnyOf", value: [4] }, thursday)).toBe(true);
    expect(on({ clock: "weekday", operator: "isAnyOf", value: [0, 6] }, thursday)).toBe(false);
    expect(on({ clock: "month", operator: "isAnyOf", value: [10] }, thursday)).toBe(true);
    const october: Condition = { clock: "day", operator: "within", value: ["10-01", "10-31"] };
    expect(on(october, "2026-10-31T23:00:00Z")).toBe(true);
    const winter: Condition = { clock: "day", operator: "within", value: ["12-20", "01-05"] };
    expect([on(winter, "2026-12-25T12:00:00Z"), on(winter, "2027-01-05T12:00:00Z")]).toEqual([
      true,
      true,
    ]);
    expect(on(winter, "2027-01-06T12:00:00Z")).toBe(false);
  });

  it("is unknown for a value that does not fit, and negates the rest", () => {
    expect(on(hours("9", 17), "2026-10-15T12:00:00Z")).toBeUndefined();
    expect(on({ clock: "weekday", operator: "isAnyOf", value: 4 }, "2026-10-15T12:00:00Z")).toBe(
      undefined,
    );
    expect(on({ ...hours(9, 17), negate: true } as Condition, "2026-10-15T12:00:00Z")).toBe(false);
  });

  it("reads a list of stored options and the properties of each member of a stored list", () => {
    const defs: Definitions = {
      filters: {
        window: {
          condition: {
            clock: "hour",
            operator: "within",
            value: [
              { option: "start", default: 0 },
              { option: "end", default: 0 },
            ],
          },
        },
        anyRange: {
          condition: {
            match: "any",
            conditions: {
              option: "ranges",
              each: {
                clock: "day",
                operator: "within",
                value: [{ member: "start" }, { member: "end" }],
              },
            },
          },
        },
      },
    };
    const read = (filter: string, options: Record<string, unknown>, iso: string) =>
      on(
        expandCondition({ filter, options }, defs, { now: Date.parse(iso), offsetMinutes: 0 }),
        iso,
      );
    expect(read("window", { start: "14", end: 18 }, "2026-10-15T15:00:00Z")).toBe(true);
    const ranges = [{ start: "10-01" }, { start: "12-20", end: "01-05" }];
    expect(read("anyRange", { ranges }, "2026-10-15T12:00:00Z")).toBe(false);
    expect(read("anyRange", { ranges }, "2026-12-24T12:00:00Z")).toBe(true);
  });

  it("finds the next local hour at which a condition changes, and none without a clock", () => {
    const at = { now: Date.parse("2026-10-15T15:20:00Z"), offsetMinutes: 0 };
    expect(nextChange(hours(9, 18), 0, empty, at)).toBe(Date.parse("2026-10-15T18:00:00Z"));
    expect(nextChange(hours(5, 5), 0, empty, at)).toBeUndefined();
    const flag: Condition = { field: "item.added", operator: "isKnown" };
    expect(nextChange(flag, 0, empty, at)).toBeUndefined();
    const shifted = { ...at, offsetMinutes: 330 };
    expect(nextChange(hours(9, 21), 0, empty, shifted)).toBe(Date.parse("2026-10-15T15:30:00Z"));
  });
});

describe("clock conditions at their edges", () => {
  const on = (c: object) => evaluate(c as Condition, 1, world({ 1: {} }), noon);

  it("is unknown for a range that is not a pair of fitting values", () => {
    expect(on({ clock: "hour", operator: "within", value: [9] })).toBeUndefined();
    expect(on({ clock: "hour", operator: "within", value: ["9", "17"] })).toBeUndefined();
    expect(on({ clock: "day", operator: "within", value: [9, 17] })).toBeUndefined();
    expect(on({ clock: "hour", operator: "isAnyOf", value: 12 })).toBeUndefined();
    expect(on({ clock: "hour", operator: "equals", value: 12 })).toBeUndefined();
  });

  it("passes a day range that wraps the new year", () => {
    const wrap = { clock: "day", operator: "within", value: ["12-20", "01-10"] } as const;
    expect(on(wrap)).toBe(false);
    expect(on({ ...wrap, value: ["10-01", "10-31"] })).toBe(true);
  });
});
