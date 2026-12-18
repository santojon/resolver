// What a source is resolved with, and how every source ends: the request's hidden items leave,
// each name stays once when the request asks, and a bounded resolution cuts the list to its read
// size.
import { dedupeByTitle } from "./dedupe";
import type { Notes } from "./explain-types";
import { noteDedupe, noteStep } from "./notes";
import type { Room } from "./parts";
import type { CutStage, Request, ResultState } from "./request-types";
import type { AnyId, Snapshot } from "./snapshot-types";
import type { SortContext } from "./sorting";
import type { Source } from "./source-types";

export interface Resolved {
  ids: AnyId[];
  /** The items a bounded read size left out, in order. */
  past?: AnyId[];
  total?: number;
  totalKind?: "exact" | "estimated";
  state?: ResultState;
}

export interface Context {
  readonly request: Request<AnyId>;
  readonly snapshot: Snapshot<AnyId>;
  readonly sorting: SortContext<AnyId>;
  readonly hidden: ReadonlySet<AnyId>;
  /** The composites being resolved, down to this source. */
  readonly path: Set<Source<AnyId>>;
  readonly bounded: boolean;
  /** The stages that left items out so far. */
  readonly cut: Set<CutStage>;
  /** Present when one item is explained. */
  readonly notes?: Notes;
  /** Present when the resolution is read a part at a time. */
  readonly room?: Room;
}

/** How many items a bounded source reads for a limit: the limit, twice the hidden items and the
 *  source's slack, within three times the limit. */
export function readSize(limit: number, hidden: number, slack = 0): number {
  return Math.min(limit + hidden * 2 + slack, limit * 3);
}

/** The read size of a source in this resolution: none when it is exact. */
export function sizeIn(ctx: Context, limit: number, slack = 0): number {
  return ctx.bounded ? readSize(limit, ctx.hidden.size, slack) : Number.POSITIVE_INFINITY;
}

/** The items a source kept once the hidden items and the name dedupe left, before its read size
 *  cut them. */
export const keptCount = (done: Resolved): number => done.ids.length + (done.past?.length ?? 0);

function shownOf(ids: readonly AnyId[], ctx: Context): AnyId[] {
  if (ctx.hidden.size === 0) return [...ids];
  const out = ids.filter((id) => !ctx.hidden.has(id));
  noteStep(ctx.notes, "hiddenList", ids, out);
  return out;
}

function namedOnce(ids: AnyId[], ctx: Context): AnyId[] {
  const { request, snapshot } = ctx;
  if (!request.dedupeByName) return ids;
  const once = (list: AnyId[]) => dedupeByTitle(list, snapshot, request.unnamedPrefix);
  const out = ids.length > 1 ? once(ids) : ids;
  noteDedupe(ctx.notes, "nameDedupe", ids, out, once);
  return out;
}

export function finish(ids: readonly AnyId[], size: number, ctx: Context): Resolved {
  const out = namedOnce(shownOf(ids, ctx), ctx);
  return out.length > size ? { ids: out.slice(0, size), past: out.slice(size) } : { ids: out };
}
