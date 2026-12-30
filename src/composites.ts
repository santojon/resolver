// Composite sources: each child read with its own pick, the children joined, and the joined list
// filtered and ordered.
import { type Context, finish, keptCount, type Resolved, readSize, sizeIn } from "./finish";
import { inChild, noteMet } from "./notes";
import type { ChildProvenance, ResultState } from "./request-types";
import type { AnyId } from "./snapshot-types";
import type { Parts } from "./parts";
import { placeManually, primaryKey, sortIdsInParts } from "./sorting";
import type { CompositeChild, CompositeSource, Sort, Source } from "./source-types";
import { filtered, passingIn, provided } from "./sources";

/** How many composites deep a source resolves; one level deeper gives no item and `error`. */
export const MAX_COMPOSITE_DEPTH = 4;
const CHILD_CAP = 600;
const OWN_LIMIT_CAP = 100;

// A limit is a value that converts to a number from 1, cut to a whole number; a bounded
// resolution cuts it to at most 100.
function ownLimit(child: CompositeChild<AnyId>, bounded = false): number | undefined {
  const n = Number(child.limit);
  if (!Number.isFinite(n) || n < 1) return undefined;
  return bounded ? Math.min(Math.floor(n), OWN_LIMIT_CAP) : Math.floor(n);
}

// A child's own sort picks its items under any sort of the view; without one it follows the
// view's, or keeps its own order when the view sorts by source order.
function childSort(
  child: CompositeChild<AnyId>,
  view: Sort | undefined,
  byName?: Sort,
): Sort | undefined {
  if (!child.sort) return primaryKey(view) === "source_order" ? { keys: "source_order" } : view;
  return primaryKey(child.sort) === "manual" ? byName : child.sort;
}

// The next item of a group that is not seen yet, from its cursor; the cursor moves past it.
function takeNext(group: readonly AnyId[], cursors: number[], i: number, seen: Set<AnyId>) {
  let at = cursors[i] ?? 0;
  while (at < group.length && seen.has(group[at] as AnyId)) at++;
  const id = at < group.length ? group[at++] : undefined;
  cursors[i] = at;
  return id;
}

function interleave(groups: readonly AnyId[][]): AnyId[] {
  const seen = new Set<AnyId>();
  const out: AnyId[] = [];
  const cursors = groups.map(() => 0);
  for (let advanced = true; advanced; ) {
    advanced = false;
    groups.forEach((group, i) => {
      const id = takeNext(group, cursors, i, seen);
      if (id === undefined) return;
      seen.add(id);
      out.push(id);
      advanced = true;
    });
  }
  return out;
}

// A filter child's own sort is the filter's.
function childSource(child: CompositeChild<AnyId>, order: Sort | undefined): Source<AnyId> {
  const { source } = child;
  return source.kind === "filter" && child.sort ? { ...source, sort: order } : source;
}

export interface CompositeResolved extends Resolved {
  from: Map<AnyId, number>;
  children: ChildProvenance[];
}

interface ChildResolved extends Resolved {
  /** Its own limit left items out. */
  cut: boolean;
}

const emptied = (state: ResultState): CompositeResolved => ({
  ids: [],
  state,
  from: new Map(),
  children: [],
});

const placedOf = (child: CompositeChild<AnyId>) =>
  primaryKey(child.sort) === "manual" ? child.placed : undefined;

// A bounded child reads its own limit and the items placed by hand, up to the cap; an exact one
// reads all it holds.
function childRead(child: CompositeChild<AnyId>, cap: number, ctx: Context): number {
  if (!ctx.bounded) return Number.POSITIVE_INFINITY;
  const own = ownLimit(child, true);
  return own ? Math.min(own + (placedOf(child)?.length ?? 0), cap) : cap;
}

function childCap(source: CompositeSource<AnyId>, size: number): number {
  return source.joinedFilter ? CHILD_CAP : Math.min(Math.max(size * 4, 200), CHILD_CAP);
}

