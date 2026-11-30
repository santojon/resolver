// What the Engine takes and gives: ids, conditions, sorts, a request over a snapshot, and a result
// with its state. Plain data only, so any caller can build them.

export type AppId = number;
export type FieldId = string;

export type CellState = "known" | "stale" | "unknown" | "loading" | "error" | "offline" | "absent";
export type FieldValue = boolean | number | string | readonly string[];

/** One field of one app. Only a known or stale cell carries a value. */
export interface Cell {
  readonly state: CellState;
  readonly value?: FieldValue;
}

export type FieldType =
  | { readonly kind: "boolean" | "number" | "percentage" | "duration" | "string" }
  | { readonly kind: "date" | "datetime" }
  | { readonly kind: "enum"; readonly values: readonly string[] }
  | { readonly kind: "set"; readonly values?: readonly string[] };

/** The data one evaluation reads, gathered before it starts. */
export interface Snapshot {
  /** Every library app, in library order. */
  readonly apps: readonly AppId[];
  readonly fields: Readonly<Record<FieldId, FieldType>>;
  readonly cells: ReadonlyMap<FieldId, ReadonlyMap<AppId, Cell>>;
  /** True while some cell the request reads has not arrived. */
  readonly loading?: boolean;
}

/** The time conditions and seeded orders read; days are local at this offset from UTC. */
export interface Clock {
  readonly now: number;
  readonly offsetMinutes: number;
}

/** Passes the apps the definition of its type passes with these options, or the others when
 *  negated. Without a definition, the request it is in is absent. */
export interface FilterCondition {
  readonly filter: string;
  readonly options?: Readonly<Record<string, unknown>>;
  readonly negate?: boolean;
}

/** Tests one field. A value that is not known makes it unknown, negated or not, unless the
 *  condition tests `unknownAs` in its place or answers `ifUnknown`. */
export interface FieldCondition {
  readonly field: FieldId;
  readonly operator: string;
  readonly value?: unknown;
  readonly negate?: boolean;
  readonly matchCase?: boolean;
  /** False compares text without case, marks or punctuation. */
  readonly matchMarks?: boolean;
  readonly unknownAs?: unknown;
  /** The answer, before `negate`, for a value that is not known. */
  readonly ifUnknown?: boolean;
}

/**
 * Passes an app when all of its conditions pass it, or any one, or, weighted, when the weights of
 * those that pass reach the threshold (1 unset; each weight 1 unset). A stored group without
 * conditions passes every app.
 */
export interface ConditionGroup {
  readonly match: "all" | "any" | "weighted";
  readonly conditions: readonly Condition[];
  readonly weights?: readonly number[];
  readonly threshold?: number;
  readonly negate?: boolean;
}

/** Tests the request's clock in local time: the hour (0 to 23), the weekday (0 for Sunday), the
 *  month (1 to 12) or the day as `MM-DD`. `within` takes a first and a last value. */
export interface ClockCondition {
  readonly clock: "hour" | "weekday" | "month" | "day";
  readonly operator: "within" | "isAnyOf";
  readonly value?: unknown;
  readonly negate?: boolean;
}

export type Condition = FilterCondition | FieldCondition | ClockCondition | ConditionGroup;

/** One sort key or a chain, each key with its reverse flag. */
export interface Sort {
  readonly keys: string | readonly string[];
  readonly reverse?: boolean | readonly boolean[];
}

type Constant = boolean | number | string | readonly string[] | readonly number[];

/** A value read from a stored condition's options. */
export interface OptionValue {
  readonly option: string;
  /** For a missing option, and for a stored value of another kind than it. */
  readonly default?: Constant;
  /** From the option's values, as text, to the field's; a list is read member by member. */
  readonly map?: Readonly<Record<string, Constant>>;
  readonly times?: number;
}

/** A property of the member a group on a stored list is reading. */
export interface MemberValue {
  readonly member: string;
}

type Single = Constant | OptionValue | MemberValue;

export type DefinedValue =
  | Single
  | readonly Single[]
  | { readonly secondsAgo: number | OptionValue };

export interface DefinedField extends Omit<FieldCondition, "value" | "unknownAs"> {
  readonly value?: DefinedValue;
  readonly unknownAs?: Constant;
}

export interface DefinedClock extends Omit<ClockCondition, "value"> {
  readonly value?: DefinedValue;
}

