// Validation of a request against a schema: the findings as data, never a throw, and nothing read
// of any item's cells.
import {
  type Checking,
  checkIds,
  flagsOf,
  memberIn,
  memberIs,
  type Members,
  note,
  recordOr,
} from "./check-members";
import { checkFamilies } from "./check-policy";
import { checkRankings } from "./check-rankings";
import { checkSort } from "./check-sorts";
import { CHOICES, collatorOf, FLAGS } from "./collation";
import { checkSource } from "./check-sources";
import type { Definitions } from "./definition-types";
import type { Diagnostic, ValidationOptions } from "./diagnostic-types";
import { add, type Findings, findings, isRecord, kindOf, ordered, shown } from "./diagnostics";
import { isNumber } from "./operands";
import { own } from "./own";
import type { Clock, Schema } from "./snapshot-types";

const EPOCH: Clock = { now: 0, offsetMinutes: 0 };

function clockOf(r: Members, f: Findings): Clock {
  if (!memberIs({ f }, r, "clock", [], "record", true)) return EPOCH;
  const clock = r.clock as Members;
  const now = memberIs({ f }, clock, "now", ["clock"], "number", true);
  const offset = memberIs({ f }, clock, "offsetMinutes", ["clock"], "number", true);
  const usable = now && offset && isNumber(clock.now) && isNumber(clock.offsetMinutes);
  return usable ? (clock as unknown as Clock) : EPOCH;
}

function definitionsOf(r: Members, f: Findings): Definitions {
  if (!memberIs({ f }, r, "definitions", [], "record")) return {};
  const given = r.definitions as Members;
  const filters = memberIs({ f }, given, "filters", ["definitions"], "record");
  const sorts = memberIs({ f }, given, "sorts", ["definitions"], "record");
  return {
    ...(filters ? { filters: given.filters } : {}),
    ...(sorts ? { sorts: given.sorts } : {}),
  } as Definitions;
}

function checking(r: Members, schema: Members, f: Findings): Checking {
  return {
    f,
    fields: recordOr(schema.fields),
    roles: recordOr(schema.roles),
    definitions: definitionsOf(r, f),
    orders: memberIs({ f }, r, "orders", [], "record") ? (r.orders as Members) : {},
    rankings: memberIs({ f }, r, "rankings", [], "record") ? (r.rankings as Members) : {},
    families: memberIs({ f }, r, "families", [], "record") ? (r.families as Members) : {},
    clock: clockOf(r, f),
    joined: false,
    ids: { mixed: false },
  };
}

function checkLimit(r: Members, ctx: Checking): void {
  if (!memberIs(ctx, r, "limit", [], "number", true)) return;
  if (!((r.limit as number) > 0)) note(ctx, "limit.nothing", ["limit"], { found: shown(r.limit) });
}

function checkMembers(r: Members, ctx: Checking): void {
  checkLimit(r, ctx);
  memberIs(ctx, r, "viewId", [], "text", true);
  memberIs(ctx, r, "seed", [], "number", true);
  memberIs(ctx, r, "unnamedPrefix", [], "text");
  flagsOf(ctx, r, ["dedupeByName", "bounded"], []);
  if (r.dedupeByName === true && own(ctx.roles, "name") === undefined) {
    note(ctx, "role.missing", ["dedupeByName"], { expected: "name" });
  }
}

// The request's own lists of ids, each at its member, then the provider orders.
function checkLists(r: Members, ctx: Checking): void {
  const lists = { manualOrder: r.manualOrder, pinned: r.pinned, hidden: r.hidden };
  for (const [key, ids] of Object.entries(lists)) checkIds(ids, [key], ctx);
  for (const [key, ids] of Object.entries(ctx.orders)) checkIds(ids, ["orders", key], ctx);
}

function checkCollation(r: Members, ctx: Checking): void {
  if (!memberIs(ctx, r, "collation", [], "record")) return;
  const c = r.collation as Members;
  const path = ["collation"];
  memberIs(ctx, c, "locale", path, "text", true);
  for (const [key, values] of Object.entries(CHOICES)) memberIn(ctx, c, key, path, values);
  flagsOf(ctx, c, FLAGS, path);
  if (collatorOf(c) === null) {
    note(ctx, "collation.locale", [...path, "locale"], { found: shown(c.locale) });
  }
}

function checkRequest(r: Members, schema: Members, f: Findings): void {
  const ctx = checking(r, schema, f);
  checkMembers(r, ctx);
  checkCollation(r, ctx);
  checkLists(r, ctx);
  checkFamilies(ctx);
  checkSort(r.sort, ["sort"], ctx);
  checkSort(r.manualBase, ["manualBase"], ctx);
  checkSort(r.nameSort, ["nameSort"], ctx, true);
  checkSource(r.source, ["source"], ctx);
  checkRankings(ctx);
}

/**
 * The findings of a request read against a schema, a snapshot serving as one. An empty list means
 * nothing was found. It never throws and changes nothing it is given.
 *
 * @example
 * ```ts
 * const problems = validateRequest(JSON.parse(stored), schema);
 * if (problems.some((d) => d.severity === "error")) return;
 * ```
 */
export function validateRequest(
  request: unknown,
  schema: Schema,
  options?: ValidationOptions,
): Diagnostic[] {
  const f = findings(options);
  if (isRecord(request)) checkRequest(request, recordOr(schema), f);
  else add(f, "shape", [], { expected: "record", found: kindOf(request) });
  return ordered(f);
}