// A child read short leaves items out, unless its own limit alone explains it: the composite has
// no child filter and the child places no item past the read.
function readShort(
  source: CompositeSource<AnyId>,
  got: Resolved,
  own: number | undefined,
  placed: readonly AnyId[] | undefined,
): boolean {
  const past = new Set(got.past);
  if (past.size === 0) return false;
  if (own === undefined || source.childFilter) return true;
  return placed?.some((id) => past.has(id)) ?? false;
}

// The cap on an own limit leaves items out when the child, after the child filter, had more than
// the capped limit, or held more than it was read for.
const capped = (own: number, got: Resolved, given: number) =>
  given > own || (got.past?.length ?? 0) > 0;

function noteCuts(
  source: CompositeSource<AnyId>,
  child: CompositeChild<AnyId>,
  got: Resolved,
  given: number,
  ctx: Context,
): void {
  const own = ownLimit(child, true);
  if (readShort(source, got, own, placedOf(child))) ctx.cut.add("children");
  if (!ctx.bounded || own === undefined || own === ownLimit(child)) return;
  if (capped(own, got, given)) ctx.cut.add("ownLimit");
}

// The items placed by hand that the child gave, over its own order.
function placedIn(ids: AnyId[], placed: readonly AnyId[]): AnyId[] {
  const given = new Set(ids);
  return placeManually(
    ids,
    placed.filter((id) => given.has(id)),
  );
}

// An item at a place past an own limit, or past one cut to the cap, which a bounded resolution
// reports as a cut.
function notePlace(child: CompositeChild<AnyId>, place: number, own: number, ctx: Context) {
  if (place >= own && place < (ownLimit(child) ?? own)) {
    noteMet(ctx.notes, "cut", false, () => ({ stage: "ownLimit" }));
    return;
  }
  noteMet(ctx.notes, "ownLimit", place < own, () => ({ place, limit: own }));
}

function noteOwnLimit(child: CompositeChild<AnyId>, ids: AnyId[], own: number, ctx: Context) {
  const place = ctx.notes ? ids.indexOf(ctx.notes.item) : -1;
  if (place >= 0) notePlace(child, place, own, ctx);
}

// An item past the child's read: a cut, unless the own limit alone explains it.
function notePast(
  source: CompositeSource<AnyId>,
  child: CompositeChild<AnyId>,
  got: Resolved,
  ctx: Context,
): void {
  const at = ctx.notes ? (got.past?.indexOf(ctx.notes.item) ?? -1) : -1;
  if (at < 0) return;
  const own = ownLimit(child, true);
  if (own === undefined || readShort(source, got, own, placedOf(child))) {
    noteMet(ctx.notes, "cut", false, () => ({ stage: "children" }));
    return;
  }
  notePlace(child, got.ids.length + at, own, ctx);
}

function* resolveChild(
  source: CompositeSource<AnyId>,
  child: CompositeChild<AnyId>,
  cap: number,
  sort: Sort | undefined,
  depth: number,
  ctx: Context,
): Parts<ChildResolved> {
  const own = ownLimit(child, ctx.bounded);
  const placed = placedOf(child);
  const order = childSort(child, sort, ctx.request.nameSort);
  const read = childRead(child, cap, ctx);
  const got = yield* resolveSource(childSource(child, order), read, order, depth + 1, ctx);
  const ordered = placed ? placedIn(got.ids, placed) : got.ids;
  // The composite's child filter holds on every child, together with the child's own.
  const filtered = yield* passingIn(source.childFilter, ordered, "childFilter", ctx);
  noteCuts(source, child, got, filtered.length, ctx);
  notePast(source, child, got, ctx);
  if (own) noteOwnLimit(child, filtered, own, ctx);
  const ids = own ? filtered.slice(0, own) : filtered;
  return { ...got, ids, cut: own !== undefined && got.ids.length > own };
}

function combined(
  source: CompositeSource<AnyId>,
  groups: AnyId[][],
  sort: Sort | undefined,
): AnyId[] {
  if (source.combine === "intersection") {
    const others = groups.slice(1).map((g) => new Set(g));
    return (groups[0] ?? []).filter((id) => others.every((g) => g.has(id)));
  }
  return primaryKey(sort) === "source_order" ? [...new Set(groups.flat())] : interleave(groups);
}

