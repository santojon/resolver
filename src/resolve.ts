// A request to a result: the source resolved, the manual order laid over it with the pinned items
// after, the cut to the limit, the state, and whether a bounded resolution left items out.
import { absentFrom, prepared } from "./absent";
import { type CompositeResolved, resolveSource } from "./composites";
import type { Notes } from "./explain-types";
import type { Context, Resolved } from "./finish";
import { noteMet } from "./notes";
import { type Parts, type Room, roomOf, type Signal, untilAborted, whole } from "./parts";
import { revisionOf } from "./random";
import type { CutStage, Request, Result, ResultState } from "./request-types";
import type { AnyId, Snapshot } from "./snapshot-types";
import { placeManually, primaryKey } from "./sorting";
import type { Sort } from "./source-types";

const STAGES: readonly CutStage[] = ["manualOrder", "children", "ownLimit"];
const PART_SIZE = 500;

const totalPart = ({ total, totalKind = "exact" }: Partial<Result<AnyId>>) =>
  total === undefined ? {} : { total, totalKind };

function result(
  ids: AnyId[],
  state: ResultState,
  rest: Partial<Result<AnyId>> = {},
): Result<AnyId> {
  const { total, cut = [] } = rest;
  return {
    ids,
    ...totalPart(rest),
    state,
    absent: rest.absent ?? [],
    revision: revisionOf([ids, state, total ?? null]),
    from: rest.from ?? new Map(),
    children: rest.children ?? [],
    complete: cut.length === 0,
    cut,
  };
}

function contextOf(
  request: Request<AnyId>,
  snapshot: Snapshot<AnyId>,
  notes?: Notes,
  room?: Room,
): Context {
  return {
    notes,
    room,
    request,
    snapshot,
    sorting: {
      snapshot,
      definitions: request.definitions,
      orders: request.orders,
      nameSort: request.nameSort,
      seed: request.seed,
      viewId: request.viewId,
      clock: request.clock,
      collation: request.collation,
      rankings: request.rankings,
    },
    hidden: new Set(request.hidden ?? []),
    path: new Set(),
    bounded: request.bounded === true,
    cut: new Set(),
  };
}

// A composite without a base sort keeps its combined order, each child in its own.
function baseSort(request: Request<AnyId>, manual: boolean): Sort | undefined {
  if (!manual) return request.sort;
  return request.manualBase ?? (request.source.kind === "composite" ? undefined : request.nameSort);
}

// The manual order arranges what the source gave; the pinned items it did not give follow, once,
// when the library holds them and the request does not hide them.
function placed(got: Resolved, ctx: Context): AnyId[] {
  const { request, snapshot, hidden } = ctx;
  const given = new Set(got.ids);
  const order = request.manualOrder ?? [];
  const library = new Set(snapshot.items);
  const pins = (request.pinned ?? order).filter(
    (id) => !given.has(id) && !hidden.has(id) && library.has(id),
  );
  const past = new Set(got.past);
  if (order.some((id) => past.has(id))) ctx.cut.add("manualOrder");
  const arranged = placeManually(
    got.ids,
    order.filter((id) => given.has(id)),
  );
  if (ctx.notes && pins.includes(ctx.notes.item)) noteMet(ctx.notes, "pinned", true);
  return [...arranged, ...new Set(pins)];
}

// An item past the read of the request's own source: a cut under the manual order, past the
// limit otherwise.
function notePast(got: Resolved, manual: boolean, ctx: Context): void {
  const { notes, request } = ctx;
  const at = notes ? (got.past?.indexOf(notes.item) ?? -1) : -1;
  if (at < 0) return;
  if (manual && request.manualOrder?.includes(notes?.item as AnyId)) {
    noteMet(notes, "cut", false, () => ({ stage: "manualOrder" }));
    return;
  }
  noteMet(notes, "limit", false, () => ({ place: got.ids.length + at, limit: request.limit }));
}

// The place among the items shown, kept when the cut to the limit keeps it.
function noteLimit(shown: AnyId[], ids: AnyId[], limit: number, notes: Notes | undefined): void {
  const place = notes ? shown.indexOf(notes.item) : -1;
  if (place >= 0) noteMet(notes, "limit", place < ids.length, () => ({ place, limit }));
}

