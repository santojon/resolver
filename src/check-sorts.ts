// The checks of a sort: its keys, whether something holds each, and the parts of a sort definition
// a key reads.
import { type Checking, type Members, note } from "./check-members";
import { definitionCondition } from "./definitions";
import type { Definition } from "./definition-types";
import type { DiagnosticPath } from "./diagnostic-types";
import { isRecord, kindOf, visit } from "./diagnostics";
import { own } from "./own";

type Path = DiagnosticPath;
const ORDER_ONLY = new Set(["manual", "random", "source_order"]);

// A key is held as the engine holds it: an order-only key, a sort definition, a field of the
// schema, a provider's order and, past all of those, a ranking.
export const holdsBeforeRanking = (key: string, ctx: Checking): boolean =>
  ORDER_ONLY.has(key) ||
  !!own(ctx.definitions.sorts, key) ||
  Object.hasOwn(ctx.fields, key) ||
  !!own(ctx.orders, key);

const holds = (key: string, ctx: Checking): boolean =>
  holdsBeforeRanking(key, ctx) || !!own(ctx.rankings, key);

// A condition part whose reading cannot run, as a definition not shaped as its types state, would
// stop the sort; one the reading cannot read orders nothing.
function checkConditionPart(condition: unknown, at: Path, ctx: Checking): void {
  try {
    if (!definitionCondition(condition as Definition, ctx.clock))
      note(ctx, "sort.part.unreadable", at);
  } catch {
    note(ctx, "shape", at, { expected: "definition", found: kindOf(condition) });
  }
}

function checkPart(part: unknown, at: Path, ctx: Checking): void {
  if (!isRecord(part)) {
    note(ctx, "shape", at, { expected: "record", found: kindOf(part) });
    return;
  }
  if ("condition" in part) {
    checkConditionPart(part.condition, at, ctx);
    return;
  }
  if (!Object.hasOwn(ctx.fields, part.field as string)) {
    note(ctx, "field.undeclared", at, {
      found: kindOf(part.field) === "text" ? (part.field as string) : kindOf(part.field),
    });
  }
}

function checkDefinition(key: string, at: Path, ctx: Checking): void {
  const definition: unknown = own(ctx.definitions.sorts, key);
  const parts = isRecord(definition) ? definition.parts : undefined;
  if (parts === undefined || parts === null || !visit(ctx.f, at)) return;
  if (!Array.isArray(parts)) {
    note(ctx, "shape", at, { expected: "list", found: kindOf(parts) });
    return;
  }
  for (const part of parts) checkPart(part, at, ctx);
}

function checkHeld(key: string, at: Path, ctx: Checking, chain: boolean): void {
  if (!holds(key, ctx)) {
    note(ctx, "sort.key.unheld", at, { found: key });
    return;
  }
  if (chain && ORDER_ONLY.has(key)) note(ctx, "sort.chain.orderOnly", at, { found: key });
  checkDefinition(key, at, ctx);
}

function checkKey(key: unknown, at: Path, ctx: Checking, chain: boolean, byName: boolean) {
  if (!visit(ctx.f, at)) return;
  if (typeof key !== "string")
    return note(ctx, "shape", at, { expected: "text", found: kindOf(key) });
  if (key === "") return note(ctx, "sort.key.blank", at);
  if (byName && key === "manual") return note(ctx, "sort.name.manual", at);
  checkHeld(key, at, ctx, chain);
}

function keysOf(sort: Members, path: Path, ctx: Checking): [unknown, Path][] {
  const { keys } = sort;
  if (typeof keys === "string") return [[keys, [...path, "keys"]]];
  if (Array.isArray(keys)) return keys.map((key, i) => [key, [...path, "keys", i]]);
  note(ctx, "shape", [...path, "keys"], { expected: "list", found: kindOf(keys) });
  return [];
}

function checkReverse(sort: Members, path: Path, ctx: Checking): void {
  const { reverse } = sort;
  const flags = Array.isArray(reverse) && reverse.every((r) => typeof r === "boolean");
  if (reverse === undefined || typeof reverse === "boolean" || flags) return;
  note(ctx, "shape", [...path, "reverse"], { expected: "list", found: kindOf(reverse) });
}

/** A sort the request carries, when it carries one; `byName` for the name sort. */
export function checkSort(sort: unknown, path: Path, ctx: Checking, byName = false): void {
  if (sort === undefined) return;
  if (!isRecord(sort)) {
    note(ctx, "shape", path, { expected: "record", found: kindOf(sort) });
    return;
  }
  checkReverse(sort, path, ctx);
  const keys = keysOf(sort, path, ctx);
  for (const [key, at] of keys) checkKey(key, at, ctx, keys.length > 1, byName);
}
