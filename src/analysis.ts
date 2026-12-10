// What a request reads, and how long a condition's answer holds as time passes, both found
// without resolving anything.
import type { ClockMember, Dependencies, Hold } from "./analysis-types";
import { lastHourCompared, nextHourChange } from "./clock";
import type { Condition, Truth } from "./condition-types";
import { evaluate, readerAt } from "./conditions";
import type { Definitions } from "./definition-types";
import { expandCondition } from "./definitions";
import {
  noReads,
  type Reading,
  type Reads,
  readCondition,
  readNameDedupe,
  readSort,
  readSource,
} from "./reads";
import type { Request } from "./request-types";
import type { Clock, Schema, Snapshot } from "./snapshot-types";
import { own } from "./own";
import { anyIn, isFilter, type Leaf } from "./tree";

type Members = Readonly<Record<string, unknown>>;

const EPOCH: Clock = { now: 0, offsetMinutes: 0 };
const ALWAYS: Hold = { kind: "always" };

const isRecord = (v: unknown): v is Members => !!v && typeof v === "object" && !Array.isArray(v);
const recordOr = (v: unknown): Members => (isRecord(v) ? v : {});
const isNumber = (v: unknown): boolean => typeof v === "number" && Number.isFinite(v);

function clockOf(r: Members): Clock {
  const clock = recordOr(r.clock);
  return isNumber(clock.now) && isNumber(clock.offsetMinutes) ? (clock as unknown as Clock) : EPOCH;
}

function reading(r: Members, schema: Members, definitions: unknown): Reading {
  return {
    reads: noReads(),
    fields: recordOr(schema.fields),
    roles: recordOr(schema.roles),
    definitions: recordOr(definitions) as Definitions,
    families: recordOr(r.families),
    orders: recordOr(r.orders),
    rankings: recordOr(r.rankings),
    clock: clockOf(r),
  };
}

const sorted = (names: Set<string>): string[] => [...names].sort();

function listed(reads: Reads): Dependencies {
  const clock: ClockMember[] = [];
  if (reads.now) clock.push("now");
  if (reads.offset) clock.push("offsetMinutes");
  return {
    fields: sorted(reads.fields),
    orders: sorted(reads.orders),
    filters: sorted(reads.filters),
    sorts: sorted(reads.sorts),
    clock,
  };
}

/**
 * The fields, provider orders, filter types, sort definitions and clock members a request reads,
 * read through its definitions, against the schema of the snapshots it will meet. It reads no
 * cell and never throws; a part not shaped as the types state names nothing.
 */
export function dependencies<Id extends number | string = number>(
  request: Request<Id>,
  schema: Schema,
): Dependencies {
  const r = recordOr(request);
  const read = reading(r, recordOr(schema), r.definitions);
  for (const sort of [r.sort, r.manualBase, r.nameSort]) readSort(sort, read);
  readSource(r.source, read);
  if (r.dedupeByName === true) readNameDedupe(read);
  return listed(read.reads);
}

// Whether a filter condition is one the definitions read.
const definedIn =
  (definitions: Definitions) =>
  (x: Leaf): boolean =>
    isFilter(x) && own(definitions.filters, x.filter) !== undefined;

// A condition that names no filter type the definitions read is the same at every hour, so it is
// read once.
function answerAt<Id extends number | string>(
  c: Condition,
  item: Id,
  s: Snapshot<Id>,
  definitions: Definitions,
  clock: Clock,
): (when: Clock) => Truth {
  if (anyIn(c, definedIn(definitions)))
    return (when) => evaluate(expandCondition(c, definitions, when), item, s, when);
  return readerAt(expandCondition(c, definitions, clock), item, s);
}

/**
 * How long a condition's answer for an item holds, compared at the start of each local hour up to
 * eight days ahead with the offset kept. Given definitions, the condition is read through them at
 * each hour; without them a filter condition stays unread.
 */
export function holdsUntil<Id extends number | string = number>(
  c: Condition,
  item: Id,
  s: Snapshot<Id>,
  clock: Clock,
  definitions: Definitions = {},
): Hold {
  const read = reading({ clock }, recordOr(s), definitions);
  readCondition(c, read);
  if (!read.reads.now) return ALWAYS;
  const at = nextHourChange(clock, answerAt(c, item, s, definitions, clock));
  if (at !== undefined) return { kind: "changes", at };
  return read.reads.drifts ? { kind: "horizon", at: lastHourCompared(clock) } : ALWAYS;
}

/** The first start of a local hour at which the answer changes, as {@link holdsUntil} finds it. */
export function nextChange<Id extends number | string = number>(
  c: Condition,
  item: Id,
  s: Snapshot<Id>,
  clock: Clock,
  definitions?: Definitions,
): number | undefined {
  const hold = holdsUntil(c, item, s, clock, definitions);
  return hold.kind === "changes" ? hold.at : undefined;
}
