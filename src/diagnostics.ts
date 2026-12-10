// Collecting findings: the severity each code carries, the budgets a walk stops at, the kinds a
// finding names, and the order a list is given back in.
import type {
  Diagnostic,
  DiagnosticCode,
  DiagnosticPath,
  Severity,
  ValidationOptions,
} from "./diagnostic-types";

const SEVERITY: Readonly<Record<DiagnosticCode, Severity>> = {
  shape: "error",
  "budget.nodes": "error",
  "budget.diagnostics": "error",
  "condition.depth": "error",
  "condition.cycle": "error",
  "condition.kinds": "warning",
  "composite.depth": "error",
  "composite.cycle": "error",
  "field.undeclared": "error",
  "operator.notOffered": "error",
  "value.unfit": "error",
  "pattern.invalid": "error",
  "pattern.tooLong": "error",
  "count.bound.invalid": "error",
  "filter.undefined": "error",
  "filter.unreadable": "error",
  "filter.notJoined": "error",
  "sort.key.blank": "error",
  "sort.key.unheld": "error",
  "sort.name.manual": "error",
  "id.invalid": "error",
  "id.mixed": "error",
  "id.duplicate": "error",
  "enum.undeclared": "warning",
  "day.outOfCalendar": "warning",
  "range.reversed": "warning",
  "clock.outOfRange": "warning",
  "group.empty": "warning",
  "group.match": "warning",
  "group.weights": "warning",
  "group.threshold": "warning",
  "count.unreachable": "warning",
  "sort.chain.orderOnly": "warning",
  "sort.part.unreadable": "warning",
  "composite.empty": "warning",
  "family.undeclared": "warning",
  "limit.nothing": "warning",
  "role.missing": "warning",
  "requirements.empty": "warning",
  "ranking.empty": "warning",
  "ranking.weight": "warning",
  "ranking.shadowed": "warning",
  "collation.locale": "error",
  "field.kind.unknown": "error",
  "role.undeclared": "error",
  "role.type": "warning",
  "cell.undeclared": "warning",
  "cell.state.unknown": "warning",
  "cell.value.missing": "warning",
  "cell.value.unfit": "warning",
  "snapshot.format": "error",
  "snapshot.version": "error",
  "snapshot.member": "warning",
  "operator.conflict": "error",
  "operator.duplicate": "error",
  "operator.example": "error",
};

export type Kind =
  | "missing"
  | "null"
  | "flag"
  | "number"
  | "text"
  | "list"
  | "map"
  | "record"
  | "other";

const PLAIN: Readonly<Record<string, Kind>> = {
  undefined: "missing",
  boolean: "flag",
  number: "number",
  string: "text",
};

// A record is a plain one: an object made as `{}` or with no prototype, not a date or any other
// instance.
function plainKind(value: object): Kind {
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null ? "record" : "other";
}

export function kindOf(value: unknown): Kind {
  if (value === null) return "null";
  if (Array.isArray(value)) return "list";
  if (value instanceof Map) return "map";
  return typeof value === "object" ? plainKind(value) : (PLAIN[typeof value] ?? "other");
}

export const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  kindOf(value) === "record";

/** A value as a finding names it: a text, a finite number or a flag as it is, the rest by kind. */
export function shown(value: unknown): string | number | boolean {
  if (typeof value === "string" || typeof value === "boolean") return value;
  if (typeof value !== "number" || !Number.isFinite(value)) return kindOf(value);
  return value === 0 ? 0 : value;
}

export type Extra = Pick<Diagnostic, "expected" | "found">;

/** The findings of one call, with what is left of its budgets. */
export interface Findings {
  readonly list: Diagnostic[];
  readonly nodes: number;
  readonly diagnostics: number;
  readonly patternLength?: number;
  walked: number;
  stopped: boolean;
}

const limit = (stated: unknown, fallback: number): number =>
  typeof stated === "number" && stated >= 0 ? stated : fallback;

export function findings(options?: ValidationOptions): Findings {
  const limits = isRecord(options) && isRecord(options.limits) ? options.limits : {};
  const patternLength = limits.patternLength;
  return {
    list: [],
    nodes: limit(limits.nodes, 10_000),
    diagnostics: limit(limits.diagnostics, 1_000),
    ...(typeof patternLength === "number" ? { patternLength } : {}),
    walked: 0,
    stopped: false,
  };
}

function diagnostic(code: DiagnosticCode, path: DiagnosticPath, extra: Extra): Diagnostic {
  return { code, severity: SEVERITY[code], path: [...path], ...extra };
}

export function add(f: Findings, code: DiagnosticCode, path: DiagnosticPath, extra: Extra = {}) {
  if (f.stopped) return;
  if (f.list.length < f.diagnostics) {
    f.list.push(diagnostic(code, path, extra));
    return;
  }
  f.list.push(diagnostic("budget.diagnostics", [], { expected: f.diagnostics }));
  f.stopped = true;
}

/** Counts one node read; past the budget the walk stops, with one finding where it ran out. */
export function visit(f: Findings, path: DiagnosticPath): boolean {
  if (f.stopped) return false;
  f.walked += 1;
  if (f.walked <= f.nodes) return true;
  add(f, "budget.nodes", path, { expected: f.nodes });
  f.stopped = true;
  return false;
}

// A number before a text; numbers by value and texts by code unit.
function compareStep(a: string | number, b: string | number): number {
  if (typeof a !== typeof b) return typeof a === "number" ? -1 : 1;
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

function comparePaths(a: DiagnosticPath, b: DiagnosticPath): number {
  const steps = Math.min(a.length, b.length);
  for (let i = 0; i < steps; i++) {
    const r = compareStep(a[i] as string | number, b[i] as string | number);
    if (r !== 0) return r;
  }
  return a.length - b.length;
}

/** The findings by path, position by position, a shorter path first, then by code. */
export function ordered(f: Findings): Diagnostic[] {
  return [...f.list].sort((a, b) => comparePaths(a.path, b.path) || compareStep(a.code, b.code));
}
