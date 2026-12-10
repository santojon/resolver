// What every check shares: where a finding goes, and the members whose kind the types state.
import type { Definitions } from "./definition-types";
import type { DiagnosticCode, DiagnosticPath } from "./diagnostic-types";
import { add, type Extra, type Findings, isRecord, kindOf, shown } from "./diagnostics";
import type { Clock } from "./snapshot-types";

/** A record read member by member. */
export type Members = Readonly<Record<string, unknown>>;

/** What the parts of a request are checked against, and where findings go. */
export interface Checking {
  readonly f: Findings;
  readonly fields: Members;
  readonly roles: Members;
  readonly definitions: Definitions;
  readonly orders: Members;
  readonly rankings: Members;
  /** The families the request declares. */
  readonly families: Members;
  /** The clock definitions are read with: the request's, or the epoch when it is unusable. */
  readonly clock: Clock;
  /** On a composite's joined filter. */
  readonly joined: boolean;
  /** The kind of the first id read, and whether ids of the other kind were reported. */
  readonly ids: { first?: string; mixed: boolean };
  /** Inside a definition's reading: the stored filter condition every finding is placed at. */
  readonly at?: DiagnosticPath;
}

export function note(
  ctx: Pick<Checking, "f" | "at">,
  code: DiagnosticCode,
  path: DiagnosticPath,
  extra?: Extra,
): void {
  add(ctx.f, code, ctx.at ?? path, extra);
}

const KINDS = {
  text: (v: unknown) => typeof v === "string",
  flag: (v: unknown) => typeof v === "boolean",
  number: (v: unknown) => typeof v === "number",
  record: isRecord,
  list: Array.isArray,
} as const;

/**
 * Whether a member is there and of the kind the types state. One of another kind, or a required
 * one left out, gives `shape`.
 */
export function memberIs(
  ctx: Pick<Checking, "f" | "at">,
  of: Members,
  key: string,
  path: DiagnosticPath,
  kind: keyof typeof KINDS,
  required = false,
): boolean {
  const value = of[key];
  if (value === undefined && !required) return false;
  if (KINDS[kind](value)) return true;
  note(ctx, "shape", [...path, key], { expected: kind, found: kindOf(value) });
  return false;
}

/** Whether a member holds one of a closed list of values; another value gives `shape`. */
export function memberIn(
  ctx: Pick<Checking, "f" | "at">,
  of: Members,
  key: string,
  path: DiagnosticPath,
  values: readonly string[],
  required = false,
): boolean {
  const value = of[key];
  if (value === undefined && !required) return false;
  if (values.includes(value as string)) return true;
  note(ctx, "shape", [...path, key], { expected: values, found: shown(value) });
  return false;
}

/** Flags each member of the list that is there and no flag. */
export function flagsOf(ctx: Checking, of: Members, keys: readonly string[], path: DiagnosticPath) {
  for (const key of keys) memberIs(ctx, of, key, path, "flag");
}

/** An id an item can have: a finite number other than negative zero, or a text with a character. */
export const isId = (v: unknown): v is number | string =>
  typeof v === "string"
    ? v !== ""
    : typeof v === "number" && Number.isFinite(v) && !Object.is(v, -0);

function checkId(id: unknown, path: DiagnosticPath, ctx: Checking): void {
  if (!isId(id)) {
    note(ctx, "id.invalid", path, { found: typeof id === "string" ? id : kindOf(id) });
    return;
  }
  ctx.ids.first ??= typeof id;
  if (ctx.ids.first === typeof id || ctx.ids.mixed) return;
  ctx.ids.mixed = true;
  note(ctx, "id.mixed", path);
}

/** A list of ids the request carries, when it carries one. */
export function checkIds(ids: unknown, path: DiagnosticPath, ctx: Checking): void {
  if (ids === undefined) return;
  if (!Array.isArray(ids)) {
    note(ctx, "shape", path, { expected: "list", found: kindOf(ids) });
    return;
  }
  for (const [i, id] of ids.entries()) checkId(id, [...path, i], ctx);
}

export const recordOr = (value: unknown): Members => (isRecord(value) ? value : {});
