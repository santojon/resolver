// Provided and filter sources: their items read with the source's choices, in one order: the
// failure, the membership, the hidden items, the conditions, the order, the dedupe and the total.
import { roleFlag } from "./cells";
import type { Condition } from "./condition-types";
import { passingInParts } from "./conditions";
import { dedupeAdded, dedupeAddedIn } from "./dedupe";
import { evaluateField } from "./fields";
import { type Context, finish, keptCount, type Resolved, sizeIn } from "./finish";
import { dedupeByKey } from "./key-dedupe";
import { noteDedupe, noteGiven, noteStep } from "./notes";
import { type Choices, choicesOf, failureOf } from "./policies";
import type { AnyId, Clock, FieldId, Snapshot } from "./snapshot-types";
import type { Parts } from "./parts";
import { primaryKey, sortIdsInParts } from "./sorting";
import type { KeyDedupe } from "./policy-types";
import type { FilterSource, ProvidedSource, Sort } from "./source-types";
import { anyIn } from "./tree";

const hiddenOnly = (field: FieldId): Snapshot<AnyId> => ({
  items: [0],
  fields: { [field]: { kind: "boolean" } },
  cells: new Map([[field, new Map([[0, { state: "known", value: true }]])]]),
});

// A child filter asks for hidden items when one of its conditions on the hidden field passes a
// hidden item on its own.
function asksForHidden(
  c: Condition | undefined,
  field: FieldId | undefined,
  clock: Clock,
): boolean {
  if (!c || field === undefined) return false;
  const lone = hiddenOnly(field);
  return anyIn(
    c,
    (x) => "field" in x && x.field === field && evaluateField(x, 0, lone, clock) === true,
  );
}

type Settled = Omit<Choices, "membership" | "hidden" | "order"> & {
  readonly membership: "library" | "given";
  readonly hidden: "leaveOut" | "keep";
  readonly order: "sorted" | "given";
};

// A choice that holds only on a condition: `then` where it holds, `otherwise` where it does not.
function settle<T extends string>(
  value: string,
  conditional: string,
  holds: () => boolean,
  [then, otherwise]: readonly [T, T],
): T {
  if (value !== conditional) return value as T;
  return holds() ? then : otherwise;
}

// A source asks for hidden items when it says it keeps them, or when its child filter asks.
function asked(source: ProvidedSource<AnyId>, ctx: Context): boolean {
  if (source.keepsHidden === true) return true;
  return asksForHidden(source.childFilter, ctx.snapshot.roles?.hidden, ctx.request.clock);
}

// The choices that hold on the rest of the source, on the snapshot or on the sort, settled.
function settled(source: ProvidedSource<AnyId>, sort: Sort | undefined, ctx: Context): Settled {
  const { membership, hidden, order, ...rest } = choicesOf(source, ctx.request.families);
  const filtered = () => Boolean(source.childFilter);
  const manual = () => primaryKey(sort) === "manual";
  return {
    ...rest,
    membership: settle(membership, "libraryIfFiltered", filtered, ["library", "given"]),
    hidden: settle(hidden, "leaveOutUnlessAsked", () => asked(source, ctx), ["keep", "leaveOut"]),
    order: settle(order, "givenIfManual", manual, ["given", "sorted"]),
  };
}

function shown(ids: AnyId[], hidden: Choices["hidden"], ctx: Context): AnyId[] {
  if (hidden === "keep") return ids;
  const s = ctx.snapshot;
  const out = ids.filter((id) => !roleFlag(s, id, s.roles?.hidden));
  noteStep(ctx.notes, "hidden", ids, out);
  return out;
}

/** The items a condition passes, noted as the step that read it. */
export function* passingIn(
  c: Condition | undefined,
  ids: readonly AnyId[],
  step: "childFilter" | "condition" | "joinedFilter",
  ctx: Context,
): Parts<AnyId[]> {
  if (!c) return ids as AnyId[];
  const out = yield* passingInParts(c, ids, ctx.snapshot, ctx.request.clock, ctx.room);
  noteStep(ctx.notes, step, ids, out, (n) => ({ tree: n.tree(c, step === "joinedFilter") }));
  return out;
}

