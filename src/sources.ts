// Provided and filter sources: their items read with the source's choices, in one order: the
// failure, the membership, the hidden items, the conditions, the order, the dedupe and the total.
import { roleFlag } from "./cells";
import type { Condition } from "./condition-types";
import { passing } from "./conditions";
import { dedupeAdded } from "./dedupe";
import { evaluateField } from "./fields";
import { type Context, finish, keptCount, type Resolved, sizeIn } from "./finish";
import { dedupeByKey } from "./key-dedupe";
import { type Choices, choicesOf, failureOf } from "./policies";
import type { AnyId, Clock, FieldId, Snapshot } from "./snapshot-types";
import { primaryKey, sortIds } from "./sorting";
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

function shown(ids: AnyId[], hidden: Choices["hidden"], s: Snapshot<AnyId>): AnyId[] {
  if (hidden === "keep") return ids;
  return ids.filter((id) => !roleFlag(s, id, s.roles?.hidden));
}

function deduped(ids: AnyId[], dedupe: Choices["dedupe"], ctx: Context): AnyId[] {
  if (dedupe === "none") return ids;
  if (dedupe === "added") return dedupeAdded(ids, ctx.snapshot);
  return dedupeByKey(ids, dedupe, ctx.snapshot, ctx.request.clock);
}

const isCount = (n: unknown): n is number => Number.isInteger(n) && (n as number) >= 0;

type Total = Pick<Resolved, "total" | "totalKind">;

// A counted total is exact; a provider's own is an estimate.
function totalOf(choice: Choices["total"], counted: number, given: unknown): Total {
  if (choice === "counted") return { total: counted, totalKind: "exact" };
  return choice === "given" && isCount(given) ? { total: given, totalKind: "estimated" } : {};
}

// The provider's items each once, kept by the membership, the hidden choice and the conditions.
function kept(source: ProvidedSource<AnyId>, choices: Settled, ctx: Context): AnyId[] {
  const { snapshot: s, request } = ctx;
  const given = [...new Set(source.items)];
  const library = new Set(s.items);
  const members = choices.membership === "library" ? given.filter((id) => library.has(id)) : given;
  const filtered = passing(source.childFilter, shown(members, choices.hidden, s), s, request.clock);
  const own = choices.condition === "skip" ? undefined : source.condition;
  return passing(own, filtered, s, request.clock);
}

export function provided(
  source: ProvidedSource<AnyId>,
  limit: number,
  sort: Sort | undefined,
  ctx: Context,
): Resolved {
  const state = failureOf(source.state);
  if (!source.items) return { ids: [], state: state ?? "absent" };
  const choices = settled(source, sort, ctx);
  if (state && choices.failure === "noItems") return { ids: [], state };
  const matched = kept(source, choices, ctx);
  const ordered = choices.order === "given" ? matched : sortIds(matched, sort, ctx.sorting);
  const ids = deduped(ordered, choices.dedupe, ctx);
  const done = finish(ids, sizeIn(ctx, limit, choices.slack(limit)), ctx);
  return { ...done, ...totalOf(choices.total, keptCount(done), source.total), state };
}

// A filter orders by its own sort, else by the sort it is given, else by name; without a
// condition every item passes.
export function filtered(
  source: FilterSource,
  limit: number,
  sort: Sort | undefined,
  ctx: Context,
): Resolved {
  const { snapshot: s, request } = ctx;
  const choices = choicesOf(source);
  const own = source.sort
    ? { ...source.sort, reverse: source.sort.reverse ?? sort?.reverse }
    : (sort ?? request.nameSort);
  const matched = shown(passing(source.condition, s.items, s, request.clock), choices.hidden, s);
  const ids = deduped(sortIds(matched, own, ctx.sorting), choices.dedupe, ctx);
  const done = finish(ids, sizeIn(ctx, limit), ctx);
  return { ...done, ...totalOf(choices.total, keptCount(done), undefined) };
}