export interface DefinedGroup {
  readonly match: "all" | "any" | "weighted";
  readonly conditions:
    | readonly Definition[]
    | { readonly option: string }
    | { readonly option: string; readonly each: DefinedField | DefinedClock };
  readonly weights?: readonly number[] | { readonly option: string };
  readonly threshold?: DefinedValue;
  readonly negate?: boolean;
}

/** The definition for the option's value as text, else for a missing or an empty option, else
 *  for any other value; with none that applies, it passes. */
export interface DefinedChoice {
  readonly option: string;
  readonly cases?: Readonly<Record<string, Definition>>;
  readonly ifMissing?: Definition;
  readonly ifEmpty?: Definition;
  readonly otherwise?: Definition;
}

/** A condition over fields and the clock whose values may come from a stored condition's
 *  options. */
export type Definition = DefinedField | DefinedClock | DefinedGroup | DefinedChoice;

export interface FilterDefinition {
  readonly condition: Definition;
  /** Whether a composite's condition on its joined result may hold the type. */
  readonly joined?: boolean;
}

export type SortPart =
  | { readonly field: FieldId; readonly descending?: boolean; readonly unknownAs?: Constant }
  | { readonly condition: Definition; readonly descending?: boolean };

/** Orders by its parts in turn; reversed alone, the whole order reverses. */
export interface SortDefinition {
  readonly parts: readonly SortPart[];
}

/** What filter types and sort keys mean, by id. */
export interface Definitions {
  readonly filters?: Readonly<Record<string, FilterDefinition>>;
  readonly sorts?: Readonly<Record<string, SortDefinition>>;
}

export type SourceFamily = "collection" | "tab" | "list" | "external" | "smart" | "online";

/**
 * A source a provider answered before the evaluation: its apps in its own order, or none when no
 * provider holds it.
 */
export interface ProvidedSource {
  readonly kind: "provided";
  readonly id: string;
  readonly family: SourceFamily;
  readonly apps?: readonly AppId[];
  readonly state?: "error" | "offline";
  readonly childFilter?: Condition;
  /** For a smart source: the shelf's own condition. */
  readonly condition?: Condition;
  /** The hidden tab, which lists Steam-hidden apps. */
  readonly keepsSteamHidden?: boolean;
}

/** The library's apps that pass a condition. */
export interface FilterSource {
  readonly kind: "filter";
  readonly condition?: Condition;
  readonly sort?: Sort;
}

/** A child's own pick inside a composite. */
export interface CompositeChild {
  readonly source: Source;
  readonly sort?: Sort;
  readonly limit?: number;
  readonly placed?: readonly AppId[];
}

export interface CompositeSource {
  readonly kind: "composite";
  readonly combine: "union" | "intersection";
  readonly children: readonly CompositeChild[];
  readonly childFilter?: Condition;
  readonly joinedFilter?: Condition;
}

export type Source = ProvidedSource | FilterSource | CompositeSource;

export interface Request {
  readonly source: Source;
  readonly limit: number;
  readonly sort?: Sort;
  readonly manualOrder?: readonly AppId[];
  readonly manualBase?: Sort;
  /** The apps the user removed from this shelf. */
  readonly hidden?: readonly AppId[];
  readonly dedupeByName?: boolean;
  readonly shelfId: string;
  /** Seeds the random order; the caller keeps it for as long as the order should hold. */
  readonly seed: number;
  readonly clock: Clock;
  /** The order each order provider gave for the apps to sort, by sort key. */
  readonly orders?: Readonly<Record<string, readonly AppId[]>>;
  readonly definitions?: Definitions;
  /** The order by name, where a source or the manual sort asks for one; incoming order without. */
  readonly nameSort?: Sort;
}

export type ResultState = "ready" | "empty" | "absent" | "error" | "loading" | "offline";

export interface ChildProvenance {
  readonly state: ResultState;
  readonly count: number;
}

export interface Result {
  readonly ids: readonly AppId[];
  /** The apps matched before the limit, when the source can tell. */
  readonly total?: number;
  readonly state: ResultState;
  /** Every source, filter type or sort key the request named that nothing defines or holds. */
  readonly absent: readonly string[];
  /** Moves whenever the ids, the total or the state change. */
  readonly revision: string;
  /** For each app, the top-level composite child that gave it, and each child's state and count. */
  readonly from: ReadonlyMap<AppId, number>;
  readonly children: readonly ChildProvenance[];
}
