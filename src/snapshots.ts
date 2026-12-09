// A snapshot built from plain records, and one read back from its JSON form.
import { memberIs, type Members } from "./check-members";
import type { DiagnosticPath } from "./diagnostic-types";
import { add, findings, isRecord, kindOf, shown } from "./diagnostics";
import type { SnapshotOptions, SnapshotOutcome } from "./document-types";
import { own } from "./own";
import { addRow, type Building, building, outcome } from "./snapshot-build";
import type { Schema } from "./snapshot-types";

type Path = DiagnosticPath;

const DOCUMENT = new Set(["format", "version", "fields", "roles", "loading", "items", "outside"]);
const ROW = new Set(["id", "values"]);

const recordOr = (v: unknown): Members => (isRecord(v) ? v : {});

/** The list a member holds, or none with a finding when it holds something else. */
function rowsOf(of: Members, key: string, path: Path, b: Building, required: boolean) {
  return memberIs(b, of, key, path, "list", required) ? (of[key] as unknown[]) : [];
}

function idKeyOf(schema: Members, b: Building): string {
  if (schema.id === undefined || memberIs(b, schema, "id", [], "text")) {
    return (schema.id as string | undefined) ?? "id";
  }
  return "id";
}

// A record of any prototype is read, by its own properties alone.
const isObject = (v: unknown): v is Members =>
  typeof v === "object" && v !== null && !Array.isArray(v);

function addRecord(record: unknown, path: Path, idKey: string, inLibrary: boolean, b: Building) {
  if (!isObject(record)) {
    add(b.f, "shape", path, { expected: "record", found: kindOf(record) });
    return;
  }
  const written = Object.keys(b.fields).map(
    (field) => [field, own(record, field), [...path, field]] as const,
  );
  addRow(own(record, idKey), [...path, idKey], written, inLibrary, b);
}

/**
 * The snapshot of plain records: their ids in order as the library, the schema's fields and roles,
 * and a cell for each field a record has. Nothing is converted; what cannot be read is reported
 * at the record, and the snapshot is left out when a finding is an error. It never throws.
 */
export function snapshotFrom<Id extends number | string = number>(
  records: readonly object[],
  schema: Schema,
  options?: SnapshotOptions,
): SnapshotOutcome<Id> {
  const given = recordOr(schema);
  const b = building(findings(), given.fields, given.roles, false);
  const idKey = idKeyOf(given, b);
  const chosen = recordOr(options);
  if (!Array.isArray(records)) add(b.f, "shape", [], { expected: "list", found: kindOf(records) });
  else for (const [i, record] of records.entries()) addRecord(record, [i], idKey, true, b);
  rowsOf(chosen, "outside", [], b, false).forEach((record, i) => {
    addRecord(record, ["outside", i], idKey, false, b);
  });
  const loading = memberIs(b, chosen, "loading", [], "flag") && chosen.loading === true;
  return outcome(b, given.roles, loading);
}

function addEncoded(row: unknown, path: Path, inLibrary: boolean, b: Building): void {
  if (!isRecord(row)) {
    add(b.f, "shape", path, { expected: "record", found: kindOf(row) });
    return;
  }
  for (const key of Object.keys(row))
    if (!ROW.has(key)) add(b.f, "snapshot.member", [...path, key]);
  const values = memberIs(b, row, "values", path, "record", true) ? (row.values as Members) : {};
  const written = Object.entries(values).map(
    ([field, value]) => [field, value, [...path, "values", field]] as const,
  );
  addRow(own(row, "id"), [...path, "id"], written, inLibrary, b);
}

// The format and the version are read before anything else; a document of another is not read.
function refused(value: unknown): SnapshotOutcome<never> | undefined {
  const f = findings();
  if (!isRecord(value))
    add(f, "snapshot.format", [], { expected: "snapshot", found: kindOf(value) });
  else if (value.format !== "snapshot") {
    add(f, "snapshot.format", ["format"], { expected: "snapshot", found: shown(value.format) });
  } else if (value.version !== 1) {
    add(f, "snapshot.version", ["version"], { expected: [1], found: shown(value.version) });
  }
  return f.list.length > 0 ? { diagnostics: f.list } : undefined;
}

/**
 * The snapshot a document states, read from a parsed value, with what was found at paths into the
 * document. A format or version it does not know is refused, and nothing else of it is read. It
 * never throws.
 */
export function decodeSnapshot<Id extends number | string = number>(
  value: unknown,
): SnapshotOutcome<Id> {
  const stop = refused(value);
  if (stop) return stop;
  const document = value as Members;
  const b = building(findings(), document.fields, document.roles, true);
  for (const key of Object.keys(document))
    if (!DOCUMENT.has(key)) add(b.f, "snapshot.member", [key]);
  rowsOf(document, "items", [], b, true).forEach((row, i) => {
    addEncoded(row, ["items", i], true, b);
  });
  rowsOf(document, "outside", [], b, false).forEach((row, i) => {
    addEncoded(row, ["outside", i], false, b);
  });
  const loading = memberIs(b, document, "loading", [], "flag") && document.loading === true;
  return outcome(b, document.roles, loading);
}
