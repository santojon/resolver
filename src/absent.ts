// What a request names that nothing defines or holds, told once its conditions are read through
// the definitions.
import { unbuildable } from "./collation";
import type { Condition } from "./condition-types";
import { filterTypes } from "./conditions";
import { expandCondition } from "./definitions";
import { choicesOf, failureOf, keyConditions, readKeyConditions } from "./policies";
import type { SourcePolicy } from "./policy-types";
import type { Request } from "./request-types";
import type { AnyId, Clock, Snapshot } from "./snapshot-types";
import { own } from "./own";
import { holdsBeforeRanking, holdsSortKey, type SortContext, writtenKeys } from "./sorting";
import type {
  CompositeChild,
  CompositeSource,
  FilterSource,
  ProvidedSource,
  Sort,
  Source,
} from "./source-types";

type Reader = (c: Condition | undefined, joined?: boolean) => Condition | undefined;

function readLeaf(source: ProvidedSource<AnyId> | FilterSource, read: Reader): Source<AnyId> {
  const policy = readKeyConditions(source.policy, read);
  if (source.kind === "filter") return { ...source, condition: read(source.condition), policy };
  const conditions = { childFilter: read(source.childFilter), condition: read(source.condition) };
  return { ...source, ...conditions, policy };
}

// The composite is remembered before its children are read, so a source that holds itself reads
// as the same copy.
function readComposite(
  source: CompositeSource<AnyId>,
  read: Reader,
  done: Map<Source<AnyId>, Source<AnyId>>,
  walk: (source: Source<AnyId>) => Source<AnyId>,
): Source<AnyId> {
  const children: CompositeChild<AnyId>[] = [];
  const out: CompositeSource<AnyId> = {
    ...source,
    children,
    childFilter: read(source.childFilter),
    joinedFilter: read(source.joinedFilter, true),
  };
  done.set(source, out);
  for (const child of source.children) children.push({ ...child, source: walk(child.source) });
  return out;
}

type Families = Request<AnyId>["families"];

function readFamilies(families: Families, read: Reader): Families {
  if (!families || typeof families !== "object") return families;
  const out: Record<string, SourcePolicy> = {};
  for (const [name, policy] of Object.entries(families))
    out[name] = readKeyConditions(policy, read) ?? policy;
  return out;
}

// Every condition of the request read through the definitions, the families' included; a source
// seen twice stays one.
export function prepared(
  request: Request<AnyId>,
  origins?: Map<Condition, Condition>,
): Request<AnyId> {
  const definitions = request.definitions ?? {};
  const read: Reader = (c, joined = false) => {
    const out = c && expandCondition(c, definitions, request.clock, joined);
    if (out && origins) origins.set(out, c as Condition);
    return out;
  };
  const done = new Map<Source<AnyId>, Source<AnyId>>();
  const walk = (source: Source<AnyId>): Source<AnyId> => {
    const seen = done.get(source);
    if (seen) return seen;
    if (source.kind === "composite") return readComposite(source, read, done, walk);
    const out = readLeaf(source, read);
    done.set(source, out);
    return out;
  };
  return {
    ...request,
    families: readFamilies(request.families, read),
    source: walk(request.source),
  };
}

type SortCheck = Pick<SortContext<AnyId>, "snapshot" | "orders" | "definitions" | "rankings"> & {
  readonly clock: Clock;
};
type Check = SortCheck & { readonly families: Families };

// A key that only a ranking holds reads the conditions of its preferences.
function absentInRanking(key: string, check: SortCheck, out: string[]): void {
  const ranking = own(check.rankings, key);
  if (!ranking || holdsBeforeRanking(key, check)) return;
  for (const { condition } of ranking.preferred)
    absentConditions(expandCondition(condition, check.definitions ?? {}, check.clock), out);
}

function absentSorts(
  sort: Sort | undefined,
  check: SortCheck,
  out: string[],
  holds = holdsSortKey,
): void {
  for (const key of writtenKeys(sort)) {
    if (holds(key, check)) absentInRanking(key, check, out);
    else out.push(`sort ${key}`);
  }
}

// The name sort is what the manual key alone stands on, so it cannot hold that key itself.
const holdsNameKey: typeof holdsSortKey = (key, check) =>
  key !== "manual" && holdsSortKey(key, check);

function absentConditions(c: Condition | undefined, out: string[], label = "condition"): void {
  for (const type of filterTypes(c)) out.push(`${label} ${type}`);
}

function absentInComposite(
  source: CompositeSource<AnyId>,
  check: Check,
  seen: Set<Source<AnyId>>,
  out: string[],
): void {
  absentConditions(source.childFilter, out);
  absentConditions(source.joinedFilter, out, "joined-result condition");
  for (const child of source.children) {
    scan(child.source, check, seen, out);
    absentSorts(child.sort, check, out);
  }
}

// The conditions of the key dedupe a source's choices hold, its family's or its own.
function absentInDedupe(source: Source<AnyId>, families: Families, out: string[]): void {
  const { dedupe } = choicesOf(source, families);
  for (const c of keyConditions({ dedupe })) absentConditions(c, out);
}

function absentInProvided(source: ProvidedSource<AnyId>, check: Check, out: string[]): void {
  if (!source.items && !failureOf(source.state)) out.push(`source ${source.id}`);
  absentConditions(source.childFilter, out);
  absentConditions(source.condition, out);
  absentInDedupe(source, check.families, out);
}

function absentInFilter(source: FilterSource, check: Check, out: string[]): void {
  absentConditions(source.condition, out);
  absentSorts(source.sort, check, out);
  absentInDedupe(source, check.families, out);
}

function scan(source: Source<AnyId>, check: Check, seen: Set<Source<AnyId>>, out: string[]): void {
  if (seen.has(source)) return;
  seen.add(source);
  if (source.kind === "provided") absentInProvided(source, check, out);
  else if (source.kind === "filter") absentInFilter(source, check, out);
  else absentInComposite(source, check, seen, out);
}

export function absentFrom(request: Request<AnyId>, snapshot: Snapshot<AnyId>): string[] {
  const out: string[] = [];
  const { orders, definitions, families, rankings, clock } = request;
  const check = { snapshot, orders, definitions, families, rankings, clock };
  for (const sort of [request.sort, request.manualBase]) absentSorts(sort, check, out);
  absentSorts(request.nameSort, check, out, holdsNameKey);
  scan(request.source, check, new Set(), out);
  const locale = unbuildable(request.collation);
  if (locale !== undefined) out.push(`collation ${locale}`);
  return [...new Set(out)];
}

/** Every source, filter type and sort key the request names that nothing defines or holds. */
export function absentIn<Id extends number | string = number>(
  request: Request<Id>,
  snapshot: Snapshot<Id>,
): string[] {
  return absentFrom(prepared(request), snapshot);
}
