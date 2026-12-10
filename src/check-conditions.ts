// The checks of a condition tree: its kind, groups, and filter conditions with their readings.
import { checkClock, checkField } from "./check-leaves";
import { type Checking, flagsOf, memberIs, type Members, note } from "./check-members";
import type { Condition, FilterCondition } from "./condition-types";
import { readFilter } from "./definitions";
import type { DiagnosticCode, DiagnosticPath } from "./diagnostic-types";
import { isRecord, kindOf, shown, visit } from "./diagnostics";
import { isNumber } from "./operands";
import { own } from "./own";
import { MAX_DEPTH } from "./tree";

type Path = DiagnosticPath;
type Check = (c: Members, path: Path, ctx: Checking, depth: number, open: object[]) => void;

const MATCHES = ["all", "any", "weighted", "count"];

// The kinds in the order the engine tells them apart, each by a member that marks it.
const KINDS = [
  ["filter", "filter"],
  ["clock", "clock"],
  ["group", "match"],
  ["requirements", "required"],
  ["requirements", "excluded"],
  ["field", "field"],
] as const;

function checkWeighted(c: Members, path: Path, ctx: Checking): void {
  const { weights, threshold } = c;
  const length = (c.conditions as unknown[]).length;
  const listed = Array.isArray(weights) && weights.length === length && weights.every(isNumber);
  if (weights !== undefined && !listed) note(ctx, "group.weights", [...path, "weights"]);
  if (threshold !== undefined && !isNumber(threshold)) {
    note(ctx, "group.threshold", [...path, "threshold"], { found: kindOf(threshold) });
  }
}

// A bound left out or null is the open one; another that is no whole number is reported.
function bound(c: Members, key: string, open: number, path: Path, ctx: Checking) {
  const stated = c[key];
  if (stated === undefined || stated === null) return open;
  if (Number.isInteger(stated)) return stated as number;
  note(ctx, "count.bound.invalid", [...path, key], {
    found: isNumber(stated) ? stated : kindOf(stated),
  });
  return undefined;
}

function checkCount(c: Members, path: Path, ctx: Checking): void {
  const n = (c.conditions as unknown[]).length;
  const low = bound(c, "atLeast", 0, path, ctx);
  const high = bound(c, "atMost", n, path, ctx);
  if (low === undefined || high === undefined) return;
  if (low > high || low > n || high < 0) note(ctx, "count.unreachable", path);
}

const JOINS: Readonly<Record<string, (c: Members, path: Path, ctx: Checking) => void>> = {
  weighted: checkWeighted,
  count: checkCount,
};

function checkJoin(c: Members, path: Path, ctx: Checking): void {
  if (!MATCHES.includes(c.match as string)) {
    note(ctx, "group.match", [...path, "match"], { expected: MATCHES, found: shown(c.match) });
  }
  // Inside a reading, a group without conditions is how a definition that always passes or
  // fails reads.
  if ((c.conditions as unknown[]).length === 0 && !ctx.at) note(ctx, "group.empty", path);
  own(JOINS, c.match as string)?.(c, path, ctx);
}

// The members of a group or a requirements condition, each at its path, one group deeper.
function checkMembers(
  c: Members,
  members: [unknown, Path][],
  path: Path,
  ctx: Checking,
  at: { depth: number; open: object[] },
): void {
  if (at.depth >= MAX_DEPTH && members.length > 0) {
    note(ctx, "condition.depth", path, { expected: MAX_DEPTH });
    return;
  }
  at.open.push(c);
  for (const [x, where] of members) checkCondition(x, where, ctx, at.depth + 1, at.open);
  at.open.pop();
}

const listed = (c: Members, key: string, path: Path): [unknown, Path][] =>
  Array.isArray(c[key]) ? (c[key] as unknown[]).map((x, i) => [x, [...path, key, i]]) : [];

const checkGroup: Check = (c, path, ctx, depth, open) => {
  if (open.includes(c)) return note(ctx, "condition.cycle", path);
  if (!memberIs(ctx, c, "conditions", path, "list", true)) return;
  flagsOf(ctx, c, ["negate"], path);
  checkJoin(c, path, ctx);
  checkMembers(c, listed(c, "conditions", path), path, ctx, { depth, open });
};

const checkRequirements: Check = (c, path, ctx, depth, open) => {
  if (open.includes(c)) return note(ctx, "condition.cycle", path);
  memberIs(ctx, c, "required", path, "list");
  memberIs(ctx, c, "excluded", path, "list");
  flagsOf(ctx, c, ["negate"], path);
  const members = [...listed(c, "required", path), ...listed(c, "excluded", path)];
  if (members.length === 0) note(ctx, "requirements.empty", path);
  checkMembers(c, members, path, ctx, { depth, open });
};

function unread(c: Members, ctx: Checking): DiagnosticCode | undefined {
  const definition = own(ctx.definitions.filters, c.filter as string);
  if (!definition) return "filter.undefined";
  return ctx.joined && !definition.joined ? "filter.notJoined" : undefined;
}

// A definition whose reading cannot run, as one not shaped as its types state, is unreadable.
function reading(c: Members, ctx: Checking): { read?: Condition; stop?: string } {
  try {
    return readFilter(c as unknown as FilterCondition, ctx.definitions, ctx.clock, ctx.joined);
  } catch {
    return {};
  }
}

function checkReading(c: Members, path: Path, ctx: Checking): void {
  if (!visit(ctx.f, path)) return;
  const { read, stop } = reading(c, ctx);
  if (read) {
    checkCondition(read, path, { ...ctx, at: path });
    return;
  }
  note(ctx, "filter.unreadable", stop === undefined ? path : [...path, "options", stop]);
}

const checkFilter: Check = (c, path, ctx) => {
  if (!memberIs(ctx, c, "filter", path, "text", true)) return;
  memberIs(ctx, c, "options", path, "record");
  flagsOf(ctx, c, ["negate"], path);
  const why = unread(c, ctx);
  if (why) return note(ctx, why, [...path, "filter"], { found: c.filter as string });
  // A filter condition left in a reading is one the reading could not read.
  if (ctx.at) return note(ctx, "filter.unreadable", path);
  checkReading(c, path, ctx);
};

const CHECKS: Readonly<Record<(typeof KINDS)[number][0], Check>> = {
  filter: checkFilter,
  clock: (c, path, ctx) => checkClock(c, path, ctx),
  group: checkGroup,
  requirements: checkRequirements,
  field: (c, path, ctx) => checkField(c, path, ctx),
};

/** Checks a condition as the engine reads it; `depth` counts the groups it is under. */
export function checkCondition(
  c: unknown,
  path: Path,
  ctx: Checking,
  depth = 0,
  open: object[] = [],
): void {
  if (!visit(ctx.f, ctx.at ?? path)) return;
  if (!isRecord(c)) {
    note(ctx, "shape", path, { expected: "record", found: kindOf(c) });
    return;
  }
  const kinds = [...new Set(KINDS.filter(([, marker]) => marker in c).map(([kind]) => kind))];
  const [kind = "field"] = kinds;
  if (kinds.length > 1) note(ctx, "condition.kinds", path, { expected: kind, found: kinds });
  CHECKS[kind](c, path, ctx, depth, open);
}
