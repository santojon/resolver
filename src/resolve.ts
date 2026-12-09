// A request to a result: the source resolved, the manual order laid over it with the pinned items
// after, the cut to the limit, the state, and whether a bounded resolution left items out.
import { absentFrom, prepared } from "./absent";
import { type CompositeResolved, resolveSource } from "./composites";
import type { Context, Resolved } from "./finish";
import { revisionOf } from "./random";
import type { CutStage, Request, Result, ResultState } from "./request-types";
import type { AnyId, Snapshot } from "./snapshot-types";
import { placeManually, primaryKey } from "./sorting";
import type { Sort } from "./source-types";

const STAGES: readonly CutStage[] = ["manualOrder", "children", "ownLimit"];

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

function contextOf(request: Request<AnyId>, snapshot: Snapshot<AnyId>): Context {
  return {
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
  return [...arranged, ...new Set(pins)];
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
 */
export function resolve<Id extends number | string = number>(
  given: Request<Id>,
  snapshot: Snapshot<Id>,
): Result<Id>;
export function resolve(given: Request<AnyId>, snapshot: Snapshot<AnyId>): Result<AnyId> {
  if (snapshot.loading) return result([], "loading");
  const request = prepared(given);
  const absent = absentFrom(request, snapshot);
  if (absent.length) return result([], "absent", { absent });
  const ctx = contextOf(request, snapshot);
  const manual = primaryKey(request.sort) === "manual";
  const got = resolveSource(request.source, request.limit, baseSort(request, manual), 0, ctx);
  const ordered = manual ? placed(got, ctx) : got.ids;
  const ids = ordered.filter((id) => !ctx.hidden.has(id)).slice(0, Math.max(0, request.limit));
  const extra = "children" in got ? (got as CompositeResolved) : undefined;
  return result(ids, stateOf(ids, got, extra), {
    total: got.total,
    totalKind: got.totalKind,
    from: extra?.from,
    children: extra?.children,
    cut: STAGES.filter((stage) => ctx.cut.has(stage)),
  });
}
