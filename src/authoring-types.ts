// What the authoring functions accept, read from a schema the compiler knows: a field it declares,
// an operator that field's type offers, and an operand of the shape the operator's descriptor
// states. A schema typed loosely accepts any field, built-in operator and operand.
import type {
  ClockCondition,
  Condition,
  ConditionGroup,
  RequirementsCondition,
  FieldCondition,
  FieldOperator,
  FilterCondition,
} from "./condition-types";
import type { BuiltIn, BUILT_INS } from "./descriptors";
import type { Operators } from "./fields";
import type { Preference, Ranking } from "./ranking-types";
import type { Request } from "./request-types";
import type { FieldType, Schema } from "./snapshot-types";
import type {
  CompositeChild,
  CompositeSource,
  FilterSource,
  ProvidedSource,
  Sort,
  Source,
} from "./source-types";

type Kind = FieldType["kind"];
type Fields<S extends Schema> = S["fields"];
type Loose<S extends Schema> = string extends keyof Fields<S> ? true : false;
type Named<S extends Schema> = Extract<keyof Fields<S>, string>;
type TypeOf<S extends Schema, F extends Named<S>> = Fields<S>[F];
type StateOperator = "isKnown" | "isUnknown";

/** The operators a field of this type offers. */
type OfferedBy<T> = T extends { readonly kind: infer K extends Kind }
  ? Operators[K][number] | StateOperator
  : never;

type ShapeOf<T, O> = O extends StateOperator
  ? "none"
  : T extends { readonly kind: infer K }
    ? (typeof BUILT_INS)[number] extends infer D
      ? D extends BuiltIn<infer N, infer Ts, infer Sh>
        ? O extends N
          ? K extends Ts
            ? Sh
            : never
          : never
        : never
      : never
    : never;

// An `enum`, and a `set` that states its values, take those values as members.
type Declared<T> = T extends { readonly values: readonly (infer V)[] } ? V : never;
type Texts<T> = [Declared<T>] extends [never] ? string : Declared<T>;
type Members<T> = [Declared<T>] extends [never] ? string | number : Declared<T>;

interface OperandOf<T> {
  none: never;
  flag: boolean;
  number: number;
  numberPair: readonly [number, number];
  numberList: readonly number[];
  text: string;
  textList: readonly Texts<T>[];
  pattern: string;
  day: string;
  dayPair: readonly [string, string];
  dayCount: number;
  member: Members<T>;
  memberList: readonly Members<T>[];
}

/** The type of a field's known value, which a stand-in takes. */
type KnownOf<T> = T extends { readonly kind: "boolean" }
  ? boolean
  : T extends { readonly kind: "number" | "percentage" | "duration" }
    ? number
    : T extends { readonly kind: "string" | "enum" }
      ? Texts<T>
      : T extends { readonly kind: "set" }
        ? readonly string[]
        : number | string;

/** The flags a field condition may carry. */
interface FieldFlags<Known = unknown> {
  readonly negate?: boolean;
  readonly matchCase?: boolean;
  readonly matchMarks?: boolean;
  readonly unknownAs?: Known;
  readonly ifUnknown?: boolean;
}

type NoOperand = StateOperator | "isEmpty";

type FieldRest<S extends Schema, F extends Named<S>, O> =
  Loose<S> extends true
    ? O extends NoOperand
      ? [flags?: FieldFlags]
      : [value?: unknown, flags?: FieldFlags]
    : ShapeOf<TypeOf<S, F>, O> extends "none"
      ? [flags?: FieldFlags<KnownOf<TypeOf<S, F>>>]
      : [
          value: OperandOf<TypeOf<S, F>>[ShapeOf<TypeOf<S, F>, O>],
          flags?: FieldFlags<KnownOf<TypeOf<S, F>>>,
        ];

type OperatorFor<S extends Schema, F extends Named<S>> =
  Loose<S> extends true ? FieldOperator : OfferedBy<TypeOf<S, F>>;

type ClockPart = ClockCondition["clock"];
type PartValue<P extends ClockPart> = P extends "day" ? string : number;
type ClockValue<P extends ClockPart, O> = O extends "isAnyOf"
  ? readonly PartValue<P>[]
  : readonly [PartValue<P>, PartValue<P>];

/** A key `sort` orders by in reverse. */
export interface ReversedKey {
  readonly reversed: string;
}

/** A member of a weighted group: a condition, or a condition and its weight. */
export type WeightedMember = Condition | readonly [Condition, number];

type ProvidedOptions<Id extends number | string> = Omit<
  ProvidedSource<Id>,
  "kind" | "id" | "items"
>;
type Child<Id extends number | string> = Source<Id> | CompositeChild<Id>;
type JoinOptions = Pick<CompositeSource, "childFilter" | "joinedFilter">;

type Needed = "source" | "limit" | "seed" | "clock";
type Settable<Id extends number | string> = Omit<Request<Id>, "viewId">;

