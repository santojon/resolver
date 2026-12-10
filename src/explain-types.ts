// What an explanation says: the truth tree of a condition for one item, and the steps an item met
// on its way through a request.
import type { Condition } from "./condition-types";
import type { CutStage, ResultState } from "./request-types";
import type { CellState, FieldValue } from "./snapshot-types";

/** A condition's answer in a truth tree: unknown is written out, so a tree survives JSON. */
export type TruthText = boolean | "unknown";

interface NodeBase {
  /** The condition's answer for the item, after its `negate`. */
  readonly truth: TruthText;
  /** Present when the condition swaps true and false. */
  readonly negated?: true;
  /** In a weighted group: the member's weight, as read. */
  readonly weight?: number;
  /** In a weighted group: what the member adds to the group's least and to its most. */
  readonly contribution?: readonly [least: number, most: number];
}

interface FieldNode extends NodeBase {
  readonly kind: "field";
  readonly field: string;
  readonly operator: string;
  /** The operand, as read. */
  readonly expected?: unknown;
  /** The cell's state, or `missing` when the snapshot has no cell. */
  readonly state: CellState | "missing";
  /** The value of a known or stale cell. */
  readonly seen?: FieldValue;
  /** Why the condition is unknown. */
  readonly why?: "undeclared" | "operator" | "cell" | "operand" | "pattern" | "value" | "test";
  /** What answered for a cell that is not known. */
  readonly answeredBy?: "ifUnknown" | "unknownAs";
}

interface ClockNode extends NodeBase {
  readonly kind: "clock";
  readonly part: "hour" | "weekday" | "month" | "day";
  readonly operator: string;
  readonly expected?: unknown;
  /** The part's value at the clock. */
  readonly seen?: number | string;
  readonly why?: "operator" | "operand";
}

interface GroupNode extends NodeBase {
  readonly kind: "group";
  readonly match: string;
  readonly members: readonly TruthNode[];
  /** A weighted group's least, most and threshold. */
  readonly least?: number;
  readonly most?: number;
  readonly threshold?: number;
  /** A count group's members that passed and that are unknown, and its bounds as read. */
  readonly passed?: number;
  readonly unknown?: number;
  readonly atLeast?: number;
  readonly atMost?: number;
}

interface FilterNode extends NodeBase {
  readonly kind: "filter";
  readonly type: string;
  readonly options?: Readonly<Record<string, unknown>>;
  /** The tree of the definition read with the options, before the condition's `negate`. */
  readonly reading?: TruthNode;
  /** Why it was left unread. */
  readonly why?: "undefined" | "unreadable" | "notJoined";
}

interface CutNode extends NodeBase {
  readonly kind: "cut";
  readonly truth: "unknown";
  /** Past the depth, or a group that holds itself where it comes up again. */
  readonly why: "depth" | "cycle";
}

interface RequirementsNode extends NodeBase {
  readonly kind: "requirements";
  readonly required: readonly TruthNode[];
  readonly excluded: readonly TruthNode[];
  /** When the join before `negate` is false or unknown, the member that decided it: its list and
   *  its position there. */
  readonly decided?: readonly ["required" | "excluded", number];
}

/**
 * The truth tree of a condition for one item: one node for each condition, in the shape of the
 * condition as read through the definitions, each with its answer.
 *
 * @since 0.2.0
 */
export type TruthNode = FieldNode | ClockNode | GroupNode | FilterNode | CutNode | RequirementsNode;

type ExplainStepName =
  | "given"
  | "membership"
  | "hidden"
  | "childFilter"
  | "condition"
  | "dedupe"
  | "ownLimit"
  | "join"
  | "joinedFilter"
  | "hiddenList"
  | "nameDedupe"
  | "cut"
  | "pinned"
  | "limit";

/**
 * One step an item met: which, in which source, and whether the item came through it.
 *
 * @since 0.2.0
 */
export interface ExplainStep<Id extends number | string = number> {
  /** Which step. */
  readonly step: ExplainStepName;
  /** The source it ran in: empty for the request's, else the positions of the children that lead
   *  to it. */
  readonly at: readonly number[];
  /** Whether the item came through it. */
  readonly kept: boolean;
  /** The truth tree of the condition the step read. */
  readonly tree?: TruthNode;
  /** For a dedupe that left the item out, the item that stayed. */
  readonly by?: Id;
  /** For a limit, the item's place before the cut, from zero. */
  readonly place?: number;
  /** For a limit, the limit. */
  readonly limit?: number;
  /** For a join, the children that gave the item. */
  readonly from?: readonly number[];
  /** For a cut, the stage of the bounded resolution. */
  readonly stage?: CutStage;
}

/**
 * Whether a request includes one item, and what each step did with it.
 *
 * @since 0.2.0
 */
export interface Explanation<Id extends number | string = number> {
  /** The item explained. */
  readonly item: Id;
  /** Whether the result's ids hold the item. */
  readonly included: boolean;
  /** Its place among the result's ids, from zero, when included. */
  readonly position?: number;
  /** The result's state. */
  readonly state: ResultState;
  /** The result's absent list. */
  readonly absent: readonly string[];
  /** The steps the item met, in the order they ran. */
  readonly steps: readonly ExplainStep<Id>[];
}

/** What a resolution notes about one item while it runs. */
export interface Notes {
  readonly item: number | string;
  readonly steps: ExplainStep<number | string>[];
  /** The source being resolved, as positions of children. */
  readonly at: number[];
  /** Each condition as read, to the one the request wrote. */
  readonly origins: Map<Condition, Condition>;
  /** The truth tree of a condition a step read, as the request wrote it. */
  readonly tree: (c: Condition, joined: boolean) => TruthNode;
}
