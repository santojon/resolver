// A request to a result: each source kind and the steps they share, composites, the manual order,
// the cut and the state.
import { plainText, roleFlag, roleText } from "./cells";
import { filterTypes, isGroup, passing } from "./conditions";
import { expandCondition } from "./definitions";
import { evaluateField } from "./fields";
import { revisionOf } from "./random";
import { holdsSortKey, placeManually, type SortContext, sortIds } from "./sorting";
import type {
  ChildProvenance,
  Clock,
  CompositeChild,
  CompositeSource,
  Condition,
  FieldId,
  ItemId,
  ProvidedSource,
  Request,
  Result,
  ResultState,
  Snapshot,
  Sort,
  Source,
} from "./types";

export const MAX_COMPOSITE_DEPTH = 4;
const CHILD_CAP = 600;
const OWN_LIMIT_CAP = 100;

interface Resolved {
  ids: ItemId[];
  total?: number;
  state?: ResultState;
}

interface Context {
  readonly request: Request;
  readonly snapshot: Snapshot;
  readonly sorting: SortContext;
  readonly hidden: ReadonlySet<ItemId>;
  readonly path: Set<Source>;
}

const keysOf = (sort: Sort | undefined): string[] =>
  sort ? (Array.isArray(sort.keys) ? [...sort.keys] : [sort.keys as string]) : [];
const primaryKey = (sort: Sort | undefined): string | undefined => keysOf(sort)[0];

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
export function dedupeAdded(ids: readonly ItemId[], s: Snapshot): ItemId[] {
  if (s.roles?.name === undefined) return [...ids];
  const seen = new Set<string>();
  return ids.filter((id) => !roleFlag(s, id, s.roles?.added) || firstOfName(s, id, seen));
}

// Whether an added item is the first of its name and group, which is then remembered; one without
// a name never is.
function firstOfName(s: Snapshot, id: ItemId, seen: Set<string>): boolean {
  const name = plainText(roleText(s, id, s.roles?.name) ?? "");
  const key = `${name}\u0000${roleText(s, id, s.roles?.group) ?? ""}`;
  if (!name || seen.has(key)) return false;
  seen.add(key);
  return true;
}

// An item not added by hand displaces an added one of the same name.
const displaces = (s: Snapshot, id: ItemId, held: ItemId | undefined) =>
  held === undefined || (!roleFlag(s, id, s.roles?.added) && roleFlag(s, held, s.roles?.added));

/** The first item of each name, except that one not added by hand displaces an added one; an
 *  item with no known name compares as the prefix and its id. */
export function dedupeByTitle(ids: readonly ItemId[], s: Snapshot, unnamedPrefix = ""): ItemId[] {
  const winner = new Map<string, ItemId>();
  for (const id of ids) {
    const key = titleKey(roleText(s, id, s.roles?.name) ?? `${unnamedPrefix}${id}`);
    if (key && displaces(s, id, winner.get(key))) winner.set(key, id);
  }
  const kept = new Set(winner.values());
  return ids.filter((id) => kept.has(id));
}

function fetchSize(source: Source, limit: number, hidden: number): number {
  const online = source.kind === "provided" && source.family === "online";
  const extra = online ? Math.max(10, Math.ceil(limit * 0.5)) : 0;
  return Math.min(limit + hidden * 2 + extra, limit * 3);
}

function finish(ids: readonly ItemId[], source: Source, limit: number, ctx: Context): ItemId[] {
  let out = ids.filter((id) => !ctx.hidden.has(id));
  if (ctx.request.dedupeByName && out.length > 1)
    out = dedupeByTitle(out, ctx.snapshot, ctx.request.unnamedPrefix);
  return out.slice(0, fetchSize(source, limit, ctx.hidden.size));
}

const hiddenOnly = (field: FieldId): Snapshot => ({
  items: [0],
  fields: { [field]: { kind: "boolean" } },
  cells: new Map([[field, new Map([[0, { state: "known", value: true }]])]]),
});

