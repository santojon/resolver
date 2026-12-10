// The five kinds of condition, and the answer one gives.
import type { Operators } from "./fields";
import type { FieldId } from "./snapshot-types";

/** A condition's answer for an item: true, false, or undefined when it is unknown. */
export type Truth = boolean | undefined;

/** Passes the items the definition of its type passes with these options, or the others when
 *  negated. Without a definition, the request it is in is absent. */
export interface FilterCondition {
  /** The filter type, as the definitions name it. */
  readonly filter: string;
  /** The values stored with the condition, which its definition may read. */
  readonly options?: Readonly<Record<string, unknown>>;
  /** Swaps true and false; unknown stays unknown. */
  readonly negate?: boolean;
}

/** Any operator of any field type, with `isKnown` and `isUnknown`, which every type offers. */
export type FieldOperator = Operators[keyof Operators][number] | "isKnown" | "isUnknown";

/** Tests one field. A value that is not known makes it unknown, negated or not, unless the
 *  condition tests `unknownAs` in its place or answers `ifUnknown`. */
export interface FieldCondition {
  /** The field it tests. */
  readonly field: FieldId;
  /** One the field's type offers; any other leaves the condition unknown. */
  readonly operator: string;
  /** The operand, of the shape the operator takes. */
  readonly value?: unknown;
  /** Swaps true and false, after `ifUnknown` and `unknownAs`; unknown stays unknown. */
  readonly negate?: boolean;
  /** True compares text with its case. */
  readonly matchCase?: boolean;
  /** False compares text without case, marks or punctuation. */
  readonly matchMarks?: boolean;
  /** A stand-in tested in place of a value that is not known. */
  readonly unknownAs?: unknown;
  /** The answer, before `negate`, for a value that is not known. */
  readonly ifUnknown?: boolean;
}

/**
 * Passes an item when all of its conditions pass it, or any one; weighted, when the weights of
 * those that pass reach the threshold (1 unset; each weight 1 unset); by count, when those that
 * pass number from `atLeast` to `atMost` (an unset one is no bound).
 */
export interface ConditionGroup {
  /** How the answers of the conditions join. */
  readonly match: "all" | "any" | "weighted" | "count";
  /** The members; with none, `all` passes and `any` fails. */
  readonly conditions: readonly Condition[];
  /** Each condition's weight, by position. */
  readonly weights?: readonly number[];
  /** The total weight that passes a weighted group. */
  readonly threshold?: number;
  /** The fewest conditions that may pass, a whole number. */
  readonly atLeast?: number;
  /** The most conditions that may pass, a whole number. */
  readonly atMost?: number;
  /** Swaps true and false after the join; unknown stays unknown. */
  readonly negate?: boolean;
}

/** Tests the request's clock in local time: the hour (0 to 23), the weekday (0 for Sunday), the
 *  month (1 to 12) or the day as `MM-DD`. `within` takes a first and a last value. */
export interface ClockCondition {
  /** The part of the local time it tests. */
  readonly clock: "hour" | "weekday" | "month" | "day";
  /** A range that may wrap past the end, or a list. */
  readonly operator: "within" | "isAnyOf";
  /** The first and the last value, or the list. */
  readonly value?: unknown;
  /** Swaps true and false. */
  readonly negate?: boolean;
}

/**
 * The roles that decide whether an item passes: every required condition must pass it and no
 * excluded one may. Either side unknown leaves it unknown, unless the other side fails it.
 *
 * @since 0.2.0
 */
export interface RequirementsCondition {
  /** What an item needs to pass, joined as `all`. */
  readonly required?: readonly Condition[];
  /** What takes an item out, joined as `any`. */
  readonly excluded?: readonly Condition[];
  /** Swaps true and false after the join; unknown stays unknown. */
  readonly negate?: boolean;
}

/** Any of the five kinds of condition, which groups nest. */
export type Condition =
  | FilterCondition
  | FieldCondition
  | ClockCondition
  | ConditionGroup
  | RequirementsCondition;
