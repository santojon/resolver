// Reading the snapshot: a cell's value when it is known, and the local day of a time.
import type { Cell, Clock, FieldId, FieldValue, AnyId, Snapshot } from "./snapshot-types";

const DAY_MS = 86_400_000;

export function cellOf(snapshot: Snapshot<AnyId>, item: AnyId, field: FieldId): Cell | undefined {
  return snapshot.cells.get(field)?.get(item);
}

/** The value of a known or stale cell; anything else has none. */
export function knownValue(
  snapshot: Snapshot<AnyId>,
  item: AnyId,
  field: FieldId,
): FieldValue | undefined {
  const cell = cellOf(snapshot, item, field);
  return cell && (cell.state === "known" || cell.state === "stale") ? cell.value : undefined;
}

export const flagOf = (snapshot: Snapshot<AnyId>, item: AnyId, field: FieldId): boolean =>
  knownValue(snapshot, item, field) === true;

export const textOf = (
  snapshot: Snapshot<AnyId>,
  item: AnyId,
  field: FieldId,
): string | undefined => {
  const value = knownValue(snapshot, item, field);
  return typeof value === "string" ? value : undefined;
};

/** The known text of a role's field, when the snapshot names one. */
export function roleText(
  snapshot: Snapshot<AnyId>,
  item: AnyId,
  field: FieldId | undefined,
): string | undefined {
  return field === undefined ? undefined : textOf(snapshot, item, field);
}

/** Whether a role's field, when the snapshot names one, is known and true. */
export function roleFlag(
  snapshot: Snapshot<AnyId>,
  item: AnyId,
  field: FieldId | undefined,
): boolean {
  return field !== undefined && flagOf(snapshot, item, field);
}

/** Start of the local day `YYYY-MM-DD`, in ms since the epoch. */
export function dayStart(day: string, clock: Pick<Clock, "offsetMinutes">): number | undefined {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!match) return undefined;
  const utc = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return Number.isNaN(utc) ? undefined : utc - clock.offsetMinutes * 60_000;
}

export const dayEnd = (day: string, clock: Pick<Clock, "offsetMinutes">): number | undefined => {
  const start = dayStart(day, clock);
  return start === undefined ? undefined : start + DAY_MS - 1;
};

/** The local day, `YYYY-MM-DD`, `daysBefore` days before the clock's now. */
export function localDay(clock: Clock, daysBefore = 0): string {
  const local = new Date(clock.now + clock.offsetMinutes * 60_000 - daysBefore * DAY_MS);
  // A day past the range dates hold has no name; conditions on it are unknown.
  return Number.isNaN(local.getTime()) ? "" : local.toISOString().slice(0, 10);
}

// Everything but the letters and numbers of any script, `_`, `-`, `/` and white space. A
// decomposed accent is none of them; a vowel sign is alphabetic.
const DROPPED = /[^\p{Alphabetic}\p{N}_\-/\s]/gu;

/** Text compared without case, accents and punctuation. */
export function plainText(value: string): string {
  // Dropping a character can leave two marks side by side out of their canonical order, so what
  // is left is decomposed again: a folded text then folds to itself.
  return value.toLowerCase().normalize("NFD").replace(DROPPED, "").normalize("NFD").trim();
}
