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
  FilterSource,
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

// The next item of a group that is not seen yet, from its cursor; the cursor moves past it.
function takeNext(group: readonly ItemId[], cursors: number[], i: number, seen: Set<ItemId>) {
  let at = cursors[i] ?? 0;
  while (at < group.length && seen.has(group[at] as ItemId)) at++;
  const id = at < group.length ? group[at++] : undefined;
  cursors[i] = at;
  return id;
}

function interleave(groups: readonly ItemId[][]): ItemId[] {
  const seen = new Set<ItemId>();
  const out: ItemId[] = [];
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
function childSource(child: CompositeChild, order: Sort | undefined): Source {
  const { source } = child;
  return source.kind === "filter" && child.sort ? { ...source, sort: order } : source;
}

interface CompositeResolved extends Resolved {
  from: Map<ItemId, number>;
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

const placedOf = (child: CompositeChild) =>
  primaryKey(child.sort) === "manual" ? child.placed : undefined;

// A child reads its own limit and the items placed by hand, up to the cap.
function childRead(child: CompositeChild, cap: number): number {
  const own = ownLimit(child);
  return own ? Math.min(own + (placedOf(child)?.length ?? 0), cap) : cap;
}

function childCap(source: CompositeSource, size: number): number {
  return source.joinedFilter ? CHILD_CAP : Math.min(Math.max(size * 4, 200), CHILD_CAP);
}

function resolveChild(
  source: CompositeSource,
  child: CompositeChild,
  cap: number,
  sort: Sort | undefined,
  depth: number,
  ctx: Context,
): ChildResolved {
  const own = ownLimit(child);
  const placed = placedOf(child);
  const order = childSort(child, sort, ctx.request.nameSort);
  const got = resolveSource(
    childSource(child, order),
    childRead(child, cap),
    order,
    depth + 1,
    ctx,
  );
  const ordered = placed
    ? placeManually(
        got.ids,
        placed.filter((id) => got.ids.includes(id)),
      )
    : got.ids;
  // The composite's child filter holds on every child, together with the child's own.
  const filtered = source.childFilter
    ? passing(source.childFilter, ordered, ctx.snapshot, ctx.request.clock)
    : ordered;
  const ids = own ? filtered.slice(0, own) : filtered;
  return { ...got, ids, cut: own !== undefined && got.ids.length > own };
}

function combined(source: CompositeSource, groups: ItemId[][], sort: Sort | undefined): ItemId[] {
  if (source.combine === "intersection") {
    return (groups[0] ?? []).filter((id) => groups.slice(1).every((g) => g.includes(id)));
  }
  return primaryKey(sort) === "source_order" ? [...new Set(groups.flat())] : interleave(groups);
}

// The combined order stands when the view keeps source order or places by hand, or asks for a
// random order while no child picks its own.
function keepsOrder(source: CompositeSource, sort: Sort | undefined): boolean {
  const primary = primaryKey(sort);
  const picked = source.children.some((c) => c.sort !== undefined || ownLimit(c) !== undefined);
  return (
    !primary ||
    primary === "manual" ||
    primary === "source_order" ||
    (primary === "random" && !picked)
  );
}

function joinChildren(
  source: CompositeSource,
  groups: ItemId[][],
  sort: Sort | undefined,
  ctx: Context,
): ItemId[] {
  const { snapshot, request } = ctx;
  const merged = combined(source, groups, sort);
  const joined = source.joinedFilter
    ? passing(source.joinedFilter, merged, snapshot, request.clock)
    : merged;
  return !keepsOrder(source, sort) && joined.length > 1
    ? sortIds(joined, sort, ctx.sorting)
    : joined;
}

// The index of the first child that gives each item.
function firstGroup(groups: ItemId[][]): Map<ItemId, number> {
  const from = new Map<ItemId, number>();
  groups.forEach((group, i) => {
    group.forEach((id) => {
      if (!from.has(id)) from.set(id, i);
    });
  });
  return from;
}

const isWhole = (results: ChildResolved[]) =>
  results.every((r) => r.total !== undefined && !r.cut && r.ids.length === r.total);

const errored = (results: ChildResolved[], merged: ItemId[]): ResultState | undefined =>
  results.some((r) => r.state === "error") && merged.length === 0 ? "error" : undefined;

const childState = (r: ChildResolved): ChildProvenance => ({
  state: r.state ?? (r.ids.length ? "ready" : "empty"),
  count: r.ids.length,
});

function composite(
  source: CompositeSource,
  limit: number,
  sort: Sort | undefined,
  depth: number,
  ctx: Context,
): CompositeResolved {
  if (depth >= MAX_COMPOSITE_DEPTH || ctx.path.has(source)) return emptied("error");
  if (source.children.length === 0) return emptied("empty");
  ctx.path.add(source);
  const cap = childCap(source, fetchSize(source, limit, ctx.hidden.size));
  const results = source.children.map((child) =>
    resolveChild(source, child, cap, sort, depth, ctx),
  );
  ctx.path.delete(source);
  const groups = results.map((r) => r.ids);
  const merged = joinChildren(source, groups, sort, ctx);
  return {
    ids: finish(merged, source, limit, ctx),
    total: isWhole(results) ? merged.length : undefined,
    from: firstGroup(groups),
    children: results.map(childState),
    state: errored(results, merged),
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

type Reader = (c: Condition | undefined, joined?: boolean) => Condition | undefined;

function readLeaf(source: ProvidedSource | FilterSource, read: Reader): Source {
  if (source.kind === "filter") return { ...source, condition: read(source.condition) };
  return { ...source, childFilter: read(source.childFilter), condition: read(source.condition) };
}

// The composite is remembered before its children are read, so a source that holds itself reads
// as the same copy.
function readComposite(
  source: CompositeSource,
  read: Reader,
  done: Map<Source, Source>,
  walk: (source: Source) => Source,
): Source {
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
}

// Every condition of the request read through the definitions; a source seen twice stays one.
function prepared(request: Request): Request {
  const definitions = request.definitions ?? {};
  const read: Reader = (c, joined = false) =>
    c && expandCondition(c, definitions, request.clock, joined);
  const done = new Map<Source, Source>();
  const walk = (source: Source): Source => {
    const seen = done.get(source);
    if (seen) return seen;
    if (source.kind === "composite") return readComposite(source, read, done, walk);
    const out = readLeaf(source, read);
    done.set(source, out);
    return out;
  };
  return { ...request, source: walk(request.source) };
}

type SortCheck = Pick<SortContext, "snapshot" | "orders" | "definitions">;

function absentSorts(sort: Sort | undefined, check: SortCheck, out: string[]): void {
  for (const key of keysOf(sort)) if (!holdsSortKey(key, check)) out.push(`sort ${key}`);
}

function absentConditions(c: Condition | undefined, out: string[], label = "condition"): void {
  for (const type of filterTypes(c)) out.push(`${label} ${type}`);
}

function absentInComposite(
  source: CompositeSource,
  check: SortCheck,
  seen: Set<Source>,
  out: string[],
): void {
  absentConditions(source.childFilter, out);
  absentConditions(source.joinedFilter, out, "joined-result condition");
  for (const child of source.children) {
    scan(child.source, check, seen, out);
    absentSorts(child.sort, check, out);
  }
}

function absentInProvided(source: ProvidedSource, out: string[]): void {
  if (!source.items) out.push(`source ${source.id}`);
  absentConditions(source.childFilter, out);
  absentConditions(source.condition, out);
}

function absentInFilter(source: FilterSource, check: SortCheck, out: string[]): void {
  absentConditions(source.condition, out);
  absentSorts(source.sort, check, out);
}

function scan(source: Source, check: SortCheck, seen: Set<Source>, out: string[]): void {
  if (seen.has(source)) return;
  seen.add(source);
  if (source.kind === "provided") absentInProvided(source, out);
  else if (source.kind === "filter") absentInFilter(source, check, out);
  else absentInComposite(source, check, seen, out);
}

function absentFrom(request: Request, snapshot: Snapshot): string[] {
  const out: string[] = [];
  const check = { snapshot, orders: request.orders, definitions: request.definitions };
  for (const sort of [request.sort, request.manualBase, request.nameSort]) {
    absentSorts(sort, check, out);
  }
  scan(request.source, check, new Set(), out);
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

function contextOf(request: Request, snapshot: Snapshot): Context {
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
    },
    hidden: new Set(request.hidden ?? []),
    path: new Set(),
  };
}

// A composite without a base sort keeps its combined order, each child in its own.
function baseSort(request: Request, manual: boolean): Sort | undefined {
  if (!manual) return request.sort;
  return request.manualBase ?? (request.source.kind === "composite" ? undefined : request.nameSort);
}

function stateOf(ids: ItemId[], got: Resolved, extra: CompositeResolved | undefined): ResultState {
  if (ids.length > 0) return "ready";
  const failed = extra?.children.find((c) => c.state === "error" || c.state === "offline");
  return got.state ?? failed?.state ?? "empty";
}

export function resolve(given: Request, snapshot: Snapshot): Result {
  if (snapshot.loading) return result([], "loading");
  const request = prepared(given);
  const absent = absentFrom(request, snapshot);
  if (absent.length) return result([], "absent", { absent });
  const ctx = contextOf(request, snapshot);
  const manual = primaryKey(request.sort) === "manual";
  const got = resolveSource(request.source, request.limit, baseSort(request, manual), 0, ctx);
  const placed = manual ? placeManually(got.ids, request.manualOrder, ctx.hidden) : got.ids;
  const ids = placed.filter((id) => !ctx.hidden.has(id)).slice(0, Math.max(0, request.limit));
  const extra = "children" in got ? (got as CompositeResolved) : undefined;
  return result(ids, stateOf(ids, got, extra), {
    total: got.total,
    from: extra?.from,
    children: extra?.children,
  });
}