// A child filter that asks for hidden items keeps them in a collection or a tab: one of its
// conditions on the hidden field passes a hidden item on its own.
function asksForHidden(c: Condition | undefined, field: FieldId, clock: Clock): boolean {
  if (!c) return false;
  if (isGroup(c)) return c.conditions.some((x) => asksForHidden(x, field, clock));
  if (!("field" in c) || c.field !== field) return false;
  return evaluateField(c, 0, hiddenOnly(field), clock) === true;
}

function keepsHidden(source: ProvidedSource, s: Snapshot, clock: Clock): boolean {
  const field = s.roles?.hidden;
  return (
    field === undefined ||
    source.keepsHidden === true ||
    asksForHidden(source.childFilter, field, clock)
  );
}

const inLibrary = (s: Snapshot) => {
  const library = new Set(s.items);
  return (id: ItemId) => library.has(id);
};

// A collection or a tab: its child filter reads only library items, and added items of the same
// name stay once after the sort.
function held(
  source: ProvidedSource,
  given: ItemId[],
  limit: number,
  sort: Sort | undefined,
  ctx: Context,
): Resolved {
  const { snapshot: s, request } = ctx;
  let ids = keepsHidden(source, s, request.clock)
    ? given
    : given.filter((id) => !roleFlag(s, id, s.roles?.hidden));
  if (source.childFilter)
    ids = passing(source.childFilter, ids.filter(inLibrary(s)), s, request.clock);
  ids = dedupeAdded(sortIds(ids, sort, ctx.sorting), s);
  const total = source.family === "collection" ? ids.length : undefined;
  return { ids: finish(ids, source, limit, ctx), total };
}

function answered(
  source: ProvidedSource,
  given: ItemId[],
  sort: Sort | undefined,
  ctx: Context,
): ItemId[] {
  const { snapshot: s, request } = ctx;
  const listed = source.family === "list" ? given.filter(inLibrary(s)) : given;
  const filtered = passing(source.childFilter, listed, s, request.clock);
  const matched = passing(source.condition, filtered, s, request.clock);
  const manual = source.family === "smart" && primaryKey(sort) === "manual";
  const ordered = manual ? matched : sortIds(matched, sort, ctx.sorting);
  return source.family === "external" ? dedupeAdded(ordered, s) : ordered;
}

function provided(
  source: ProvidedSource,
  limit: number,
  sort: Sort | undefined,
  ctx: Context,
): Resolved {
  if (!source.items) return { ids: [], state: "absent" };
  if (source.state) return { ids: [], state: source.state };
  const ids = [...new Set(source.items)];
  if (source.family === "collection" || source.family === "tab")
    return held(source, ids, limit, sort, ctx);
  return { ids: finish(answered(source, ids, sort, ctx), source, limit, ctx) };
}

function ownLimit(child: CompositeChild): number | undefined {
  const n = Number(child.limit);
  return Number.isFinite(n) && n >= 1 ? Math.min(Math.floor(n), OWN_LIMIT_CAP) : undefined;
}

// A child's own sort picks its items under any sort of the view; without one it follows the
// view's, or keeps its own order when the view sorts by source order.
function childSort(child: CompositeChild, view: Sort | undefined, byName?: Sort): Sort | undefined {
  if (!child.sort) return primaryKey(view) === "source_order" ? { keys: "source_order" } : view;
  return primaryKey(child.sort) === "manual" ? byName : child.sort;
}

function interleave(groups: readonly ItemId[][]): ItemId[] {
  const seen = new Set<ItemId>();
  const out: ItemId[] = [];
  const cursors = groups.map(() => 0);
  for (let advanced = true; advanced; ) {
    advanced = false;
    groups.forEach((group, i) => {
      let at = cursors[i] ?? 0;
      while (at < group.length && seen.has(group[at] as ItemId)) at++;
      if (at < group.length) {
        const id = group[at++] as ItemId;
        seen.add(id);
        out.push(id);
        advanced = true;
      }
      cursors[i] = at;
    });
  }
  return out;
}

// A filter child's own sort is the filter's.
function childSource(child: CompositeChild, order: Sort | undefined): Source {
  const { source } = child;
  return source.kind === "filter" && child.sort ? { ...source, sort: order } : source;
}