// The combined order stands when the view keeps source order or places by hand, or asks for a
// random order while no child picks its own.
function keepsOrder(source: CompositeSource<AnyId>, sort: Sort | undefined): boolean {
  const primary = primaryKey(sort);
  const picked = source.children.some((c) => c.sort !== undefined || ownLimit(c) !== undefined);
  return (
    !primary ||
    primary === "manual" ||
    primary === "source_order" ||
    (primary === "random" && !picked)
  );
}

function noteJoin(groups: AnyId[][], merged: AnyId[], ctx: Context): void {
  const item = ctx.notes?.item;
  const from = groups.flatMap((group, i) => (group.includes(item as AnyId) ? [i] : []));
  if (from.length > 0) noteMet(ctx.notes, "join", merged.includes(item as AnyId), () => ({ from }));
}

function* joinChildren(
  source: CompositeSource<AnyId>,
  groups: AnyId[][],
  sort: Sort | undefined,
  ctx: Context,
): Parts<AnyId[]> {
  const merged = combined(source, groups, sort);
  if (ctx.notes) noteJoin(groups, merged, ctx);
  const joined = yield* passingIn(source.joinedFilter, merged, "joinedFilter", ctx);
  return !keepsOrder(source, sort) && joined.length > 1
    ? yield* sortIdsInParts(joined, sort, ctx.sorting, ctx.room)
    : joined;
}

// The index of the first child that gives each item.
function firstGroup(groups: AnyId[][]): Map<AnyId, number> {
  const from = new Map<AnyId, number>();
  groups.forEach((group, i) => {
    group.forEach((id) => {
      if (!from.has(id)) from.set(id, i);
    });
  });
  return from;
}

const isWhole = (results: ChildResolved[]) =>
  results.every((r) => r.total !== undefined && !r.cut && r.ids.length === r.total);

// A composite's total, when every child gave all its total: the items its joined list kept, an
// estimate when a child's is.
function totalOf(results: ChildResolved[], done: Resolved): Pick<Resolved, "total" | "totalKind"> {
  if (!isWhole(results)) return {};
  const estimated = results.some((r) => r.totalKind === "estimated");
  return { total: keptCount(done), totalKind: estimated ? "estimated" : "exact" };
}

const errored = (results: ChildResolved[], merged: AnyId[]): ResultState | undefined =>
  results.some((r) => r.state === "error") && merged.length === 0 ? "error" : undefined;

const childState = (r: ChildResolved): ChildProvenance => ({
  state: r.state ?? (r.ids.length ? "ready" : "empty"),
  count: r.ids.length,
});

function* composite(
  source: CompositeSource<AnyId>,
  limit: number,
  sort: Sort | undefined,
  depth: number,
  ctx: Context,
): Parts<CompositeResolved> {
  if (depth >= MAX_COMPOSITE_DEPTH || ctx.path.has(source)) return emptied("error");
  if (source.children.length === 0) return emptied("empty");
  ctx.path.add(source);
  const cap = childCap(source, readSize(limit, ctx.hidden.size));
  const results: ChildResolved[] = [];
  for (const [i, child] of source.children.entries()) {
    results.push(yield* inChild(ctx.notes, i, resolveChild(source, child, cap, sort, depth, ctx)));
  }
  ctx.path.delete(source);
  const groups = results.map((r) => r.ids);
  const merged = yield* joinChildren(source, groups, sort, ctx);
  const done = finish(merged, sizeIn(ctx, limit), ctx);
  return {
    ...done,
    ...totalOf(results, done),
    from: firstGroup(groups),
    children: results.map(childState),
    state: errored(results, merged),
  };
}

/** A source of any kind; `depth` counts the composites above it. */
export function resolveSource(
  source: Source<AnyId>,
  limit: number,
  sort: Sort | undefined,
  depth: number,
  ctx: Context,
): Parts<Resolved> {
  if (source.kind === "provided") return provided(source, limit, sort, ctx);
  if (source.kind === "composite") return composite(source, limit, sort, depth, ctx);
  return filtered(source, limit, sort, ctx);
}
