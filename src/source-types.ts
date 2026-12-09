// Sorts and the three kinds of source.
import type { Condition } from "./condition-types";
import type { SourcePolicy } from "./policy-types";

/** One sort key or a chain, each key with its reverse flag. */
export interface Sort {
  /** A sort definition, a field, a provider order, or `manual`, `random` or `source_order`. */
  readonly keys: string | readonly string[];
  /** One flag for every key, or one for each key by position. */
  readonly reverse?: boolean | readonly boolean[];
}

/**
 * A source a provider answered before the evaluation: its items in its own order, or none when no
 * provider holds it.
 */
export interface ProvidedSource<Id extends number | string = number> {
  /** Marks a provider's answer. */
  readonly kind: "provided";
  /** The source's id, as the absent list names it. */
  readonly id: string;
  /** The family, among the request's, whose policy its own starts from. */
  readonly family?: string;
  /** Choices that replace the family's, one by one. */
  readonly policy?: SourcePolicy;
  /** The provider's answer, in its order; left out when no provider holds the source. */
  readonly items?: readonly Id[];
  /** Why the provider could not answer. */
  readonly state?: "error" | "offline";
  /** How many items the provider says it holds, which a `total` of `given` reports. */
  readonly total?: number;
  /** Keeps only the items that pass it. */
  readonly childFilter?: Condition;
  /** The view's own condition, unless the policy skips it. */
  readonly condition?: Condition;
  /** Asks for hidden items, under a `hidden` choice of `leaveOutUnlessAsked`. */
  readonly keepsHidden?: boolean;
}

/** The library's items that pass a condition. */
export interface FilterSource {
  /** Marks the library filtered by a condition. */
  readonly kind: "filter";
  /** Every item passes without one. */
  readonly condition?: Condition;
  /** Its own order, ahead of the sort it is given. */
  readonly sort?: Sort;
  /** Its `hidden`, `dedupe` and `total` choices. */
  readonly policy?: SourcePolicy;
}

/** A child's own pick inside a composite. */
export interface CompositeChild<Id extends number | string = number> {
  /** What the child reads. */
  readonly source: Source<Id>;
  /** Picks the child's items under any sort of the composite. */
  readonly sort?: Sort;
  /** Keeps the child's first items. */
  readonly limit?: number;
  /** Under its own `manual` sort, the items that come first, in this order. */
  readonly placed?: readonly Id[];
}

/** Joins the items of its children, each with its own pick. */
export interface CompositeSource<Id extends number | string = number> {
  /** Marks a join of sources. */
  readonly kind: "composite";
  /** One new item from each child in turn, or the first child's items every other one gave. */
  readonly combine: "union" | "intersection";
  /** The sources it joins; with none it gives no item. */
  readonly children: readonly CompositeChild<Id>[];
  /** Holds on every child, after its order and before its own limit. */
  readonly childFilter?: Condition;
  /** Holds on the joined items, where a value that is not known stays unknown. */
  readonly joinedFilter?: Condition;
}

/** Where a request's items come from. */
export type Source<Id extends number | string = number> =
  | ProvidedSource<Id>
  | FilterSource
  | CompositeSource<Id>;