interface CompositeResolved extends Resolved {
  from: Map<ItemId, number>;
  children: ChildProvenance[];
}

function composite(
  source: CompositeSource,
  limit: number,
  sort: Sort | undefined,
  depth: number,
  ctx: Context,
): CompositeResolved {
  const empty = (state: ResultState): CompositeResolved => ({
    ids: [],
    state,
    from: new Map(),
    children: [],
  });
  if (depth >= MAX_COMPOSITE_DEPTH || ctx.path.has(source)) return empty("error");
  if (source.children.length === 0) return empty("empty");
  ctx.path.add(source);
  const size = fetchSize(source, limit, ctx.hidden.size);
  const cap = source.joinedFilter ? CHILD_CAP : Math.min(Math.max(size * 4, 200), CHILD_CAP);
  const results = source.children.map((child) => {
    const own = ownLimit(child);
    const placed = primaryKey(child.sort) === "manual" ? child.placed : undefined;
    const read = own ? Math.min(own + (placed?.length ?? 0), cap) : cap;
    const order = childSort(child, sort, ctx.request.nameSort);
    const got = resolveSource(childSource(child, order), read, order, depth + 1, ctx);
    let ids = placed
      ? placeManually(
          got.ids,
          placed.filter((id) => got.ids.includes(id)),
        )
      : got.ids;
    // The composite's child filter holds on every child, together with the child's own.
    if (source.childFilter) ids = passing(source.childFilter, ids, ctx.snapshot, ctx.request.clock);
    if (own) ids = ids.slice(0, own);
    return { ...got, ids, cut: own !== undefined && got.ids.length > own };
  });
  ctx.path.delete(source);
  const groups = results.map((r) => r.ids);
  let merged =
    source.combine === "intersection"
      ? (groups[0] ?? []).filter((id) => groups.slice(1).every((g) => g.includes(id)))
      : primaryKey(sort) === "source_order"
        ? [...new Set(groups.flat())]
        : interleave(groups);
  if (source.joinedFilter)
    merged = passing(source.joinedFilter, merged, ctx.snapshot, ctx.request.clock);
  const primary = primaryKey(sort);
  const picked = source.children.some((c) => c.sort !== undefined || ownLimit(c) !== undefined);
  const keeps =
    !primary ||
    primary === "manual" ||
    primary === "source_order" ||
    (primary === "random" && !picked);
  if (!keeps && merged.length > 1) merged = sortIds(merged, sort, ctx.sorting);
  const whole = results.every((r) => r.total !== undefined && !r.cut && r.ids.length === r.total);
  const from = new Map<ItemId, number>();
  groups.forEach((group, i) => {
    for (const id of group) if (!from.has(id)) from.set(id, i);
  });
  return {
    ids: finish(merged, source, limit, ctx),
    total: whole ? merged.length : undefined,
    from,
    children: results.map((r) => ({
      state: r.state ?? (r.ids.length ? "ready" : "empty"),
      count: r.ids.length,
    })),
    state: results.some((r) => r.state === "error") && merged.length === 0 ? "error" : undefined,
  };
}

function resolveSource(
  source: Source,
  limit: number,
  sort: Sort | undefined,
  depth: number,
  ctx: Context,
): Resolved {
  if (source.kind === "provided") return provided(source, limit, sort, ctx);
  if (source.kind === "composite") return composite(source, limit, sort, depth, ctx);
  // A filter orders by its own sort, else by the sort it is given, else by name; without a
  // condition every item passes.
  const own = source.sort
    ? { ...source.sort, reverse: source.sort.reverse ?? sort?.reverse }
    : (sort ?? ctx.request.nameSort);
  const matched = passing(source.condition, ctx.snapshot.items, ctx.snapshot, ctx.request.clock);
  const ids = dedupeAdded(sortIds(matched, own, ctx.sorting), ctx.snapshot);
  return { ids: finish(ids, source, limit, ctx), total: ids.length };
}

