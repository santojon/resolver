// A request to a result: each source kind and the steps they share, composites, the manual order,
// the cut and the state.
import { flagOf, plainText, textOf } from "./cells";
import { filterTypes, isGroup, passing } from "./conditions";
import { expandCondition } from "./definitions";
import { evaluateField } from "./fields";
import { revisionOf } from "./random";
import { holdsSortKey, placeManually, type SortContext, sortIds } from "./sorting";
import type {
  AppId,
  ChildProvenance,
  CompositeChild,
  CompositeSource,
  Condition,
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
  ids: AppId[];
  total?: number;
  state?: ResultState;
}

interface Context {
  readonly request: Request;
  readonly snapshot: Snapshot;
  readonly sorting: SortContext;
  readonly hidden: ReadonlySet<AppId>;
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

/** The first of the shortcuts that share a name and a launcher; Steam apps always stay. */
export function dedupeShortcuts(ids: readonly AppId[], s: Snapshot): AppId[] {
  const seen = new Set<string>();
  return ids.filter((id) => {
    if (!flagOf(s, id, "game.nonSteam")) return true;
    const name = plainText(textOf(s, id, "game.name") ?? "");
    if (!name) return false;
    const key = `${name}\u0000${textOf(s, id, "game.launcher") ?? ""}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** The first app of each title, except that a Steam app displaces an earlier shortcut. */
export function dedupeByTitle(ids: readonly AppId[], s: Snapshot): AppId[] {
  const winner = new Map<string, AppId>();
  const steam = (id: AppId) => !flagOf(s, id, "game.nonSteam");
  for (const id of ids) {
    const key = titleKey(textOf(s, id, "game.name") ?? `App ${id}`);
    if (!key) continue;
    const held = winner.get(key);
    if (held === undefined || (steam(id) && !steam(held))) winner.set(key, id);
  }
  const kept = new Set(winner.values());
  return ids.filter((id) => kept.has(id));
}

function fetchSize(source: Source, limit: number, hidden: number): number {
  const online = source.kind === "provided" && source.family === "online";
  const extra = online ? Math.max(10, Math.ceil(limit * 0.5)) : 0;
  return Math.min(limit + hidden * 2 + extra, limit * 3);
}

function finish(ids: readonly AppId[], source: Source, limit: number, ctx: Context): AppId[] {
  let out = ids.filter((id) => !ctx.hidden.has(id));
  if (ctx.request.dedupeByName && out.length > 1) out = dedupeByTitle(out, ctx.snapshot);
  return out.slice(0, fetchSize(source, limit, ctx.hidden.size));
}

const HIDDEN_ONLY: Snapshot = {
  apps: [0],
  fields: { "game.hidden": { kind: "boolean" } },
  cells: new Map([["game.hidden", new Map([[0, { state: "known", value: true }]])]]),
};

// A child filter that asks for Steam-hidden apps keeps them in a collection or a tab: one of its
// conditions on the hidden flag passes a hidden app on its own.
function asksForHidden(c: Condition | undefined, clock: Request["clock"]): boolean {
  if (!c) return false;
  if (isGroup(c)) return c.conditions.some((x) => asksForHidden(x, clock));
  if (!("field" in c) || c.field !== "game.hidden") return false;
  return evaluateField(c, 0, HIDDEN_ONLY, clock) === true;
}

function provided(
  source: ProvidedSource,
  limit: number,
  sort: Sort | undefined,
  ctx: Context,
): Resolved {
  const { snapshot: s } = ctx;
  if (!source.apps) return { ids: [], state: "absent" };
  if (source.state) return { ids: [], state: source.state };
  const clock = ctx.request.clock;
  const inLibrary = new Set(s.apps);
  let ids = [...new Set(source.apps)];
  const { family } = source;
  if (family === "collection" || family === "tab") {
    if (!source.keepsSteamHidden && !asksForHidden(source.childFilter, clock)) {
      ids = ids.filter((id) => !flagOf(s, id, "game.hidden"));
    }
    if (source.childFilter)
      ids = passing(
        source.childFilter,
        ids.filter((id) => inLibrary.has(id)),
        s,
        clock,
      );
    ids = dedupeShortcuts(sortIds(ids, sort, ctx.sorting), s);
    const total = family === "collection" ? ids.length : undefined;
    return { ids: finish(ids, source, limit, ctx), total };
  }
  if (family === "list") ids = ids.filter((id) => inLibrary.has(id));
  if (source.childFilter) ids = passing(source.childFilter, ids, s, clock);
  if (source.condition) ids = passing(source.condition, ids, s, clock);
  if (!(family === "smart" && primaryKey(sort) === "manual")) ids = sortIds(ids, sort, ctx.sorting);
  if (family === "external") ids = dedupeShortcuts(ids, s);
  return { ids: finish(ids, source, limit, ctx) };
}

function ownLimit(child: CompositeChild): number | undefined {
  const n = Number(child.limit);
  return Number.isFinite(n) && n >= 1 ? Math.min(Math.floor(n), OWN_LIMIT_CAP) : undefined;
}

// A child's own sort picks its games under any shelf sort; without one it follows the shelf, or
// keeps its own order when the shelf sorts by source order.
function childSort(
  child: CompositeChild,
  shelf: Sort | undefined,
  byName?: Sort,
): Sort | undefined {
  if (!child.sort) return primaryKey(shelf) === "source_order" ? { keys: "source_order" } : shelf;
  return primaryKey(child.sort) === "manual" ? byName : child.sort;
}

function interleave(groups: readonly AppId[][]): AppId[] {
  const seen = new Set<AppId>();
  const out: AppId[] = [];
  const cursors = groups.map(() => 0);
  for (let advanced = true; advanced; ) {
    advanced = false;
    groups.forEach((group, i) => {
      let at = cursors[i] ?? 0;
      while (at < group.length && seen.has(group[at] as AppId)) at++;
      if (at < group.length) {
        const id = group[at++] as AppId;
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
  from: Map<AppId, number>;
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
  const from = new Map<AppId, number>();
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
  // condition every app passes.
  const own = source.sort
    ? { ...source.sort, reverse: source.sort.reverse ?? sort?.reverse }
    : (sort ?? ctx.request.nameSort);
  const matched = passing(source.condition, ctx.snapshot.apps, ctx.snapshot, ctx.request.clock);
  const ids = dedupeShortcuts(sortIds(matched, own, ctx.sorting), ctx.snapshot);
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
      if (!source.apps) out.push(`source ${source.id}`);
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

function result(ids: AppId[], state: ResultState, rest: Partial<Result> = {}): Result {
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
      shelfId: request.shelfId,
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
