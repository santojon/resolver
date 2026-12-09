// What filter types and sort keys mean: conditions whose values may come from stored options.
import type { ClockCondition, FieldCondition, FieldOperator } from "./condition-types";
import type { FieldId } from "./snapshot-types";

type Constant = boolean | number | string | readonly string[] | readonly number[];

/** A value read from a stored condition's options. */
export interface OptionValue {
  /** The option's name among the stored condition's options. */
  readonly option: string;
  /** For a missing option, and for a stored value of another kind than it. */
  readonly default?: Constant;
  /** From the option's values, as text, to the field's; a list is read member by member. */
  readonly map?: Readonly<Record<string, Constant>>;
  /** A factor the value is multiplied by, as a number. */
  readonly times?: number;
}

/** A property of the member a group on a stored list is reading. */
export interface MemberValue {
  /** Which property of the member to read. */
  readonly member: string;
}

type Single = Constant | OptionValue | MemberValue;

/** A value in a definition: a constant, an option, a member's property, a list, or seconds ago. */
export type DefinedValue =
  | Single
  | readonly Single[]
  | { readonly secondsAgo: number | OptionValue };

/** A stored condition can name any operator; a definition only one the engine knows. */
export interface DefinedField extends Omit<FieldCondition, "operator" | "value" | "unknownAs"> {
  /** A built-in operator the field's type offers. */
  readonly operator: FieldOperator;
  /** The operand, read from the options where it says so. */
  readonly value?: DefinedValue;
  /** A stand-in tested in place of a value that is not known. */
  readonly unknownAs?: Constant;
}

/** A clock condition whose value may come from the options. */
export interface DefinedClock extends Omit<ClockCondition, "value"> {
  /** The range or the list, read from the options where it says so. */
  readonly value?: DefinedValue;
}

/**
 * A group whose members are definitions, the conditions stored under an option, or one template
 * applied to each member of a stored list.
 */
export interface DefinedGroup {
  /** How the answers of the members join. */
  readonly match: "all" | "any" | "weighted" | "count";
  /** Definitions, the option that stores conditions, or the option of a list with a template. */
  readonly conditions:
    | readonly Definition[]
    | { readonly option: string }
    | { readonly option: string; readonly each: DefinedField | DefinedClock };
  /** Each member's weight, by position, written or stored under an option. */
  readonly weights?: readonly number[] | { readonly option: string };
  /** The total weight that passes a weighted group. */
  readonly threshold?: DefinedValue;
  /** The fewest members that may pass. */
  readonly atLeast?: DefinedValue;
  /** The most members that may pass. */
  readonly atMost?: DefinedValue;
  /** Swaps true and false after the join. */
  readonly negate?: boolean;
}

/** The definition for the option's value as text, else for a missing or an empty option, else
 *  for any other value; with none that applies, it passes. */
export interface DefinedChoice {
  /** The option whose value decides. */
  readonly option: string;
  /** A definition for each value, by its text. */
  readonly cases?: Readonly<Record<string, Definition>>;
  /** For an option that is absent or null. */
  readonly ifMissing?: Definition;
  /** For an empty text or list. */
  readonly ifEmpty?: Definition;
  /** For a value no case names. */
  readonly otherwise?: Definition;
}

/** A condition over fields and the clock whose values may come from a stored condition's
 *  options. */
export type Definition = DefinedField | DefinedClock | DefinedGroup | DefinedChoice;

/** What a filter type means. */
export interface FilterDefinition {
  /** Read with the options of each condition of the type. */
  readonly condition: Definition;
  /** Whether a composite's condition on its joined result may hold the type. */
  readonly joined?: boolean;
}

/**
 * One part of a defined key: a field, with a stand-in for a value that is not known, or a condition
 * whose passing items come after the others.
 */
export type SortPart =
  | { readonly field: FieldId; readonly descending?: boolean; readonly unknownAs?: Constant }
  | { readonly condition: Definition; readonly descending?: boolean };

/** Orders by its parts in turn; reversed alone, the whole order reverses. */
export interface SortDefinition {
  /** Each breaks the ties of the one before. */
  readonly parts: readonly SortPart[];
}

/** What filter types and sort keys mean, by id. */
export interface Definitions {
  /** What each filter type means, by its id. */
  readonly filters?: Readonly<Record<string, FilterDefinition>>;
  /** What each sort key means, by its id. */
  readonly sorts?: Readonly<Record<string, SortDefinition>>;
}
