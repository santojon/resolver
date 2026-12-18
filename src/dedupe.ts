// Items of one name kept once: the added items that share a name and a group, and the name dedupe
// a request asks for.
import { plainText, roleFlag, roleText } from "./cells";
import { keptIn, type Parts, type Room, whole } from "./parts";
import type { AnyId, Snapshot } from "./snapshot-types";

// A title compared without case, marks or punctuation, for the name option.
function titleKey(name: string): string {
  return name
    .toLowerCase()
    .replace(/[™®©]/g, "")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** The first of the added items that share a name and a group; every other item stays. */
export function dedupeAdded<Id extends number | string = number>(
  ids: readonly Id[],
  s: Snapshot<Id>,
): Id[] {
  return whole(dedupeAddedIn(ids, s));
}

/** {@link dedupeAdded}, read a part at a time. */
export function* dedupeAddedIn<Id extends number | string>(
  ids: readonly Id[],
  s: Snapshot<Id>,
  room?: Room,
): Parts<Id[]> {
  if (s.roles?.name === undefined) return [...ids];
  const seen = new Set<string>();
  return yield* keptIn(
    ids,
    room,
    (id) => !roleFlag(s, id, s.roles?.added) || firstOfName(s, id, seen),
  );
}

// Whether an added item is the first of its name and group, which is then remembered; one without
// a name never is.
function firstOfName(s: Snapshot<AnyId>, id: AnyId, seen: Set<string>): boolean {
  const name = plainText(roleText(s, id, s.roles?.name) ?? "");
  const key = `${name}\u0000${roleText(s, id, s.roles?.group) ?? ""}`;
  if (!name || seen.has(key)) return false;
  seen.add(key);
  return true;
}

// An item not added by hand displaces an added one of the same name.
const displaces = (s: Snapshot<AnyId>, id: AnyId, held: AnyId | undefined) =>
  held === undefined || (!roleFlag(s, id, s.roles?.added) && roleFlag(s, held, s.roles?.added));

// An item with no known name compares as the prefix, folded as a title is up to where the id
// begins, and its id as it is: alike with a title, never with another item without one.
function nameKey(s: Snapshot<AnyId>, id: AnyId, unnamedPrefix: string): string {
  const name = roleText(s, id, s.roles?.name);
  // The `0` holds the id's place, so a space ending the prefix is not trimmed.
  return name === undefined ? `${titleKey(`${unnamedPrefix}0`).slice(0, -1)}${id}` : titleKey(name);
}

/** The first item of each name, except that one not added by hand displaces an added one; an
 *  item with no known name compares as the prefix and its id. */
export function dedupeByTitle<Id extends AnyId>(
  ids: readonly Id[],
  s: Snapshot<AnyId>,
  unnamedPrefix = "",
): Id[] {
  const winner = new Map<string, Id>();
  for (const id of ids) {
    const key = nameKey(s, id, unnamedPrefix);
    if (key && displaces(s, id, winner.get(key))) winner.set(key, id);
  }
  const kept = new Set(winner.values());
  return ids.filter((id) => kept.has(id));
}
