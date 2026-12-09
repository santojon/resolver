// Building a snapshot from rows, each an id and its cells as written, with every finding placed
// where the row came from.
import { checkCell, checkFields, checkId, checkRoles } from "./check-snapshot";
import type { Members } from "./check-members";
import type { Diagnostic, DiagnosticPath } from "./diagnostic-types";
import { add, type Findings, isRecord, kindOf, ordered } from "./diagnostics";
import type { SnapshotOutcome } from "./document-types";
import { own } from "./own";
import type { AnyId, Cell, CellState, FieldType, Snapshot } from "./snapshot-types";

type Path = DiagnosticPath;
const CELL = new Set(["state", "value"]);

/** One cell as written, under its field, and where it was written. */
export type Written = readonly [field: string, value: unknown, path: Path];

export interface Building {
  readonly f: Findings;
  readonly fields: Members;
  readonly types: ReadonlyMap<string, FieldType>;
  /** Whether a member a cell does not take is reported. */
  readonly strict: boolean;
  readonly library: { kind?: string };
  readonly seen: Set<unknown>;
  readonly items: AnyId[];
  readonly cells: Map<string, Map<AnyId, Cell>>;
  readonly undeclared: Set<string>;
}

/** Starts a build over the fields and roles given, checked as a snapshot's are. */
export function building(f: Findings, fields: unknown, roles: unknown, strict: boolean): Building {
  const types = checkFields(fields, f);
  checkRoles(roles, fields, types, f);
  return {
    f,
    fields: isRecord(fields) ? fields : {},
    types,
    strict,
    library: {},
    seen: new Set(),
    items: [],
    cells: new Map(),
    undeclared: new Set(),
  };
}

const isValue = (v: unknown): boolean =>
  ["boolean", "number", "string"].includes(typeof v) || Array.isArray(v);

function extraMembers(written: Members, path: Path, b: Building): void {
  if (!b.strict) return;
  for (const key of Object.keys(written)) {
    if (!CELL.has(key)) add(b.f, "snapshot.member", [...path, key]);
  }
}

function stated(written: Members, path: Path, b: Building): Cell | undefined {
  const state = own(written, "state");
  if (typeof state !== "string") {
    add(b.f, "shape", [...path, "state"], { expected: "text", found: kindOf(state) });
    return undefined;
  }
  extraMembers(written, path, b);
  const value = own(written, "value");
  return (value === undefined ? { state } : { state, value }) as Cell;
}

// A flag, a number, a text or a list is a known cell; a record with a state is the cell it states;
// nothing written is no cell.
function cellOf(written: unknown, path: Path, b: Building): Cell | undefined {
  if (written === undefined || written === null) return undefined;
  if (isValue(written)) return { state: "known" as CellState, value: written } as Cell;
  if (isRecord(written)) return stated(written, path, b);
  add(b.f, "shape", path, { expected: "record", found: kindOf(written) });
  return undefined;
}

function checkWritten(field: string, cell: Cell, path: Path, b: Building): void {
  const type = b.types.get(field);
  if (type) checkCell(cell, type, path, b.f);
  else if (!Object.hasOwn(b.fields, field) && !b.undeclared.has(field)) {
    b.undeclared.add(field);
    add(b.f, "cell.undeclared", path);
  }
}

function addCell(id: AnyId, [field, value, path]: Written, b: Building): void {
  const cell = cellOf(value, path, b);
  if (!cell) return;
  const column = b.cells.get(field) ?? new Map<AnyId, Cell>();
  b.cells.set(field, column.set(id, cell));
  checkWritten(field, cell, path, b);
}

function takeId(id: unknown, path: Path, b: Building): id is AnyId {
  if (!checkId(id, path, b.library, b.f)) return false;
  if (b.seen.has(id)) add(b.f, "id.duplicate", path, { found: id as AnyId });
  b.seen.add(id);
  return true;
}

/** Adds one row: its id, in the library or outside it, and its cells. */
export function addRow(
  id: unknown,
  idPath: Path,
  written: readonly Written[],
  inLibrary: boolean,
  b: Building,
): void {
  if (!takeId(id, idPath, b)) return;
  if (inLibrary) b.items.push(id);
  for (const one of written) addCell(id, one, b);
}

const hasError = (list: readonly Diagnostic[]) => list.some((d) => d.severity === "error");

/** The snapshot built, left out when a finding is an error, and the findings in order. */
export function outcome<Id extends number | string>(
  b: Building,
  roles: unknown,
  loading: boolean,
): SnapshotOutcome<Id> {
  const diagnostics = ordered(b.f);
  if (hasError(diagnostics)) return { diagnostics };
  const snapshot = {
    items: b.items,
    fields: b.fields,
    cells: b.cells,
    ...(isRecord(roles) ? { roles } : {}),
    ...(loading ? { loading } : {}),
  } as unknown as Snapshot<Id>;
  return { snapshot, diagnostics };
}
