// Reading the snapshot: a cell's value when it is known, and the local day of a time.
import type { Cell, Clock, FieldId, FieldValue, ItemId, Snapshot } from "./types";

const DAY_MS = 86_400_000;

export function cellOf(snapshot: Snapshot, item: ItemId, field: FieldId): Cell | undefined {
  return snapshot.cells.get(field)?.get(item);
}

/** The value of a known or stale cell; anything else has none. */
export function knownValue(
  snapshot: Snapshot,
  item: ItemId,
  field: FieldId,
): FieldValue | undefined {
  const cell = cellOf(snapshot, item, field);
  return cell && (cell.state === "known" || cell.state === "stale") ? cell.value : undefined;
}

export const numberOf = (snapshot: Snapshot, item: ItemId, field: FieldId): number | undefined => {
  const value = knownValue(snapshot, item, field);
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
};

export const flagOf = (snapshot: Snapshot, item: ItemId, field: FieldId): boolean =>
  knownValue(snapshot, item, field) === true;

export const textOf = (snapshot: Snapshot, item: ItemId, field: FieldId): string | undefined => {
  const value = knownValue(snapshot, item, field);
  return typeof value === "string" ? value : undefined;
};

/** The known text of a role's field, when the snapshot names one. */
export function roleText(
  snapshot: Snapshot,
  item: ItemId,
  field: FieldId | undefined,
): string | undefined {
  return field === undefined ? undefined : textOf(snapshot, item, field);
}

/** Whether a role's field, when the snapshot names one, is known and true. */
export function roleFlag(snapshot: Snapshot, item: ItemId, field: FieldId | undefined): boolean {
  return field !== undefined && flagOf(snapshot, item, field);
}

export const membersOf = (
  snapshot: Snapshot,
  item: ItemId,
  field: FieldId,
): readonly string[] | undefined => {
  const value = knownValue(snapshot, item, field);
  return Array.isArray(value) ? value : undefined;
};

/** Start of the local day `YYYY-MM-DD`, in ms since the epoch. */
export function dayStart(day: string, clock: Clock): number | undefined {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!match) return undefined;
  const utc = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return Number.isNaN(utc) ? undefined : utc - clock.offsetMinutes * 60_000;
}

export const dayEnd = (day: string, clock: Clock): number | undefined => {
  const start = dayStart(day, clock);
  return start === undefined ? undefined : start + DAY_MS - 1;
};

/** The local day, `YYYY-MM-DD`, `daysBefore` days before the clock's now. */
export function localDay(clock: Clock, daysBefore = 0): string {
  const local = new Date(clock.now + clock.offsetMinutes * 60_000 - daysBefore * DAY_MS);
  return local.toISOString().slice(0, 10);
}

/** Text compared without case, marks and punctuation. */
export function plainText(value: string): string {
  return value
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9_\-/\s]/g, "")
    .trim();
}
