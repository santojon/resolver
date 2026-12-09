// One item for each value of a key: the key read from an item's known values, texts folded as the
// dedupe asks, and the item that stays kept at its own place.
import { knownValue } from "./cells";
import type { Condition } from "./condition-types";
import { evaluate } from "./conditions";
import { folder } from "./fields";
import { keyFields } from "./policies";
import type { KeyDedupe } from "./policy-types";
import type { AnyId, Clock, FieldValue, Snapshot } from "./snapshot-types";

type Fold = (text: string) => string;
type Choose = (group: readonly AnyId[]) => AnyId;

const isRecord = (v: unknown): v is Readonly<Record<string, unknown>> =>
  !!v && typeof v === "object" && !Array.isArray(v);

// A value as a part of a key, tagged by its kind so values of two kinds never match; none when it
// is not known, is an empty set, or a text of it folds to nothing.
function partOf(value: FieldValue | undefined, fold: Fold): unknown {
  if (value === undefined) return undefined;
  if (Array.isArray(value)) return setPart(value, fold);
  const read = typeof value === "string" ? fold(value) : value;
  return read === "" ? undefined : [typeof value, read];
}

// A set compares as its folded members in code-unit order, repeats left out; an empty one is no
// key, as an empty text is.
function setPart(members: readonly string[], fold: Fold): unknown {
  const folded = members.map(fold);
  if (folded.length === 0 || folded.includes("")) return undefined;
  return ["set", [...new Set(folded)].sort()];
}

function keyOf(
  id: AnyId,
  fields: readonly string[],
  fold: Fold,
  s: Snapshot<AnyId>,
): string | undefined {
  const parts = fields.map((field) => partOf(knownValue(s, id, field), fold));
  return parts.includes(undefined) ? undefined : JSON.stringify(parts);
}

function chooser(keep: KeyDedupe["keep"], s: Snapshot<AnyId>, clock: Clock): Choose {
  if (keep === "last") return (group) => group[group.length - 1] as AnyId;
  const prefer = isRecord(keep) && isRecord(keep.prefer) ? keep.prefer : undefined;
  if (!prefer) return (group) => group[0] as AnyId;
  return (group) =>
    group.find((id) => evaluate(prefer, id, s, clock) === true) ?? (group[0] as AnyId);
}

const amongOf = (rule: KeyDedupe): Condition | undefined =>
  isRecord(rule.among) ? rule.among : undefined;

// The key of each item that takes part, undefined for an unkeyed one; the others are left out.
function keysOf(
  ids: readonly AnyId[],
  rule: KeyDedupe,
  s: Snapshot<AnyId>,
  clock: Clock,
): Map<AnyId, string | undefined> {
  const fold = folder({
    matchCase: rule.matchCase === true,
    matchMarks: rule.matchMarks !== false,
  });
  const fields = keyFields(rule.by) ?? [];
  const among = amongOf(rule);
  const keys = new Map<AnyId, string | undefined>();
  for (const id of ids) {
    if (!among || evaluate(among, id, s, clock) === true) keys.set(id, keyOf(id, fields, fold, s));
  }
  return keys;
}

function addTo(groups: Map<string, AnyId[]>, key: string, id: AnyId): void {
  const group = groups.get(key);
  if (group) group.push(id);
  else groups.set(key, [id]);
}

function groupsOf(keys: ReadonlyMap<AnyId, string | undefined>): AnyId[][] {
  const groups = new Map<string, AnyId[]>();
  for (const [id, key] of keys) if (key !== undefined) addTo(groups, key, id);
  return [...groups.values()];
}

/** Of the items that share a key, the one the dedupe keeps, at its own place; items that take no
 *  part stay, and unkeyed ones stay unless the dedupe leaves them out. */
export function dedupeByKey(
  ids: readonly AnyId[],
  rule: KeyDedupe,
  s: Snapshot<AnyId>,
  clock: Clock,
): AnyId[] {
  const keys = keysOf(ids, rule, s, clock);
  const winners = new Set(groupsOf(keys).map(chooser(rule.keep, s, clock)));
  const unkeyed = rule.unkeyed !== "leaveOut";
  return ids.filter((id) => {
    if (!keys.has(id)) return true;
    return keys.get(id) === undefined ? unkeyed : winners.has(id);
  });
}
