import type { Cell, Clock, FieldType, ItemId, Roles, Snapshot } from "../src";

export type Row = Record<string, unknown>;

export const noon: Clock = { now: Date.parse("2026-10-15T12:00:00Z"), offsetMinutes: 0 };

const cellOf = (value: unknown): Cell =>
  value !== null && typeof value === "object" && "state" in value
    ? (value as Cell)
    : { state: "known", value: value as never };

function cellsOf(rows: Record<ItemId, Row>): Map<string, Map<ItemId, Cell>> {
  const cells = new Map<string, Map<ItemId, Cell>>();
  for (const [id, row] of Object.entries(rows)) {
    for (const [field, value] of Object.entries(row)) {
      const column = cells.get(field) ?? new Map<ItemId, Cell>();
      cells.set(field, column.set(Number(id), cellOf(value)));
    }
  }
  return cells;
}

/** A snapshot whose library is the rows' ids in ascending order. A plain value is a known cell,
 *  and a `{ state }` object is the cell itself. */
export function snapshotOf(
  fields: Record<string, FieldType>,
  rows: Record<ItemId, Row>,
  roles?: Roles,
): Snapshot {
  const snapshot = { items: Object.keys(rows).map(Number), fields, cells: cellsOf(rows) };
  return roles ? { ...snapshot, roles } : snapshot;
}
