// Reading the snapshot: a cell's value when it is known, and the local day of a time.
import type { AppId, Cell, Clock, FieldId, FieldValue, Snapshot } from "./types";

const DAY_MS = 86_400_000;

export function cellOf(snapshot: Snapshot, app: AppId, field: FieldId): Cell | undefined {
  return snapshot.cells.get(field)?.get(app);
}

/** The value of a known or stale cell; anything else has none. */
export function knownValue(snapshot: Snapshot, app: AppId, field: FieldId): FieldValue | undefined {
  const cell = cellOf(snapshot, app, field);
  return cell && (cell.state === "known" || cell.state === "stale") ? cell.value : undefined;
}

export const numberOf = (snapshot: Snapshot, app: AppId, field: FieldId): number | undefined => {
  const value = knownValue(snapshot, app, field);
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
};

export const flagOf = (snapshot: Snapshot, app: AppId, field: FieldId): boolean =>
  knownValue(snapshot, app, field) === true;

export const textOf = (snapshot: Snapshot, app: AppId, field: FieldId): string | undefined => {
  const value = knownValue(snapshot, app, field);
  return typeof value === "string" ? value : undefined;
};

export const membersOf = (
  snapshot: Snapshot,
  app: AppId,
  field: FieldId,
): readonly string[] | undefined => {
  const value = knownValue(snapshot, app, field);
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
