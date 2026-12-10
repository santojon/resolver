// A request over a snapshot, and the result it gets.
import type { Collation } from "./collation";
import type { Definitions } from "./definition-types";
import type { SourcePolicy } from "./policy-types";
import type { Ranking } from "./ranking-types";
import type { Clock } from "./snapshot-types";
import type { Sort, Source } from "./source-types";

/** What one resolution takes: a source and how to pick and order its items for one view. */
export interface Request<Id extends number | string = number> {
  /** Where the items come from. */
  readonly source: Source<Id>;
  /** The most ids the result holds. */
  readonly limit: number;
  /** The view's order; a view whose sort starts with `manual` is sorted by hand. */
  readonly sort?: Sort;
  /** Under a manual view, the items in the order the user put them. */
  readonly manualOrder?: readonly Id[];
  /** Under a manual view, the order the source is resolved by, under the manual order. */
  readonly manualBase?: Sort;
  /**
   * Under a manual view, the items that come after every item the source gave when the source did
   * not give them, once the library holds them; the manual order when left out.
   */
  readonly pinned?: readonly Id[];
  /** The items the user removed from this view. */
  readonly hidden?: readonly Id[];
  /** Keeps the first item of each name, except that one not added by hand wins over an added one. */
  readonly dedupeByName?: boolean;
  /** What `dedupeByName` compares an item with no known name as: this text and its id, the id
   *  alone without it. */
  readonly unnamedPrefix?: string;
  /** The view this request fills, such as a row or a page; with `seed` it sets the random order. */
  readonly viewId: string;
  /** Seeds the random order; the caller keeps it for as long as the order should hold. */
  readonly seed: number;
  /** The time conditions and seeded orders read. */
  readonly clock: Clock;
  /** The order each order provider gave for the items to sort, by sort key. */
  readonly orders?: Readonly<Record<string, readonly Id[]>>;
  /** What the filter types and sort keys the request names mean. */
  readonly definitions?: Definitions;
  /** The policy each family a provided source names starts from. */
  readonly families?: Readonly<Record<string, SourcePolicy>>;
  /** The order by name, where a source or the manual sort asks for one; incoming order without. */
  readonly nameSort?: Sort;
  /** How text orders in every sort of the request; the runtime's default without it. */
  readonly collation?: Collation;
  /**
   * Preferences by id: a sort key that nothing else holds orders by the ranking of that id, the
   * best score first.
   *
   * @since 0.2.0
   */
  readonly rankings?: Readonly<Record<string, Ranking>>;
  /**
   * Reads each source only so far past the limit, and each composite child up to a cap; without
   * it every source is read whole and the limit is the only cut.
   */
  readonly bounded?: boolean;
}

/**
 * How a result came out: with items, without any, or why it has none (a source nothing holds, a
 * failure, data still loading or a provider offline).
 */
export type ResultState = "ready" | "empty" | "absent" | "error" | "loading" | "offline";

/**
 * Where a bounded resolution left items out: past a source's read size under the manual order, past
 * a composite child's read, or past an own limit above 100.
 */
export type CutStage = "manualOrder" | "children" | "ownLimit";

/** What one top-level child of a composite gave. */
export interface ChildProvenance {
  /** How the child's own result came out. */
  readonly state: ResultState;
  /** How many items the child gave to the join. */
  readonly count: number;
}

/** What a resolution gives: the ids of one view, and what a caller needs to show them. */
export interface Result<Id extends number | string = number> {
  /** At most the limit, in the view's order. */
  readonly ids: readonly Id[];
  /** The items matched before the limit, past the hidden list and the name dedupe, when the
   *  source can tell. */
  readonly total?: number;
  /** Whether the total was counted or is a provider's estimate; none without a total. */
  readonly totalKind?: "exact" | "estimated";
  /** How it came out. */
  readonly state: ResultState;
  /** Every source, filter type or sort key the request named that nothing defines or holds. */
  readonly absent: readonly string[];
  /** Moves whenever the ids, the total or the state change. */
  readonly revision: string;
  /** For each item, the top-level composite child that gave it, and each child's state and count. */
  readonly from: ReadonlyMap<Id, number>;
  /** Each top-level child of a composite, by position; none for another source. */
  readonly children: readonly ChildProvenance[];
  /** False when a bounded resolution may have left out items an exact one gives. */
  readonly complete: boolean;
  /** The stages that left items out, in a bounded resolution. */
  readonly cut: readonly CutStage[];
}
