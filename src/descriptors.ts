// The built-in operators of field conditions, each with its test and examples, in the order of the
// operators each field type offers.
import { dayEnd, dayStart, localDay } from "./cells";
import type { Truth } from "./condition-types";
import type { OperandShape } from "./operands";
import type { OperatorContext, OperatorDescriptor } from "./operator-types";
import { patternOf } from "./patterns";
import type { Clock, FieldType } from "./snapshot-types";

type Kind = FieldType["kind"];

/** A built-in descriptor, with its name, types and operand kept as written for the types of
 *  `OPERATORS` and of authoring. */
export interface BuiltIn<N extends string, K extends Kind, S extends OperandShape = OperandShape>
  extends OperatorDescriptor {
  readonly name: N;
  readonly types: readonly K[];
  readonly operand: S;
}

const described = <N extends string, K extends Kind, S extends OperandShape>(
  d: BuiltIn<N, K, S>,
): BuiltIn<N, K, S> => d;

const NUMBERS = ["number", "percentage", "duration"] as const;
const DAYS = ["date", "datetime"] as const;
const EVERY = ["boolean", ...NUMBERS, "enum", "string", ...DAYS, "set"] as const;

const COMPARISONS = [
  ["lessThan", (have: number, want: number) => have < want, "less than", [4, 5], [5, 5]],
  ["lessThanOrEqual", (have: number, want: number) => have <= want, "at most", [5, 5], [6, 5]],
  ["greaterThan", (have: number, want: number) => have > want, "greater than", [6, 5], [5, 5]],
  ["greaterThanOrEqual", (have: number, want: number) => have >= want, "at least", [5, 5], [4, 5]],
] as const;

const numberComparisons = COMPARISONS.map(([name, compare, words, passes, fails]) =>
  described({
    name,
    types: NUMBERS,
    operand: "number",
    summary: `Passes a number ${words} the operand.`,
    examples: [
      { have: passes[0], want: passes[1], gives: true },
      { have: fails[0], want: fails[1], gives: false },
    ],
    test: compare,
  }),
);

// On a `datetime` the comparisons read a time; a day is no time.
const timeComparisons = COMPARISONS.map(([name, compare, words, passes, fails]) =>
  described({
    name,
    types: ["datetime"],
    operand: "number",
    summary: `Passes a time ${words} the operand, in milliseconds since the epoch.`,
    examples: [
      { have: passes[0], want: passes[1], gives: true },
      { have: fails[0], want: fails[1], gives: false },
      { have: "2026-01-05", want: 5, gives: "unknown" },
    ],
    test: (have: number | string, want: number): Truth =>
      typeof have === "number" ? compare(have, want) : undefined,
  }),
);

type Span = readonly [start: number, end: number];
type Offset = Pick<Clock, "offsetMinutes">;

// A test receives the clock members its descriptor states, which are all a day test reads.
const offsetOf = (context: OperatorContext) => context.clock as Offset;
const clockOf = (context: OperatorContext) => context.clock as Clock;

function span(first: string, last: string, clock: Offset): Span | undefined {
  const start = dayStart(first, clock);
  const end = dayEnd(last, clock);
  return start === undefined || end === undefined ? undefined : [start, end];
}

type Judge = (at: number, span: Span, isTime: boolean) => boolean;

function onDays(have: number | string, bounds: Span | undefined, clock: Offset, judge: Judge) {
  const at = typeof have === "number" ? have : dayStart(have, clock);
  if (bounds === undefined || at === undefined) return undefined;
  return judge(at, bounds, typeof have === "number");
}

// A time before or after a span is judged against its start or its end; a day after one, against
// its start.
const BEFORE: Judge = (at, [start]) => at < start;
const AFTER: Judge = (at, [start, end], isTime) => (isTime ? at > end : at > start);
const WITHIN: Judge = (at, [start, end]) => at >= start && at <= end;

const onDay =
  (judge: Judge) =>
  (have: number | string, want: string, context: OperatorContext): Truth =>
    onDays(have, span(want, want, offsetOf(context)), offsetOf(context), judge);

function inLastDays(have: number | string, want: number, context: OperatorContext): Truth {
  const clock = clockOf(context);
  return onDays(have, span(localDay(clock, want), localDay(clock), clock), clock, WITHIN);
}

