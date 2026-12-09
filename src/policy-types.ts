// The choices a source states about how its items are read, and the key dedupe one of them names.
import type { Condition } from "./condition-types";
import type { FieldId } from "./snapshot-types";

/**
 * Keeps one item for each value of the `by` fields. Texts compare lowercase unless `matchCase`,
 * and without marks or punctuation when `matchMarks` is false. Of the items that share a key, the
 * one `keep` names stays at its own place: the first, the last, or the first a condition is true
 * for. An item with no key stays unless `unkeyed` leaves it out, and with `among` only the items
 * the condition is true for take part.
 */
export interface KeyDedupe {
  /** The fields whose values make the key. */
  readonly by: FieldId | readonly FieldId[];
  /** True compares texts with their case. */
  readonly matchCase?: boolean;
  /** False compares texts without marks or punctuation. */
  readonly matchMarks?: boolean;
  /** Which of the items that share a key stays. */
  readonly keep?: "first" | "last" | { readonly prefer: Condition };
  /** Whether an item with no key stays. */
  readonly unkeyed?: "keep" | "leaveOut";
  /** The items that take part; the others always stay. */
  readonly among?: Condition;
}

/** A slack that grows with the limit: this share of it, rounded up, and at least `atLeast`. */
export interface SlackShare {
  /** The share of the limit, a number of zero or more. */
  readonly ofLimit: number;
  /** The fewest items it reads past the limit; none unless stated. */
  readonly atLeast?: number;
}

/**
 * How a source's items are read, one choice at a time; a choice left out is its family's, else the
 * plain one. A filter source reads only `hidden`, `dedupe` and `total`.
 */
export interface SourcePolicy {
  /**
   * Keep only the library's items, every item the provider gave, or the library's only when the
   * source carries a child filter.
   */
  readonly membership?: "library" | "given" | "libraryIfFiltered";
  /**
   * Drop the items whose `hidden` role is true, keep them, or drop them unless the source asks for
   * them with `keepsHidden` or with a child filter that passes a hidden item.
   */
  readonly hidden?: "leaveOut" | "keep" | "leaveOutUnlessAsked";
  /**
   * Order the items by the sort the source is given, keep the provider's order, or keep it only
   * when that sort starts with `manual`.
   */
  readonly order?: "sorted" | "given" | "givenIfManual";
  /** Read the source's own condition, or skip it. */
  readonly condition?: "read" | "skip";
  /** Keep every item, the first added item of each name and group, or one item per key. */
  readonly dedupe?: "none" | "added" | KeyDedupe;
  /** Count the items left, report the source's own `total`, or report none. */
  readonly total?: "counted" | "given" | "none";
  /** How many more items a bounded resolution reads past the limit, within three times it. */
  readonly slack?: number | SlackShare;
  /** Whether a source that failed gives no item, or goes on with the items it carries. */
  readonly failure?: "noItems" | "items";
}