// Every condition of the request read through the definitions; a source seen twice stays one.
function prepared(request: Request): Request {
  const definitions = request.definitions ?? {};
  const read = (c: Condition | undefined, joined = false) =>
    c && expandCondition(c, definitions, request.clock, joined);
  const done = new Map<Source, Source>();
  const walk = (source: Source): Source => {
    const seen = done.get(source);
    if (seen) return seen;
    if (source.kind === "provided") {
      const out = {
        ...source,
        childFilter: read(source.childFilter),
        condition: read(source.condition),
      };
      done.set(source, out);
      return out;
    }
    if (source.kind === "filter") {
      const out = { ...source, condition: read(source.condition) };
      done.set(source, out);
      return out;
    }
    const children: CompositeChild[] = [];
    const out: CompositeSource = {
      ...source,
      children,
      childFilter: read(source.childFilter),
      joinedFilter: read(source.joinedFilter, true),
    };
    done.set(source, out);
    for (const child of source.children) children.push({ ...child, source: walk(child.source) });
    return out;
  };
  return { ...request, source: walk(request.source) };
}

function absentFrom(request: Request, snapshot: Snapshot): string[] {
  const out: string[] = [];
  const sortCtx = { snapshot, orders: request.orders, definitions: request.definitions };
  const sorts = (sort: Sort | undefined) => {
    for (const key of keysOf(sort)) if (!holdsSortKey(key, sortCtx)) out.push(`sort ${key}`);
  };
  const conditions = (c: Condition | undefined, label = "condition") => {
    for (const type of filterTypes(c)) out.push(`${label} ${type}`);
  };
  const seen = new Set<Source>();
  const walk = (source: Source) => {
    if (seen.has(source)) return;
    seen.add(source);
    if (source.kind === "provided") {
      if (!source.items) out.push(`source ${source.id}`);
      conditions(source.childFilter);
      conditions(source.condition);
    } else if (source.kind === "filter") {
      conditions(source.condition);
      sorts(source.sort);
    } else {
      conditions(source.childFilter);
      conditions(source.joinedFilter, "joined-result condition");
      for (const child of source.children) {
        walk(child.source);
        sorts(child.sort);
      }
    }
  };
  sorts(request.sort);
  sorts(request.manualBase);
  sorts(request.nameSort);
  walk(request.source);
  return [...new Set(out)];
}

/** Every source, filter type and sort key the request names that nothing defines or holds. */
export function absentIn(request: Request, snapshot: Snapshot): string[] {
  return absentFrom(prepared(request), snapshot);
}

function result(ids: ItemId[], state: ResultState, rest: Partial<Result> = {}): Result {
  const total = rest.total;
  return {
    ids,
    ...(total === undefined ? {} : { total }),
    state,
    absent: rest.absent ?? [],
    revision: revisionOf([ids, state, total ?? null]),
    from: rest.from ?? new Map(),
    children: rest.children ?? [],
  };
}

export function resolve(given: Request, snapshot: Snapshot): Result {
  if (snapshot.loading) return result([], "loading");
  const request = prepared(given);
  const absent = absentFrom(request, snapshot);
  if (absent.length) return result([], "absent", { absent });
  const ctx: Context = {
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
    },
    hidden: new Set(request.hidden ?? []),
    path: new Set(),
  };
  const manual = primaryKey(request.sort) === "manual";
  // A composite without a base sort keeps its combined order, each child in its own.
  const base = manual
    ? (request.manualBase ?? (request.source.kind === "composite" ? undefined : request.nameSort))
    : request.sort;
  const got = resolveSource(request.source, request.limit, base, 0, ctx);
  let ids = manual ? placeManually(got.ids, request.manualOrder, ctx.hidden) : got.ids;
  ids = ids.filter((id) => !ctx.hidden.has(id)).slice(0, Math.max(0, request.limit));
  const extra = "children" in got ? (got as CompositeResolved) : undefined;
  const failed = extra?.children.find((c) => c.state === "error" || c.state === "offline");
  const state: ResultState =
    ids.length > 0 ? "ready" : (got.state ?? (failed ? failed.state : "empty"));
  return result(ids, state, { total: got.total, from: extra?.from, children: extra?.children });
}
