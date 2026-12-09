// A snapshot in its JSON form: rows of an id and its cells, a known value bare and any other cell
// with its state.
import type { EncodedCell, EncodedItem, EncodedSnapshot } from "./document-types";
import { ascending } from "./random";
import type { AnyId, Cell, FieldValue, Snapshot } from "./snapshot-types";

// What JSON carries and reads back as written: a flag, a finite number, a text, and a list of them.
const isPlain = (v: unknown): boolean =>
  typeof v === "boolean" || typeof v === "string" || Number.isFinite(v);
const writable = (v: unknown): v is FieldValue =>
  isPlain(v) || (Array.isArray(v) && v.every(isPlain));

// Negative zero is written as zero.
const bare = (v: FieldValue): FieldValue =>
  Array.isArray(v) ? v.map((x) => (x === 0 ? 0 : x)) : v === 0 ? 0 : v;

function written({ state, value }: Cell): EncodedCell {
  if (!writable(value)) return { state };
  return state === "known" ? bare(value) : { state, value: bare(value) };
}

// The declared fields in their order, then the others in code-unit order.
function fieldOrder(s: Snapshot<AnyId>): string[] {
  const declared = Object.keys(s.fields);
  const others = [...s.cells.keys()].filter((field) => !Object.hasOwn(s.fields, field));
  return [...declared, ...others.sort()];
}

function itemOf<Id extends AnyId>(id: Id, s: Snapshot<Id>, order: readonly string[]) {
  const values = order.flatMap((field) => {
    const cell = s.cells.get(field)?.get(id);
    return cell ? [[field, written(cell)] as const] : [];
  });
  return { id, values: Object.fromEntries(values) } as EncodedItem<Id>;
}

function outsideIds<Id extends AnyId>(s: Snapshot<Id>): Id[] {
  const library = new Set<AnyId>(s.items);
  const ids = new Set([...s.cells.values()].flatMap((column) => [...column.keys()]));
  return [...ids].filter((id) => !library.has(id)).sort(ascending);
}

const named = (s: Snapshot<AnyId>): boolean => !!s.roles && Object.keys(s.roles).length > 0;

/**
 * The JSON form of a snapshot. Equal snapshots give equal JSON text; a value JSON cannot carry is
 * written as a cell of its state without a value.
 */
export function encodeSnapshot<Id extends number | string = number>(
  s: Snapshot<Id>,
): EncodedSnapshot<Id> {
  const order = fieldOrder(s);
  const outside = outsideIds(s).map((id) => itemOf(id, s, order));
  return {
    format: "snapshot",
    version: 1,
    fields: s.fields,
    ...(named(s) ? { roles: s.roles } : {}),
    ...(s.loading ? { loading: true } : {}),
    items: s.items.map((id) => itemOf(id, s, order)),
    ...(outside.length > 0 ? { outside } : {}),
  };
}
