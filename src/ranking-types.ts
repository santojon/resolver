// Preferences: conditions that only count for the order, and the score they give an item.
import type { Condition } from "./condition-types";
import type { TruthText } from "./explain-types";

/**
 * A condition that counts for the order, with its weight.
 *
 * @since 0.2.0
 */
export interface Preference {
  /** What the item is preferred for. */
  readonly condition: Condition;
  /** How much it counts; 1 when left out or no finite number. A negative weight counts against. */
  readonly weight?: number;
}

/**
 * Preferences that score an item. A sort key with the ranking's id orders by the score, the best
 * first; a ranking changes no result's items.
 *
 * @since 0.2.0
 */
export interface Ranking {
  /** The preferences, in order. */
  readonly preferred: readonly Preference[];
}

/**
 * An item's score in one ranking, in points from -1000 to 1000: the least and the most it can
 * reach once what is unknown turns out. It orders the items of that ranking and measures nothing
 * else.
 *
 * @since 0.2.0
 */
export interface Score {
  /** The points of the preferences that pass, with the negative weights of the unknown ones. */
  readonly floor: number;
  /** The points of the preferences that pass, with the positive weights of the unknown ones. */
  readonly ceiling: number;
  /** Each preference's answer for the item and its weight as read, in order. */
  readonly preferences: readonly { readonly truth: TruthText; readonly weight: number }[];
}
