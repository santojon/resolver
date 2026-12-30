type ItemId = number;
type FieldId = string;
type CellState = "known" | "stale" | "unknown" | "loading" | "error" | "offline" | "absent";
type FieldValue = boolean | number | string | readonly string[];
interface Cell {
    readonly state: CellState;
    readonly value?: FieldValue;
}
type FieldType = {
    readonly kind: "boolean" | "number" | "percentage" | "duration" | "string";
} | {
    readonly kind: "date" | "datetime";
} | {
    readonly kind: "enum";
    readonly values: readonly string[];
} | {
    readonly kind: "set";
    readonly values?: readonly string[];
};
interface Roles {
    readonly name?: FieldId;
    readonly hidden?: FieldId;
    readonly added?: FieldId;
    readonly group?: FieldId;
}
interface Snapshot<Id extends number | string = number> {
    readonly items: readonly Id[];
    readonly fields: Readonly<Record<FieldId, FieldType>>;
    readonly cells: ReadonlyMap<FieldId, ReadonlyMap<Id, Cell>>;
    readonly roles?: Roles;
    readonly loading?: boolean;
}
interface Clock {
    readonly now: number;
    readonly offsetMinutes: number;
}
interface Schema {
    readonly fields: Readonly<Record<FieldId, FieldType>>;
    readonly roles?: Roles;
    readonly id?: string;
}
type OperandShape = "none" | "flag" | "number" | "numberPair" | "numberList" | "text" | "textList" | "pattern" | "day" | "dayPair" | "dayCount" | "member" | "memberList";
type ClockMember = keyof Clock;
interface Dependencies {
    readonly fields: readonly FieldId[];
    readonly orders: readonly string[];
    readonly filters: readonly string[];
    readonly sorts: readonly string[];
    readonly clock: readonly ClockMember[];
}
type Hold = {
    readonly kind: "always";
} | {
    readonly kind: "changes";
    readonly at: number;
} | {
    readonly kind: "horizon";
    readonly at: number;
};
interface OperatorContext {
    readonly type: FieldType;
    readonly matchCase: boolean;
    readonly matchMarks: boolean;
    readonly fold: (text: string) => string;
    readonly clock?: Partial<Clock>;
}
interface OperatorExample {
    readonly have: unknown;
    readonly want?: unknown;
    readonly type?: FieldType;
    readonly matchCase?: boolean;
    readonly matchMarks?: boolean;
    readonly clock?: Clock;
    readonly gives: boolean | "unknown";
}
interface OperatorDescriptor {
    readonly name: string;
    readonly types: readonly FieldType["kind"][];
    readonly operand: OperandShape;
    readonly reads?: "value" | "state";
    readonly clock?: readonly ClockMember[];
    readonly summary: string;
    readonly examples: readonly OperatorExample[];
    readonly test: (have: never, want: never, context: OperatorContext) => Truth;
}
type Kind$2 = FieldType["kind"];
interface BuiltIn<N extends string, K extends Kind$2, S extends OperandShape = OperandShape> extends OperatorDescriptor {
    readonly name: N;
    readonly types: readonly K[];
    readonly operand: S;
}
declare const BUILT_INS: (BuiltIn<"equals", "boolean", "flag"> | BuiltIn<"equals", "number" | "percentage" | "duration", "number"> | BuiltIn<"lessThan" | "lessThanOrEqual" | "greaterThan" | "greaterThanOrEqual", "number" | "percentage" | "duration", "number"> | BuiltIn<"between", "number" | "percentage" | "duration", "numberPair"> | BuiltIn<"isAnyOf", "number" | "percentage" | "duration", "numberList"> | BuiltIn<"isAnyOf", "enum", "textList"> | BuiltIn<"contains", "string", "text"> | BuiltIn<"startsWith", "string", "text"> | BuiltIn<"matches", "string", "pattern"> | BuiltIn<"isAnyOf", "string", "textList"> | BuiltIn<"before", "date" | "datetime", "day"> | BuiltIn<"after", "date" | "datetime", "day"> | BuiltIn<"between", "date" | "datetime", "dayPair"> | BuiltIn<"withinLastDays", "date" | "datetime", "dayCount"> | BuiltIn<"lessThan" | "lessThanOrEqual" | "greaterThan" | "greaterThanOrEqual", "datetime", "number"> | BuiltIn<"has", "set", "member"> | BuiltIn<"hasAnyOf", "set", "memberList"> | BuiltIn<"hasAllOf", "set", "memberList"> | BuiltIn<"isEmpty", "set", "none"> | BuiltIn<"isKnown", "string" | "number" | "boolean" | "percentage" | "duration" | "date" | "datetime" | "enum" | "set", "none"> | BuiltIn<"isUnknown", "string" | "number" | "boolean" | "percentage" | "duration" | "date" | "datetime" | "enum" | "set", "none">)[];
type Kind$1 = FieldType["kind"];
type Offered<K extends Kind$1> = (typeof BUILT_INS)[number] extends (infer D) ? D extends BuiltIn<infer N, infer T> ? K extends T ? Exclude<N, "isKnown" | "isUnknown"> : never : never : never;
type Operators = {
    readonly [K in Kind$1]: readonly Offered<K>[];
};
export declare const OPERATORS: Operators;
export declare function evaluateField<Id extends number | string = number>(condition: FieldCondition, item: Id, snapshot: Snapshot<Id>, clock: Clock): Truth;
type Truth = boolean | undefined;
interface FilterCondition {
    readonly filter: string;
    readonly options?: Readonly<Record<string, unknown>>;
    readonly negate?: boolean;
}
type FieldOperator = Operators[keyof Operators][number] | "isKnown" | "isUnknown";
interface FieldCondition {
    readonly field: FieldId;
    readonly operator: string;
    readonly value?: unknown;
    readonly negate?: boolean;
    readonly matchCase?: boolean;
    readonly matchMarks?: boolean;
    readonly unknownAs?: unknown;
    readonly ifUnknown?: boolean;
}
interface ConditionGroup {
    readonly match: "all" | "any" | "weighted" | "count";
    readonly conditions: readonly Condition[];
    readonly weights?: readonly number[];
    readonly threshold?: number;
    readonly atLeast?: number;
    readonly atMost?: number;
    readonly negate?: boolean;
}
interface ClockCondition {
    readonly clock: "hour" | "weekday" | "month" | "day";
    readonly operator: "within" | "isAnyOf";
    readonly value?: unknown;
    readonly negate?: boolean;
}
interface RequirementsCondition {
    readonly required?: readonly Condition[];
    readonly excluded?: readonly Condition[];
    readonly negate?: boolean;
}
type Condition = FilterCondition | FieldCondition | ClockCondition | ConditionGroup | RequirementsCondition;
interface Collation {
    readonly locale: string;
    readonly sensitivity?: "base" | "accent" | "case" | "variant";
    readonly numeric?: boolean;
    readonly caseFirst?: "upper" | "lower" | "false";
    readonly ignorePunctuation?: boolean;
}
type Constant = boolean | number | string | readonly string[] | readonly number[];
interface OptionValue {
    readonly option: string;
    readonly default?: Constant;
    readonly map?: Readonly<Record<string, Constant>>;
    readonly times?: number;
}
interface MemberValue {
    readonly member: string;
}
type Single = Constant | OptionValue | MemberValue;
type DefinedValue = Single | readonly Single[] | {
    readonly secondsAgo: number | OptionValue;
};
interface DefinedField extends Omit<FieldCondition, "operator" | "value" | "unknownAs"> {
    readonly operator: FieldOperator;
    readonly value?: DefinedValue;
    readonly unknownAs?: Constant;
}
interface DefinedClock extends Omit<ClockCondition, "value"> {
    readonly value?: DefinedValue;
}
interface DefinedGroup {
    readonly match: "all" | "any" | "weighted" | "count";
    readonly conditions: readonly Definition[] | {
        readonly option: string;
    } | {
        readonly option: string;
        readonly each: DefinedField | DefinedClock;
    };
    readonly weights?: readonly number[] | {
        readonly option: string;
    };
    readonly threshold?: DefinedValue;
    readonly atLeast?: DefinedValue;
    readonly atMost?: DefinedValue;
    readonly negate?: boolean;
}
interface DefinedChoice {
    readonly option: string;
    readonly cases?: Readonly<Record<string, Definition>>;
    readonly ifMissing?: Definition;
    readonly ifEmpty?: Definition;
    readonly otherwise?: Definition;
}
type Definition = DefinedField | DefinedClock | DefinedGroup | DefinedChoice;
interface FilterDefinition {
    readonly condition: Definition;
    readonly joined?: boolean;
}
type SortPart = {
    readonly field: FieldId;
    readonly descending?: boolean;
    readonly unknownAs?: Constant;
} | {
    readonly condition: Definition;
    readonly descending?: boolean;
};
interface SortDefinition {
    readonly parts: readonly SortPart[];
}
interface Definitions {
    readonly filters?: Readonly<Record<string, FilterDefinition>>;
    readonly sorts?: Readonly<Record<string, SortDefinition>>;
}
interface KeyDedupe {
    readonly by: FieldId | readonly FieldId[];
    readonly matchCase?: boolean;
    readonly matchMarks?: boolean;
    readonly keep?: "first" | "last" | {
        readonly prefer: Condition;
    };
    readonly unkeyed?: "keep" | "leaveOut";
    readonly among?: Condition;
}
interface SlackShare {
    readonly ofLimit: number;
    readonly atLeast?: number;
}
interface SourcePolicy {
    readonly membership?: "library" | "given" | "libraryIfFiltered";
    readonly hidden?: "leaveOut" | "keep" | "leaveOutUnlessAsked";
    readonly order?: "sorted" | "given" | "givenIfManual";
    readonly condition?: "read" | "skip";
    readonly dedupe?: "none" | "added" | KeyDedupe;
    readonly total?: "counted" | "given" | "none";
    readonly slack?: number | SlackShare;
    readonly failure?: "noItems" | "items";
}
type TruthText = boolean | "unknown";
interface NodeBase {
    readonly truth: TruthText;
    readonly negated?: true;
    readonly weight?: number;
    readonly contribution?: readonly [
        least: number,
        most: number
    ];
}
interface FieldNode extends NodeBase {
    readonly kind: "field";
    readonly field: string;
    readonly operator: string;
    readonly expected?: unknown;
    readonly state: CellState | "missing";
    readonly seen?: FieldValue;
    readonly why?: "undeclared" | "operator" | "cell" | "operand" | "pattern" | "value" | "test";
    readonly answeredBy?: "ifUnknown" | "unknownAs";
}
interface ClockNode extends NodeBase {
    readonly kind: "clock";
    readonly part: "hour" | "weekday" | "month" | "day";
    readonly operator: string;
    readonly expected?: unknown;
    readonly seen?: number | string;
    readonly why?: "operator" | "operand";
}
interface GroupNode extends NodeBase {
    readonly kind: "group";
    readonly match: string;
    readonly members: readonly TruthNode[];
    readonly least?: number;
    readonly most?: number;
    readonly threshold?: number;
    readonly passed?: number;
    readonly unknown?: number;
    readonly atLeast?: number;
    readonly atMost?: number;
}
interface FilterNode extends NodeBase {
    readonly kind: "filter";
    readonly type: string;
    readonly options?: Readonly<Record<string, unknown>>;
    readonly reading?: TruthNode;
    readonly why?: "undefined" | "unreadable" | "notJoined";
}
interface CutNode extends NodeBase {
    readonly kind: "cut";
    readonly truth: "unknown";
    readonly why: "depth" | "cycle";
}
interface RequirementsNode extends NodeBase {
    readonly kind: "requirements";
    readonly required: readonly TruthNode[];
    readonly excluded: readonly TruthNode[];
    readonly decided?: readonly [
        "required" | "excluded",
        number
    ];
}
type TruthNode = FieldNode | ClockNode | GroupNode | FilterNode | CutNode | RequirementsNode;
type ExplainStepName = "given" | "membership" | "hidden" | "childFilter" | "condition" | "dedupe" | "ownLimit" | "join" | "joinedFilter" | "hiddenList" | "nameDedupe" | "cut" | "pinned" | "limit";
interface ExplainStep<Id extends number | string = number> {
    readonly step: ExplainStepName;
    readonly at: readonly number[];
    readonly kept: boolean;
    readonly tree?: TruthNode;
    readonly by?: Id;
    readonly place?: number;
    readonly limit?: number;
    readonly from?: readonly number[];
    readonly stage?: CutStage;
}
interface Explanation<Id extends number | string = number> {
    readonly item: Id;
    readonly included: boolean;
    readonly position?: number;
    readonly state: ResultState;
    readonly absent: readonly string[];
    readonly steps: readonly ExplainStep<Id>[];
}
interface Preference {
    readonly condition: Condition;
    readonly weight?: number;
}
interface Ranking {
    readonly preferred: readonly Preference[];
}
interface Score {
    readonly floor: number;
    readonly ceiling: number;
    readonly preferences: readonly {
        readonly truth: TruthText;
        readonly weight: number;
    }[];
}
interface Sort {
    readonly keys: string | readonly string[];
    readonly reverse?: boolean | readonly boolean[];
}
interface ProvidedSource<Id extends number | string = number> {
    readonly kind: "provided";
    readonly id: string;
    readonly family?: string;
    readonly policy?: SourcePolicy;
    readonly items?: readonly Id[];
    readonly state?: "error" | "offline";
    readonly total?: number;
    readonly childFilter?: Condition;
    readonly condition?: Condition;
    readonly keepsHidden?: boolean;
}
interface FilterSource {
    readonly kind: "filter";
    readonly condition?: Condition;
    readonly sort?: Sort;
    readonly policy?: SourcePolicy;
}
interface CompositeChild<Id extends number | string = number> {
    readonly source: Source<Id>;
    readonly sort?: Sort;
    readonly limit?: number;
    readonly placed?: readonly Id[];
}
interface CompositeSource<Id extends number | string = number> {
    readonly kind: "composite";
    readonly combine: "union" | "intersection";
    readonly children: readonly CompositeChild<Id>[];
    readonly childFilter?: Condition;
    readonly joinedFilter?: Condition;
}
type Source<Id extends number | string = number> = ProvidedSource<Id> | FilterSource | CompositeSource<Id>;
interface Request<Id extends number | string = number> {
    readonly source: Source<Id>;
    readonly limit: number;
    readonly sort?: Sort;
    readonly manualOrder?: readonly Id[];
    readonly manualBase?: Sort;
    readonly pinned?: readonly Id[];
    readonly hidden?: readonly Id[];
    readonly dedupeByName?: boolean;
    readonly unnamedPrefix?: string;
    readonly viewId: string;
    readonly seed: number;
    readonly clock: Clock;
    readonly orders?: Readonly<Record<string, readonly Id[]>>;
    readonly definitions?: Definitions;
    readonly families?: Readonly<Record<string, SourcePolicy>>;
    readonly nameSort?: Sort;
    readonly collation?: Collation;
    readonly rankings?: Readonly<Record<string, Ranking>>;
    readonly bounded?: boolean;
}
type ResultState = "ready" | "empty" | "absent" | "error" | "loading" | "offline";
type CutStage = "manualOrder" | "children" | "ownLimit";
interface ChildProvenance {
    readonly state: ResultState;
    readonly count: number;
}
interface Result<Id extends number | string = number> {
    readonly ids: readonly Id[];
    readonly total?: number;
    readonly totalKind?: "exact" | "estimated";
    readonly state: ResultState;
    readonly absent: readonly string[];
    readonly revision: string;
    readonly from: ReadonlyMap<Id, number>;
    readonly children: readonly ChildProvenance[];
    readonly complete: boolean;
    readonly cut: readonly CutStage[];
}
export declare function absentIn<Id extends number | string = number>(request: Request<Id>, snapshot: Snapshot<Id>): string[];
export declare function dependencies<Id extends number | string = number>(request: Request<Id>, schema: Schema): Dependencies;
export declare function holdsUntil<Id extends number | string = number>(c: Condition, item: Id, s: Snapshot<Id>, clock: Clock, definitions?: Definitions): Hold;
export declare function nextChange<Id extends number | string = number>(c: Condition, item: Id, s: Snapshot<Id>, clock: Clock, definitions?: Definitions): number | undefined;
type Kind = FieldType["kind"];
type Fields<S extends Schema> = S["fields"];
type Loose<S extends Schema> = string extends keyof Fields<S> ? true : false;
type Named<S extends Schema> = Extract<keyof Fields<S>, string>;
type TypeOf<S extends Schema, F extends Named<S>> = Fields<S>[F];
type StateOperator = "isKnown" | "isUnknown";
type OfferedBy<T> = T extends {
    readonly kind: infer K extends Kind;
} ? Operators[K][number] | StateOperator : never;
type ShapeOf<T, O> = O extends StateOperator ? "none" : T extends {
    readonly kind: infer K;
} ? (typeof BUILT_INS)[number] extends (infer D) ? D extends BuiltIn<infer N, infer Ts, infer Sh> ? O extends N ? K extends Ts ? Sh : never : never : never : never : never;
type Declared<T> = T extends {
    readonly values: readonly (infer V)[];
} ? V : never;
type Texts<T> = [
    Declared<T>
] extends [
    never
] ? string : Declared<T>;
type Members<T> = [
    Declared<T>
] extends [
    never
] ? string | number : Declared<T>;
interface OperandOf<T> {
    none: never;
    flag: boolean;
    number: number;
    numberPair: readonly [
        number,
        number
    ];
    numberList: readonly number[];
    text: string;
    textList: readonly Texts<T>[];
    pattern: string;
    day: string;
    dayPair: readonly [
        string,
        string
    ];
    dayCount: number;
    member: Members<T>;
    memberList: readonly Members<T>[];
}
type KnownOf<T> = T extends {
    readonly kind: "boolean";
} ? boolean : T extends {
    readonly kind: "number" | "percentage" | "duration";
} ? number : T extends {
    readonly kind: "string" | "enum";
} ? Texts<T> : T extends {
    readonly kind: "set";
} ? readonly string[] : number | string;
interface FieldFlags<Known = unknown> {
    readonly negate?: boolean;
    readonly matchCase?: boolean;
    readonly matchMarks?: boolean;
    readonly unknownAs?: Known;
    readonly ifUnknown?: boolean;
}
type NoOperand = StateOperator | "isEmpty";
type FieldRest<S extends Schema, F extends Named<S>, O> = Loose<S> extends true ? O extends NoOperand ? [
    flags?: FieldFlags
] : [
    value?: unknown,
    flags?: FieldFlags
] : ShapeOf<TypeOf<S, F>, O> extends "none" ? [
    flags?: FieldFlags<KnownOf<TypeOf<S, F>>>
] : [
    value: OperandOf<TypeOf<S, F>>[ShapeOf<TypeOf<S, F>, O>],
    flags?: FieldFlags<KnownOf<TypeOf<S, F>>>
];
type OperatorFor<S extends Schema, F extends Named<S>> = Loose<S> extends true ? FieldOperator : OfferedBy<TypeOf<S, F>>;
type ClockPart = ClockCondition["clock"];
type PartValue<P extends ClockPart> = P extends "day" ? string : number;
type ClockValue<P extends ClockPart, O> = O extends "isAnyOf" ? readonly PartValue<P>[] : readonly [
    PartValue<P>,
    PartValue<P>
];
interface ReversedKey {
    readonly reversed: string;
}
type WeightedMember = Condition | readonly [
    Condition,
    number
];
type ProvidedOptions<Id extends number | string> = Omit<ProvidedSource<Id>, "kind" | "id" | "items">;
type Child<Id extends number | string> = Source<Id> | CompositeChild<Id>;
type JoinOptions = Pick<CompositeSource, "childFilter" | "joinedFilter">;
type Needed = "source" | "limit" | "seed" | "clock";
type Settable<Id extends number | string> = Omit<Request<Id>, "viewId">;
type ViewBuilder<Id extends number | string = number, Missing extends Needed = Needed> = {
    readonly [K in keyof Settable<Id>]-?: (value: Settable<Id>[K]) => ViewBuilder<Id, Exclude<Missing, K>>;
} & {
    readonly request: [
        Missing
    ] extends [
        never
    ] ? () => Request<Id> : never;
};
interface Authoring<S extends Schema = Schema> {
    field<F extends Named<S>, O extends OperatorFor<S, F>>(name: F, operator: O, ...rest: FieldRest<S, F, O>): FieldCondition;
    clock<P extends ClockPart, O extends ClockCondition["operator"]>(part: P, operator: O, value: ClockValue<P, O>): ClockCondition;
    filter(type: string, options?: FilterCondition["options"]): FilterCondition;
    all(...conditions: Condition[]): ConditionGroup;
    any(...conditions: Condition[]): ConditionGroup;
    weighted(threshold: number, ...members: WeightedMember[]): ConditionGroup;
    count(bounds: Pick<ConditionGroup, "atLeast" | "atMost">, ...conditions: Condition[]): ConditionGroup;
    none(...conditions: Condition[]): ConditionGroup;
    notAll(...conditions: Condition[]): ConditionGroup;
    exactly(k: number, ...conditions: Condition[]): ConditionGroup;
    atLeast(k: number, ...conditions: Condition[]): ConditionGroup;
    atMost(k: number, ...conditions: Condition[]): ConditionGroup;
    majority(...conditions: Condition[]): ConditionGroup;
    not<C extends Condition>(condition: C): C;
    requirements(roles: Omit<RequirementsCondition, "negate">): RequirementsCondition;
    prefer(condition: Condition, weight?: number): Preference;
    ranking(...preferred: Preference[]): Ranking;
    sort(...keys: (string | ReversedKey)[]): Sort;
    reversed(key: string): ReversedKey;
    library(condition?: Condition, options?: Pick<FilterSource, "sort" | "policy">): FilterSource;
    provided<Id extends number | string = number>(id: string, items?: readonly Id[], options?: ProvidedOptions<Id>): ProvidedSource<Id>;
    union<Id extends number | string = number>(children: readonly Child<Id>[], options?: JoinOptions): CompositeSource<Id>;
    intersection<Id extends number | string = number>(children: readonly Child<Id>[], options?: JoinOptions): CompositeSource<Id>;
    pick<Id extends number | string = number>(source: Source<Id>, options: Omit<CompositeChild<Id>, "source">): CompositeChild<Id>;
    request<Id extends number | string = number>(members: Request<Id>): Request<Id>;
    view<Id extends number | string = number>(id: string): ViewBuilder<Id>;
}
export declare function authoring<const S extends Schema = Schema>(schema?: S): Authoring<S>;
type Severity = "error" | "warning";
type DiagnosticPath = readonly (string | number)[];
type DiagnosticCode = "shape" | "budget.nodes" | "budget.diagnostics" | "condition.depth" | "condition.cycle" | "condition.kinds" | "composite.depth" | "composite.cycle" | "field.undeclared" | "operator.notOffered" | "value.unfit" | "pattern.invalid" | "pattern.tooLong" | "count.bound.invalid" | "filter.undefined" | "filter.unreadable" | "filter.notJoined" | "sort.key.blank" | "sort.key.unheld" | "sort.name.manual" | "id.invalid" | "id.mixed" | "id.duplicate" | "enum.undeclared" | "day.outOfCalendar" | "range.reversed" | "clock.outOfRange" | "group.empty" | "group.match" | "group.weights" | "group.threshold" | "count.unreachable" | "sort.chain.orderOnly" | "sort.part.unreadable" | "composite.empty" | "family.undeclared" | "limit.nothing" | "role.missing" | "requirements.empty" | "ranking.empty" | "ranking.weight" | "ranking.shadowed" | "collation.locale" | "field.kind.unknown" | "role.undeclared" | "role.type" | "cell.undeclared" | "cell.state.unknown" | "cell.value.missing" | "cell.value.unfit" | "snapshot.format" | "snapshot.version" | "snapshot.member" | "operator.conflict" | "operator.duplicate" | "operator.example";
interface Diagnostic {
    readonly code: DiagnosticCode;
    readonly severity: Severity;
    readonly path: DiagnosticPath;
    readonly expected?: string | number | readonly (string | number)[];
    readonly found?: string | number | boolean | readonly string[];
}
interface ValidationOptions {
    readonly limits?: {
        readonly nodes?: number;
        readonly diagnostics?: number;
        readonly patternLength?: number;
    };
}
export declare function validateSnapshot(snapshot: unknown, options?: ValidationOptions): Diagnostic[];
interface Signal {
    readonly aborted: boolean;
    readonly reason: unknown;
}
interface SortContext<Id extends number | string = number> {
    readonly snapshot: Snapshot<Id>;
    readonly definitions?: Definitions;
    readonly orders?: Readonly<Record<string, readonly Id[]>>;
    readonly nameSort?: Sort;
    readonly seed: number;
    readonly viewId: string;
    readonly clock?: Clock;
    readonly collation?: Collation;
    readonly rankings?: Readonly<Record<string, Ranking>>;
}
export declare function sortIds<Id extends number | string = number>(ids: readonly Id[], sort: Sort | undefined, ctx: SortContext<Id>): Id[];
export declare function placeManually<Id extends number | string = number>(ids: readonly Id[], manualOrder: readonly Id[] | undefined, hidden?: ReadonlySet<Id>): Id[];
export declare const MAX_COMPOSITE_DEPTH = 4;
export declare function evaluate<Id extends number | string = number>(c: Condition, item: Id, s: Snapshot<Id>, clock: Clock, depth?: number): Truth;
export declare function passing<Id extends number | string = number>(c: Condition | undefined, items: readonly Id[], s: Snapshot<Id>, clock: Clock): Id[];
export declare function dedupeAdded<Id extends number | string = number>(ids: readonly Id[], s: Snapshot<Id>): Id[];
export declare function expandCondition(c: Condition, definitions: Definitions, clock: Clock, joined?: boolean): Condition;
export declare function definitionCondition(d: Definition, clock: Clock): Condition | undefined;
interface SnapshotOptions {
    readonly outside?: readonly object[];
    readonly loading?: boolean;
}
interface SnapshotOutcome<Id extends number | string = number> {
    readonly snapshot?: Snapshot<Id>;
    readonly diagnostics: readonly Diagnostic[];
}
type EncodedCell = FieldValue | {
    readonly state: CellState;
    readonly value?: FieldValue;
};
interface EncodedItem<Id extends number | string = number> {
    readonly id: Id;
    readonly values: Readonly<Record<FieldId, EncodedCell>>;
}
interface EncodedSnapshot<Id extends number | string = number> {
    readonly format: "snapshot";
    readonly version: 1;
    readonly fields: Readonly<Record<FieldId, FieldType>>;
    readonly roles?: Roles;
    readonly loading?: true;
    readonly items: readonly EncodedItem<Id>[];
    readonly outside?: readonly EncodedItem<Id>[];
}
export declare function encodeSnapshot<Id extends number | string = number>(s: Snapshot<Id>): EncodedSnapshot<Id>;
export declare function explain<Id extends number | string = number>(request: Request<Id>, snapshot: Snapshot<Id>, item: Id): Explanation<Id>;
export declare function scoreOf<Id extends number | string = number>(ranking: Ranking, item: Id, snapshot: Snapshot<Id>, clock: Clock, definitions?: Definitions): Score;
export declare function resolve<Id extends number | string = number>(given: Request<Id>, snapshot: Snapshot<Id>): Result<Id>;
interface GradualOptions {
    readonly size?: number;
    readonly signal?: Signal;
}
export declare function resolveGradually<Id extends number | string = number>(given: Request<Id>, snapshot: Snapshot<Id>, options?: GradualOptions): Generator<void, Result<Id>, void>;
export declare function explainCondition<Id extends number | string = number>(c: Condition, item: Id, snapshot: Snapshot<Id>, clock: Clock, definitions?: Definitions): TruthNode;
export declare function validateRequest(request: unknown, schema: Schema, options?: ValidationOptions): Diagnostic[];
interface Engine {
    readonly operators: Readonly<Record<FieldType["kind"], readonly string[]>>;
    readonly descriptors: readonly OperatorDescriptor[];
    readonly evaluate: typeof evaluate;
    readonly evaluateField: typeof evaluateField;
    readonly passing: typeof passing;
    readonly resolve: typeof resolve;
    readonly resolveGradually: typeof resolveGradually;
    readonly absentIn: typeof absentIn;
    readonly sortIds: typeof sortIds;
    readonly expandCondition: typeof expandCondition;
    readonly definitionCondition: typeof definitionCondition;
    readonly validateRequest: typeof validateRequest;
    readonly dependencies: typeof dependencies;
    readonly holdsUntil: typeof holdsUntil;
    readonly nextChange: typeof nextChange;
    readonly explain: typeof explain;
    readonly explainCondition: typeof explainCondition;
    readonly scoreOf: typeof scoreOf;
}
interface EngineOptions {
    readonly operators?: readonly OperatorDescriptor[];
}
interface EngineOutcome {
    readonly engine?: Engine;
    readonly diagnostics: readonly Diagnostic[];
}
export declare const OPERATOR_DESCRIPTORS: readonly OperatorDescriptor[];
export declare function createEngine(options?: EngineOptions): EngineOutcome;
export declare function snapshotFrom<Id extends number | string = number>(records: readonly object[], schema: Schema, options?: SnapshotOptions): SnapshotOutcome<Id>;
export declare function decodeSnapshot<Id extends number | string = number>(value: unknown): SnapshotOutcome<Id>;
export type { Authoring, Cell, CellState, ChildProvenance, Clock, ClockCondition, ClockMember, Collation, CompositeChild, CompositeSource, Condition, ConditionGroup, CutStage, DefinedChoice, DefinedClock, DefinedField, DefinedGroup, DefinedValue, Definition, Definitions, Dependencies, Diagnostic, DiagnosticCode, DiagnosticPath, EncodedCell, EncodedItem, EncodedSnapshot, Engine, EngineOutcome, ExplainStep, Explanation, FieldCondition, FieldId, FieldOperator, FieldType, FieldValue, FilterCondition, FilterDefinition, FilterSource, GradualOptions, Hold, ItemId, KeyDedupe, MemberValue, OperandShape, OperatorContext, OperatorDescriptor, OperatorExample, Operators, OptionValue, Preference, ProvidedSource, Ranking, Request, RequirementsCondition, Result, ResultState, Roles, Schema, Score, Severity, SlackShare, Snapshot, SnapshotOptions, SnapshotOutcome, Sort, SortContext, SortDefinition, SortPart, Source, SourcePolicy, Truth, TruthNode, TruthText, ValidationOptions, ViewBuilder };
