// The checks of a source and of every source and condition below it.
import { checkCondition } from "./check-conditions";
import {
  type Checking,
  checkIds,
  flagsOf,
  memberIn,
  memberIs,
  type Members,
  note,
} from "./check-members";
import { checkPolicy } from "./check-policy";
import { checkSort } from "./check-sorts";
import { MAX_COMPOSITE_DEPTH } from "./composites";
import type { DiagnosticPath } from "./diagnostic-types";
import { isRecord, kindOf, visit } from "./diagnostics";
import { own } from "./own";

type Path = DiagnosticPath;
type Check = (s: Members, path: Path, ctx: Checking, depth: number, open: object[]) => void;

function conditionAt(of: Members, key: string, path: Path, ctx: Checking, joined = false) {
  if (of[key] !== undefined) checkCondition(of[key], [...path, key], { ...ctx, joined });
}

// A family the request does not declare leaves the source with the plain choices.
function checkFamily(s: Members, path: Path, ctx: Checking): void {
  if (!memberIs(ctx, s, "family", path, "text")) return;
  const family = s.family as string;
  if (own(ctx.families, family) === undefined) {
    note(ctx, "family.undeclared", [...path, "family"], { found: family });
  }
}

const checkProvided: Check = (s, path, ctx) => {
  memberIs(ctx, s, "id", path, "text", true);
  checkFamily(s, path, ctx);
  memberIn(ctx, s, "state", path, ["error", "offline"]);
  memberIs(ctx, s, "total", path, "number");
  flagsOf(ctx, s, ["keepsHidden"], path);
  checkIds(s.items, [...path, "items"], ctx);
  conditionAt(s, "childFilter", path, ctx);
  conditionAt(s, "condition", path, ctx);
  checkPolicy(s, path, ctx);
};

const checkFiltered: Check = (s, path, ctx) => {
  conditionAt(s, "condition", path, ctx);
  checkSort(s.sort, [...path, "sort"], ctx);
  checkPolicy(s, path, ctx);
};

function checkChild(child: unknown, path: Path, ctx: Checking, depth: number, open: object[]) {
  if (!isRecord(child))
    return note(ctx, "shape", path, { expected: "record", found: kindOf(child) });
  checkSource(child.source, [...path, "source"], ctx, depth + 1, open);
  checkSort(child.sort, [...path, "sort"], ctx);
  memberIs(ctx, child, "limit", path, "number");
  checkIds(child.placed, [...path, "placed"], ctx);
}

function checkChildren(s: Members, path: Path, ctx: Checking, depth: number, open: object[]) {
  if (!memberIs(ctx, s, "children", path, "list", true)) return;
  const children = s.children as unknown[];
  if (children.length === 0) note(ctx, "composite.empty", path);
  open.push(s);
  children.forEach((child, i) => {
    checkChild(child, [...path, "children", i], ctx, depth, open);
  });
  open.pop();
}

const checkComposite: Check = (s, path, ctx, depth, open) => {
  if (open.includes(s)) return note(ctx, "composite.cycle", path);
  if (depth >= MAX_COMPOSITE_DEPTH) {
    return note(ctx, "composite.depth", path, { expected: MAX_COMPOSITE_DEPTH });
  }
  memberIn(ctx, s, "combine", path, ["union", "intersection"], true);
  conditionAt(s, "childFilter", path, ctx);
  conditionAt(s, "joinedFilter", path, ctx, true);
  checkChildren(s, path, ctx, depth, open);
};

const CHECKS: Readonly<Record<string, Check>> = {
  provided: checkProvided,
  filter: checkFiltered,
  composite: checkComposite,
};

/** Checks a source; `depth` counts the composites above it. */
export function checkSource(
  source: unknown,
  path: Path,
  ctx: Checking,
  depth = 0,
  open: object[] = [],
): void {
  if (!visit(ctx.f, path)) return;
  if (!isRecord(source)) {
    note(ctx, "shape", path, { expected: "record", found: kindOf(source) });
    return;
  }
  if (!memberIn(ctx, source, "kind", path, Object.keys(CHECKS), true)) return;
  CHECKS[source.kind as string]?.(source, path, ctx, depth, open);
}
