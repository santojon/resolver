// What a resolution writes down about one item when it is asked to explain it. Without notes,
// every function here returns at once.
import type { ExplainStep, Notes } from "./explain-types";
import type { Parts } from "./parts";
import type { AnyId } from "./snapshot-types";

type Step = ExplainStep<AnyId>;
type More = (notes: Notes, kept: boolean) => Partial<Step>;

function push(notes: Notes, step: Step["step"], kept: boolean, more?: More): void {
  notes.steps.push({ step, at: [...notes.at], kept, ...more?.(notes, kept) });
}

/** A step the item met when `before` holds it, kept when `after` does. */
export function noteStep(
  notes: Notes | undefined,
  step: Step["step"],
  before: readonly AnyId[],
  after: readonly AnyId[],
  more?: More,
): void {
  if (!notes || !before.includes(notes.item)) return;
  push(notes, step, after.includes(notes.item), more);
}

/** Whether the source gave the item. */
export function noteGiven(notes: Notes | undefined, given: readonly AnyId[]): void {
  if (notes) push(notes, "given", given.includes(notes.item));
}

/** A step the item met, kept or not, with what it carries. */
export function noteMet(
  notes: Notes | undefined,
  step: Step["step"],
  kept: boolean,
  more?: More,
): void {
  if (notes) push(notes, step, kept, more);
}

/** For a dedupe that left the item out, the item that stayed: the one it loses to as a pair. */
export function stayedFor(
  item: AnyId,
  before: readonly AnyId[],
  after: readonly AnyId[],
  dedupe: (ids: AnyId[]) => readonly AnyId[],
): Partial<Step> {
  const at = before.indexOf(item);
  const by = after.find((other) => {
    const pair = before.indexOf(other) < at ? [other, item] : [item, other];
    return !dedupe(pair).includes(item);
  });
  return by === undefined ? {} : { by };
}

/** A dedupe step, with the item that stayed when it left the item out. */
export function noteDedupe(
  notes: Notes | undefined,
  step: "dedupe" | "nameDedupe",
  before: readonly AnyId[],
  after: readonly AnyId[],
  dedupe: (ids: AnyId[]) => readonly AnyId[],
): void {
  noteStep(notes, step, before, after, (n, kept) =>
    kept ? {} : stayedFor(n.item, before, after, dedupe),
  );
}

/** Runs the resolution of a composite's child with the notes inside it. */
export function* inChild<T>(notes: Notes | undefined, i: number, parts: Parts<T>): Parts<T> {
  if (!notes) return yield* parts;
  notes.at.push(i);
  const out = yield* parts;
  notes.at.pop();
  return out;
}