function stateOf(ids: AnyId[], got: Resolved, extra: CompositeResolved | undefined): ResultState {
  if (ids.length > 0) return "ready";
  if (got.state) return got.state;
  const states = new Set(extra?.children.map((c) => c.state));
  if (states.has("error")) return "error";
  return states.has("offline") ? "offline" : "empty";
}

/**
 * The ids a request picks from a snapshot, in order, with the total, the state, the revision and
 * where each came from. A request that names what nothing holds is `absent`, and one that
 * {@link validateRequest} finds no error in never throws.
 *
 * @example
 * ```ts
 * const { snapshot } = snapshotFrom(books, schema);
 * if (snapshot) {
 *   const { ids, total } = resolve(request, snapshot);
 * }
 * ```
 */
export function resolve<Id extends number | string = number>(
  given: Request<Id>,
  snapshot: Snapshot<Id>,
): Result<Id>;
export function resolve(given: Request<AnyId>, snapshot: Snapshot<AnyId>): Result<AnyId> {
  return resolveWith(given, snapshot);
}

/** What {@link resolveGradually} is read with. */
export interface GradualOptions {
  /** About how many items each part reads; 500 when left out. */
  readonly size?: number;
  /**
   * Ends the resolution once aborted, an `AbortSignal` for one: the next `next()` throws its
   * reason and reads nothing more.
   */
  readonly signal?: Signal;
}

/**
 * {@link resolve} read a part at a time: each `next()` reads about `size` items and the last one
 * gives the result, the same {@link resolve} gives. A caller can do other work between parts, and
 * end it there with `signal`.
 *
 * @example
 * ```ts
 * const parts = resolveGradually(request, snapshot);
 * let next = parts.next();
 * while (!next.done) next = parts.next();
 * const { ids } = next.value;
 * ```
 *
 * @since 0.3.0
 */
export function resolveGradually<Id extends number | string = number>(
  given: Request<Id>,
  snapshot: Snapshot<Id>,
  options?: GradualOptions,
): Generator<void, Result<Id>, void>;
export function resolveGradually(
  given: Request<AnyId>,
  snapshot: Snapshot<AnyId>,
  options: GradualOptions = {},
): Parts<Result<AnyId>> {
  const room = roomOf(options.size ?? PART_SIZE);
  return untilAborted(resolvedIn(given, snapshot, undefined, room), options.signal);
}

/** A resolution that notes what it does with one item when given notes. */
export function resolveWith(
  given: Request<AnyId>,
  snapshot: Snapshot<AnyId>,
  notes?: Notes,
): Result<AnyId> {
  return whole(resolvedIn(given, snapshot, notes));
}

function* resolvedIn(
  given: Request<AnyId>,
  snapshot: Snapshot<AnyId>,
  notes?: Notes,
  room?: Room,
): Parts<Result<AnyId>> {
  if (snapshot.loading) return result([], "loading");
  const request = prepared(given, notes?.origins);
  const absent = absentFrom(request, snapshot);
  if (absent.length) return result([], "absent", { absent });
  const ctx = contextOf(request, snapshot, notes, room);
  const manual = primaryKey(request.sort) === "manual";
  const got = yield* resolveSource(
    request.source,
    request.limit,
    baseSort(request, manual),
    0,
    ctx,
  );
  if (notes) notePast(got, manual, ctx);
  const ordered = manual ? placed(got, ctx) : got.ids;
  const shown = ordered.filter((id) => !ctx.hidden.has(id));
  const ids = shown.slice(0, Math.max(0, request.limit));
  noteLimit(shown, ids, request.limit, notes);
  const extra = "children" in got ? (got as CompositeResolved) : undefined;
  return result(ids, stateOf(ids, got, extra), {
    total: got.total,
    totalKind: got.totalKind,
    from: extra?.from,
    children: extra?.children,
    cut: STAGES.filter((stage) => ctx.cut.has(stage)),
  });
}