// Members compare folded, and a number asked for reads as its decimal text.
function holds(have: readonly string[], fold: (text: string) => string) {
  const held = new Set(have.map(fold));
  return (member: string | number) => held.has(fold(String(member)));
}

const NOON = { now: Date.UTC(2026, 0, 10, 12), offsetMinutes: 0 };

/** The built-in descriptors. */
export const BUILT_INS = [
  described({
    name: "equals",
    types: ["boolean"],
    operand: "flag",
    summary: "Passes the flag the operand states.",
    examples: [
      { have: true, want: true, gives: true },
      { have: false, want: true, gives: false },
    ],
    test: (have: boolean, want: boolean) => have === want,
  }),
  described({
    name: "equals",
    types: NUMBERS,
    operand: "number",
    summary: "Passes the number the operand states.",
    examples: [
      { have: 5, want: 5, gives: true },
      { have: 5, want: 6, gives: false },
    ],
    test: (have: number, want: number) => have === want,
  }),
  ...numberComparisons,
  described({
    name: "between",
    types: NUMBERS,
    operand: "numberPair",
    summary: "Passes a number from the first of the pair to the second, both included.",
    examples: [
      { have: 10, want: [1, 10], gives: true },
      { have: 11, want: [1, 10], gives: false },
    ],
    test: (have: number, want: readonly number[]) =>
      have >= (want[0] as number) && have <= (want[1] as number),
  }),
  described({
    name: "isAnyOf",
    types: NUMBERS,
    operand: "numberList",
    summary: "Passes a number of the list.",
    examples: [
      { have: 3, want: [1, 3], gives: true },
      { have: 3, want: [2], gives: false },
      { have: 3, want: [1, "3"], gives: "unknown" },
    ],
    test: (have: number, want: readonly number[]) => want.includes(have),
  }),
  described({
    name: "isAnyOf",
    types: ["enum"],
    operand: "textList",
    summary: "Passes a value that is, as written, one of the list.",
    examples: [
      { have: "done", want: ["done"], gives: true },
      { have: "done", want: ["Done", "reading"], gives: false },
    ],
    test: (have: string, want: readonly string[]) => want.includes(have),
  }),
  described({
    name: "contains",
    types: ["string"],
    operand: "text",
    summary: "Passes a text that holds the operand, both folded.",
    examples: [
      { have: "The Hobbit", want: "hob", gives: true },
      { have: "The Hobbit", want: "hob", matchCase: true, gives: false },
      { have: "The Hobbit", want: "ring", gives: false },
    ],
    test: (have: string, want: string, { fold }: OperatorContext) =>
      fold(have).includes(fold(want)),
  }),
  described({
    name: "startsWith",
    types: ["string"],
    operand: "text",
    summary: "Passes a text that starts with the operand, both folded.",
    examples: [
      { have: "The Hobbit", want: "the", gives: true },
      { have: "The Hobbit", want: "hob", gives: false },
    ],
    test: (have: string, want: string, { fold }: OperatorContext) =>
      fold(have).startsWith(fold(want)),
  }),
  described({
    name: "matches",
    types: ["string"],
    operand: "pattern",
    summary: "Passes a text the regular expression matches, as stored and without case.",
    examples: [
      { have: "The Hobbit", want: "^the", gives: true },
      { have: "The Hobbit", want: "^the", matchCase: true, gives: false },
      { have: "The Hobbit", want: "(", gives: "unknown" },
    ],
    test: (have: string, want: string, { matchCase }: OperatorContext) =>
      patternOf(want, matchCase)?.test(have),
  }),
  described({
    name: "isAnyOf",
    types: ["string"],
    operand: "textList",
    summary: "Passes a text equal to one of the list, all folded.",
    examples: [
      { have: "Émile", want: ["emile"], matchMarks: false, gives: true },
      { have: "Émile", want: ["emile"], gives: false },
    ],
    test: (have: string, want: readonly string[], { fold }: OperatorContext) =>
      want.map(fold).includes(fold(have)),
  }),
  described({
    name: "before",
    types: DAYS,
    operand: "day",
    clock: ["offsetMinutes"],
    summary: "Passes a time before the day starts, or an earlier day.",
    examples: [
      { have: "2026-01-04", want: "2026-01-05", gives: true },
      { have: "2026-01-05", want: "2026-01-05", gives: false },
      {
        have: Date.UTC(2026, 0, 4, 23),
        want: "2026-01-05",
        type: { kind: "datetime" },
        gives: true,
      },
    ],
    test: onDay(BEFORE),
  }),
  described({
    name: "after",
    types: DAYS,
    operand: "day",
    clock: ["offsetMinutes"],
    summary: "Passes a time after the day ends, or a later day.",
    examples: [
      { have: "2026-01-06", want: "2026-01-05", gives: true },
      { have: "2026-01-05", want: "2026-01-05", gives: false },
      {
        have: Date.UTC(2026, 0, 5, 12),
        want: "2026-01-05",
        type: { kind: "datetime" },
        gives: false,
      },
    ],
    test: onDay(AFTER),
  }),
  described({
    name: "between",
    types: DAYS,
    operand: "dayPair",
    clock: ["offsetMinutes"],
    summary:
      "Passes a time or a day from the start of the first day through the end of the second.",
    examples: [
      { have: "2026-01-05", want: ["2026-01-01", "2026-01-31"], gives: true },
      { have: "2026-02-01", want: ["2026-01-01", "2026-01-31"], gives: false },
    ],
    test: (have: number | string, want: readonly string[], context: OperatorContext): Truth => {
      const clock = offsetOf(context);
      return onDays(have, span(want[0] as string, want[1] as string, clock), clock, WITHIN);
    },
  }),
  described({
    name: "withinLastDays",
    types: DAYS,
    operand: "dayCount",
    clock: ["now", "offsetMinutes"],
    summary: "Passes a time or a day from that many days before the clock's day through that day.",
    examples: [
      { have: "2026-01-03", want: 7, clock: NOON, gives: true },
      { have: "2026-01-02", want: 7, clock: NOON, gives: false },
    ],
    test: inLastDays,
  }),
  ...timeComparisons,
  described({
    name: "has",
    types: ["set"],
    operand: "member",
    summary: "Passes a set that holds the member, folded.",
    examples: [
      { have: ["Fantasy", "Classic"], want: "fantasy", gives: true },
      { have: ["1994"], want: 1994, gives: true },
      { have: ["Fantasy"], want: "Horror", gives: false },
    ],
    test: (have: readonly string[], want: string | number, { fold }: OperatorContext) => {
      const asked = fold(String(want));
      return have.some((member) => fold(member) === asked);
    },
  }),
  described({
    name: "hasAnyOf",
    types: ["set"],
    operand: "memberList",
    summary: "Passes a set that holds a member of the list, folded; none with an empty list.",
    examples: [
      { have: ["a", "b"], want: ["b", "c"], gives: true },
      { have: ["a", "b"], want: [], gives: false },
    ],
    test: (have: readonly string[], want: readonly (string | number)[], c: OperatorContext) =>
      want.some(holds(have, c.fold)),
  }),
  described({
    name: "hasAllOf",
    types: ["set"],
    operand: "memberList",
    summary: "Passes a set that holds every member of the list, folded; all with an empty list.",
    examples: [
      { have: ["a", "b"], want: ["a", "b"], gives: true },
      { have: ["a", "b"], want: ["a", "c"], gives: false },
      { have: ["a"], want: [], gives: true },
    ],
    test: (have: readonly string[], want: readonly (string | number)[], c: OperatorContext) =>
      want.every(holds(have, c.fold)),
  }),
  described({
    name: "isEmpty",
    types: ["set"],
    operand: "none",
    summary: "Passes a set with no member.",
    examples: [
      { have: [], gives: true },
      { have: ["a"], gives: false },
    ],
    test: (have: readonly string[]) => have.length === 0,
  }),
  described({
    name: "isKnown",
    types: EVERY,
    operand: "none",
    reads: "state",
    summary: "Passes an item whose cell is known.",
    examples: [
      { have: true, gives: true },
      { have: false, gives: false },
    ],
    test: (known: boolean) => known,
  }),
  described({
    name: "isUnknown",
    types: EVERY,
    operand: "none",
    reads: "state",
    summary: "Passes an item whose cell is not known.",
    examples: [
      { have: false, gives: true },
      { have: true, gives: false },
    ],
    test: (known: boolean) => !known,
  }),
];
