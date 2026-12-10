// The checks of a request's rankings: each ranking's shape, its weights and its conditions, read
// whether a sort names the ranking or not.
import { type Checking, memberIs, note } from "./check-members";
import { checkCondition } from "./check-conditions";
import { holdsBeforeRanking } from "./check-sorts";
import type { DiagnosticPath } from "./diagnostic-types";
import { isRecord, kindOf, visit } from "./diagnostics";

type Path = DiagnosticPath;

function checkPreference(preference: unknown, path: Path, ctx: Checking): void {
  if (!isRecord(preference)) {
    note(ctx, "shape", path, { expected: "record", found: kindOf(preference) });
    return;
  }
  const { weight } = preference;
  if (weight !== undefined && !Number.isFinite(weight))
    note(ctx, "ranking.weight", [...path, "weight"], { found: kindOf(weight) });
  checkCondition(preference.condition, [...path, "condition"], ctx);
}

// The preferences of a ranking shaped as the types state.
function preferredOf(ranking: unknown, path: Path, ctx: Checking): readonly unknown[] | undefined {
  if (!isRecord(ranking)) {
    note(ctx, "shape", path, { expected: "record", found: kindOf(ranking) });
    return undefined;
  }
  return memberIs(ctx, ranking, "preferred", path, "list", true)
    ? (ranking.preferred as readonly unknown[])
    : undefined;
}

function checkRanking(id: string, ranking: unknown, ctx: Checking): void {
  const path = ["rankings", id];
  if (!visit(ctx.f, path)) return;
  if (holdsBeforeRanking(id, ctx)) note(ctx, "ranking.shadowed", path, { found: id });
  const preferred = preferredOf(ranking, path, ctx);
  if (!preferred) return;
  if (preferred.length === 0) note(ctx, "ranking.empty", path);
  for (const [i, p] of preferred.entries()) checkPreference(p, [...path, "preferred", i], ctx);
}

/** Every ranking the request carries. */
export function checkRankings(ctx: Checking): void {
  for (const [id, ranking] of Object.entries(ctx.rankings)) checkRanking(id, ranking, ctx);
}
