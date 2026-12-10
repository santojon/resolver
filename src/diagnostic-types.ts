// What validation finds, as plain data: a code, how much it matters, where, and the two values a
// caller writes its own message from.

/** An error for a part that cannot work as written; a warning for one skipped or read otherwise. */
export type Severity = "error" | "warning";

/** The member names, positions and ids that lead from the root of what was validated to a part. */
export type DiagnosticPath = readonly (string | number)[];

/** What a diagnostic found, as a stable name a caller words in its own language. */
export type DiagnosticCode =
  | "shape"
  | "budget.nodes"
  | "budget.diagnostics"
  | "condition.depth"
  | "condition.cycle"
  | "condition.kinds"
  | "composite.depth"
  | "composite.cycle"
  | "field.undeclared"
  | "operator.notOffered"
  | "value.unfit"
  | "pattern.invalid"
  | "pattern.tooLong"
  | "count.bound.invalid"
  | "filter.undefined"
  | "filter.unreadable"
  | "filter.notJoined"
  | "sort.key.blank"
  | "sort.key.unheld"
  | "sort.name.manual"
  | "id.invalid"
  | "id.mixed"
  | "id.duplicate"
  | "enum.undeclared"
  | "day.outOfCalendar"
  | "range.reversed"
  | "clock.outOfRange"
  | "group.empty"
  | "group.match"
  | "group.weights"
  | "group.threshold"
  | "count.unreachable"
  | "sort.chain.orderOnly"
  | "sort.part.unreadable"
  | "composite.empty"
  | "family.undeclared"
  | "limit.nothing"
  | "role.missing"
  | "requirements.empty"
  | "ranking.empty"
  | "ranking.weight"
  | "ranking.shadowed"
  | "collation.locale"
  | "field.kind.unknown"
  | "role.undeclared"
  | "role.type"
  | "cell.undeclared"
  | "cell.state.unknown"
  | "cell.value.missing"
  | "cell.value.unfit"
  | "snapshot.format"
  | "snapshot.version"
  | "snapshot.member"
  | "operator.conflict"
  | "operator.duplicate"
  | "operator.example";

/** One finding. Every member is a JSON value; none is a sentence. */
export interface Diagnostic {
  /** What was found. */
  readonly code: DiagnosticCode;
  /** How much it matters. */
  readonly severity: Severity;
  /** Where it was found. */
  readonly path: DiagnosticPath;
  /** What the code's finding expected, where it states it. */
  readonly expected?: string | number | readonly (string | number)[];
  /** What was found in its place, where the code states it. */
  readonly found?: string | number | boolean | readonly string[];
}

/** How far validation reads what it is given. */
export interface ValidationOptions {
  /** Caps for input that cannot be trusted. */
  readonly limits?: {
    /** The conditions, sources, sort keys and definitions read before the walk stops; 10,000. */
    readonly nodes?: number;
    /** The findings kept before the rest are dropped; 1,000. */
    readonly diagnostics?: number;
    /** The longest pattern compiled, in UTF-16 code units; no limit unless stated. */
    readonly patternLength?: number;
  };
}