/**
 * A request in the making: one setter for each member but the view's id, each giving a new
 * builder, and `request` once the source, the limit, the seed and the clock are set.
 */
export type ViewBuilder<Id extends number | string = number, Missing extends Needed = Needed> = {
  readonly [K in keyof Settable<Id>]-?: (
    value: Settable<Id>[K],
  ) => ViewBuilder<Id, Exclude<Missing, K>>;
} & {
  readonly request: [Missing] extends [never] ? () => Request<Id> : never;
};

/** Functions that build the engine's own data, typed by a schema. */
export interface Authoring<S extends Schema = Schema> {
  /**
   * A field condition: a field, an operator its type offers, the operand that operator takes, and
   * flags.
   */
  field<F extends Named<S>, O extends OperatorFor<S, F>>(
    name: F,
    operator: O,
    ...rest: FieldRest<S, F, O>
  ): FieldCondition;
  /** A condition on a part of the local time, over a range or a list. */
  clock<P extends ClockPart, O extends ClockCondition["operator"]>(
    part: P,
    operator: O,
    value: ClockValue<P, O>,
  ): ClockCondition;
  /** A condition of a filter type, with the options stored with it. */
  filter(type: string, options?: FilterCondition["options"]): FilterCondition;
  /** A group that passes when every condition passes. */
  all(...conditions: Condition[]): ConditionGroup;
  /** A group that passes when some condition passes. */
  any(...conditions: Condition[]): ConditionGroup;
  /**
   * A group that passes when the weights of the conditions that pass reach the threshold; a bare
   * condition weighs 1.
   */
  weighted(threshold: number, ...members: WeightedMember[]): ConditionGroup;
  /** A group that passes when the number of conditions that pass lies within the bounds. */
  count(
    bounds: Pick<ConditionGroup, "atLeast" | "atMost">,
    ...conditions: Condition[]
  ): ConditionGroup;
  /** A group that passes when no condition passes. */
  none(...conditions: Condition[]): ConditionGroup;
  /** A group that passes when some condition fails. */
  notAll(...conditions: Condition[]): ConditionGroup;
  /** A group that passes when `k` of the conditions pass, no more and no fewer. */
  exactly(k: number, ...conditions: Condition[]): ConditionGroup;
  /** A group that passes when `k` or more of the conditions pass. */
  atLeast(k: number, ...conditions: Condition[]): ConditionGroup;
  /** A group that passes when `k` or fewer of the conditions pass. */
  atMost(k: number, ...conditions: Condition[]): ConditionGroup;
  /** A group that passes when more than half of the conditions pass. */
  majority(...conditions: Condition[]): ConditionGroup;
  /** The condition with its negation flipped. */
  not<C extends Condition>(condition: C): C;
  /**
   * The roles that decide whether an item passes: what it needs, and what takes it out.
   *
   * @since 0.2.0
   */
  requirements(roles: Omit<RequirementsCondition, "negate">): RequirementsCondition;
  /**
   * A preference of a ranking: a condition and its weight, 1 when left out.
   *
   * @since 0.2.0
   */
  prefer(condition: Condition, weight?: number): Preference;
  /**
   * A ranking: its preferences in the order their weights are summed.
   *
   * @since 0.2.0
   */
  ranking(...preferred: Preference[]): Ranking;
  /**
   * Orders by each key in turn; a key wrapped by {@link Authoring.reversed} orders the other way.
   */
  sort(...keys: (string | ReversedKey)[]): Sort;
  /** A key that orders the other way. */
  reversed(key: string): ReversedKey;
  /** The library's items that pass the condition, every item without one. */
  library(condition?: Condition, options?: Pick<FilterSource, "sort" | "policy">): FilterSource;
  /** A provider's answer: its items in its order, or none when no provider holds the source. */
  provided<Id extends number | string = number>(
    id: string,
    items?: readonly Id[],
    options?: ProvidedOptions<Id>,
  ): ProvidedSource<Id>;
  /** Takes one new item from each child in turn. */
  union<Id extends number | string = number>(
    children: readonly Child<Id>[],
    options?: JoinOptions,
  ): CompositeSource<Id>;
  /** Keeps the first child's items that every other child gave. */
  intersection<Id extends number | string = number>(
    children: readonly Child<Id>[],
    options?: JoinOptions,
  ): CompositeSource<Id>;
  /** A child of a composite with its own sort, limit or placed items. */
  pick<Id extends number | string = number>(
    source: Source<Id>,
    options: Omit<CompositeChild<Id>, "source">,
  ): CompositeChild<Id>;
  /** A request with the members given. */
  request<Id extends number | string = number>(members: Request<Id>): Request<Id>;
  /** A builder of the request for the view with this id, with no member set. */
  view<Id extends number | string = number>(id: string): ViewBuilder<Id>;
}