function dedupeOf(dedupe: Choices["dedupe"], ctx: Context): (ids: AnyId[]) => AnyId[] {
  if (dedupe === "added") return (ids) => dedupeAdded(ids, ctx.snapshot);
  return (ids) => dedupeByKey(ids, dedupe as KeyDedupe, ctx.snapshot, ctx.request.clock);
}

function* deduped(ids: AnyId[], dedupe: Choices["dedupe"], ctx: Context): Parts<AnyId[]> {
  if (dedupe === "none") return ids;
  const once = dedupeOf(dedupe, ctx);
  const out = dedupe === "added" ? yield* dedupeAddedIn(ids, ctx.snapshot, ctx.room) : once(ids);
  noteDedupe(ctx.notes, "dedupe", ids, out, once);
  return out;
}

const isCount = (n: unknown): n is number => Number.isInteger(n) && (n as number) >= 0;

type Total = Pick<Resolved, "total" | "totalKind">;

// A counted total is exact; a provider's own is an estimate.
function totalOf(choice: Choices["total"], counted: number, given: unknown): Total {
  if (choice === "counted") return { total: counted, totalKind: "exact" };
  return choice === "given" && isCount(given) ? { total: given, totalKind: "estimated" } : {};
}

function membersOf(given: AnyId[], choices: Settled, ctx: Context): AnyId[] {
  if (choices.membership !== "library") return given;
  const library = new Set(ctx.snapshot.items);
  const out = given.filter((id) => library.has(id));
  noteStep(ctx.notes, "membership", given, out);
  return out;
}

// The provider's items each once, kept by the membership, the hidden choice and the conditions.
function* kept(source: ProvidedSource<AnyId>, choices: Settled, ctx: Context): Parts<AnyId[]> {
  const given = [...new Set(source.items)];
  noteGiven(ctx.notes, given);
  const members = membersOf(given, choices, ctx);
  const filtered = yield* passingIn(
    source.childFilter,
    shown(members, choices.hidden, ctx),
    "childFilter",
    ctx,
  );
  const own = choices.condition === "skip" ? undefined : source.condition;
  return yield* passingIn(own, filtered, "condition", ctx);
}

function gaveNone(ctx: Context, state: Resolved["state"]): Resolved {
  noteGiven(ctx.notes, []);
  return { ids: [], state };
}

export function* provided(
  source: ProvidedSource<AnyId>,
  limit: number,
  sort: Sort | undefined,
  ctx: Context,
): Parts<Resolved> {
  const state = failureOf(source.state);
  if (!source.items) return gaveNone(ctx, state ?? "absent");
  const choices = settled(source, sort, ctx);
  if (state && choices.failure === "noItems") return gaveNone(ctx, state);
  const matched = yield* kept(source, choices, ctx);
  const ordered =
    choices.order === "given"
      ? matched
      : yield* sortIdsInParts(matched, sort, ctx.sorting, ctx.room);
  const ids = yield* deduped(ordered, choices.dedupe, ctx);
  const done = finish(ids, sizeIn(ctx, limit, choices.slack(limit)), ctx);
  return { ...done, ...totalOf(choices.total, keptCount(done), source.total), state };
}

// A filter orders by its own sort, else by the sort it is given, else by name; without a
// condition every item passes.
export function* filtered(
  source: FilterSource,
  limit: number,
  sort: Sort | undefined,
  ctx: Context,
): Parts<Resolved> {
  const { snapshot: s, request } = ctx;
  const choices = choicesOf(source);
  const own = source.sort
    ? { ...source.sort, reverse: source.sort.reverse ?? sort?.reverse }
    : (sort ?? request.nameSort);
  noteGiven(ctx.notes, s.items);
  const matched = shown(
    yield* passingIn(source.condition, s.items, "condition", ctx),
    choices.hidden,
    ctx,
  );
  const sorted = yield* sortIdsInParts(matched, own, ctx.sorting, ctx.room);
  const ids = yield* deduped(sorted, choices.dedupe, ctx);
  const done = finish(ids, sizeIn(ctx, limit), ctx);
  return { ...done, ...totalOf(choices.total, keptCount(done), undefined) };
}
