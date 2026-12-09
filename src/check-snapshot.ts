// Validation of a snapshot: the library, the fields, the roles, the loading flag and every cell.
import { isId, memberIs, type Members, recordOr } from "./check-members";
import type { Diagnostic, DiagnosticPath, ValidationOptions } from "./diagnostic-types";
import { add, type Findings, findings, isRecord, kindOf, ordered, shown } from "./diagnostics";
import { FIELD_KINDS, fitsType } from "./operands";
import { own } from "./own";
import type { FieldType } from "./snapshot-types";

type Path = DiagnosticPath;
type Types = ReadonlyMap<string, FieldType>;

const STATES = ["known", "stale", "unknown", "loading", "error", "offline", "absent"];
const ROLE_KINDS: Readonly<Record<string, string>> = {
  name: "string",
  group: "string",
  hidden: "boolean",
  added: "boolean",
};
const isTexts = (v: unknown): boolean => Array.isArray(v) && v.every((x) => typeof x === "string");

/** The kind of the ids of a library, from its first; the others must match it. */
export interface Library {
  readonly kind?: string;
  readonly ids: ReadonlySet<unknown>;
}

function checkValues(type: Members, path: Path, f: Findings): void {
  const listed = type.values === undefined ? type.kind === "set" : isTexts(type.values);
  if (!listed)
    add(f, "shape", [...path, "values"], { expected: "list", found: kindOf(type.values) });
}

function checkType(type: unknown, path: Path, f: Findings): type is FieldType {
  if (!isRecord(type)) {
    add(f, "shape", path, { expected: "record", found: kindOf(type) });
    return false;
  }
  const { kind } = type;
  if (!memberIs({ f }, type, "kind", path, "text", true)) return false;
  if (!FIELD_KINDS.includes(kind as string)) {
    add(f, "field.kind.unknown", [...path, "kind"], { found: kind as string });
    return false;
  }
  if (kind === "enum" || kind === "set") checkValues(type, path, f);
  return true;
}

/** The declared fields whose types can be read, each checked. */
export function checkFields(fields: unknown, f: Findings): Types {
  const types = new Map<string, FieldType>();
  if (!memberIs({ f }, { fields }, "fields", [], "record", true)) return types;
  for (const [name, type] of Object.entries(fields as Members)) {
    if (checkType(type, ["fields", name], f)) types.set(name, type);
  }
  return types;
}

function checkRole(role: string, field: unknown, fields: Members, types: Types, f: Findings) {
  const path = ["roles", role];
  if (!memberIs({ f }, { [role]: field }, role, ["roles"], "text")) return;
  if (!Object.hasOwn(fields, field as string)) {
    return add(f, "role.undeclared", path, { found: field as string });
  }
  const kind = types.get(field as string)?.kind;
  if (kind && kind !== ROLE_KINDS[role]) add(f, "role.type", path, { found: kind });
}

/** The roles a snapshot or a schema names, each against the declared fields. */
export function checkRoles(roles: unknown, fields: unknown, types: Types, f: Findings): void {
  if (!memberIs({ f }, { roles }, "roles", [], "record")) return;
  for (const role of Object.keys(ROLE_KINDS)) {
    const field = own(roles as Members, role);
    if (field !== undefined) checkRole(role, field, recordOr(fields), types, f);
  }
}

/** Whether an id can be an item's, and of the kind of the first one read. */
export function checkId(id: unknown, path: Path, library: { kind?: string }, f: Findings): boolean {
  if (!isId(id)) {
    add(f, "id.invalid", path, { found: typeof id === "string" ? id : kindOf(id) });
    return false;
  }
  library.kind ??= typeof id;
  if (library.kind === typeof id) return true;
  add(f, "id.mixed", path);
  return false;
}

function checkItems(items: unknown, f: Findings): Library {
  const library: { kind?: string; ids: Set<unknown> } = { ids: new Set() };
  if (!memberIs({ f }, { items }, "items", [], "list", true)) return library;
  (items as unknown[]).forEach((id, i) => {
    if (!checkId(id, ["items", i], library, f)) return;
    if (library.ids.has(id)) add(f, "id.duplicate", ["items", i], { found: id as number | string });
    library.ids.add(id);
  });
  return library;
}

function checkKnown(cell: Members, type: FieldType, path: Path, f: Findings): void {
  if (cell.value === undefined) {
    add(f, "cell.value.missing", path);
    return;
  }
  if (!fitsType(type, cell.value)) {
    add(f, "cell.value.unfit", path, { found: kindOf(cell.value) });
    return;
  }
  if (type.kind === "enum" && !type.values.includes(cell.value as string)) {
    add(f, "enum.undeclared", path, { found: cell.value as string });
  }
}

/** A cell of a declared field: its state, and a known or stale value against the type. */
export function checkCell(cell: unknown, type: FieldType, path: Path, f: Findings): void {
  if (!isRecord(cell)) {
    add(f, "shape", path, { expected: "record", found: kindOf(cell) });
    return;
  }
  if (!STATES.includes(cell.state as string)) {
    add(f, "cell.state.unknown", path, { found: shown(cell.state) });
    return;
  }
  if (cell.state === "known" || cell.state === "stale") checkKnown(cell, type, path, f);
}

// A cell under an id of another kind than the library's is reported where it sits; one under no
// id at all is placed by its kind.
function checkKeyed(
  cell: [unknown, unknown],
  type: FieldType,
  path: Path,
  library: Library,
  f: Findings,
) {
  const [id, value] = cell;
  const at = [...path, isId(id) ? id : kindOf(id)];
  if (library.kind === undefined || typeof id === library.kind) checkCell(value, type, at, f);
  else add(f, "id.mixed", at);
}

function checkColumn(field: string, column: unknown, types: Types, library: Library, f: Findings) {
  const path = ["cells", field];
  const type = types.get(field);
  if (!(column instanceof Map)) add(f, "shape", path, { expected: "map", found: kindOf(column) });
  else if (!type) add(f, "cell.undeclared", path);
  else for (const cell of column) checkKeyed(cell, type, path, library, f);
}

// Cells of an id the library does not hold are read like the others: a provided source may give
// such an item.
function checkCells(cells: unknown, types: Types, library: Library, f: Findings): void {
  if (!(cells instanceof Map)) {
    add(f, "shape", ["cells"], { expected: "map", found: kindOf(cells) });
    return;
  }
  for (const [field, column] of cells) checkColumn(String(field), column, types, library, f);
}

/** The findings of a snapshot. An empty list means nothing was found; it never throws. */
export function validateSnapshot(snapshot: unknown, options?: ValidationOptions): Diagnostic[] {
  const f = findings(options);
  if (!isRecord(snapshot)) {
    add(f, "shape", [], { expected: "record", found: kindOf(snapshot) });
    return ordered(f);
  }
  const types = checkFields(snapshot.fields, f);
  const library = checkItems(snapshot.items, f);
  checkRoles(snapshot.roles, snapshot.fields, types, f);
  memberIs({ f }, snapshot, "loading", [], "flag");
  checkCells(snapshot.cells, types, library, f);
  return ordered(f);
}
