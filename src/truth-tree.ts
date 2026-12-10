// The truth tree of a condition for one item: every member with its answer, the value it saw and,
// where it is unknown, why. Each answer is the one evaluation gives.
import { evaluateClock, partOf } from "./clock";
import type {
  ClockCondition,
  Condition,
  ConditionGroup,
  FieldCondition,
  FilterCondition,
  RequirementsCondition,
  Truth,
} from "./condition-types";
import { bound, finiteOr, groupTruth, requirementsTruth, share } from "./conditions";
import { negated } from "./defined-groups";
import type { Definitions } from "./definition-types";
import { readFilter } from "./definitions";
import type { TruthNode, TruthText } from "./explain-types";
import { evaluateField, isKnown, operandFits, operatorOf } from "./fields";
import type { OperatorDescriptor } from "./operator-types";
import { fits, fitsType } from "./operands";
import { own } from "./own";
import type { AnyId, Cell, Clock, FieldType, Snapshot } from "./snapshot-types";
import {
  excludedOf,
  type Group,
  isClock,
  isFilter,
  isLeaf,
  isRequirements,
  MAX_DEPTH,
  requiredOf,
} from "./tree";

interface Reading {
  readonly item: AnyId;
  readonly snapshot: Snapshot<AnyId>;
  readonly clock: Clock;
  readonly definitions: Definitions;
  readonly joined: boolean;
}

interface Place {
  readonly depth: number;
  /** The groups the reading is inside of. */
  readonly open: Group[];
  /** The filter conditions the reading is inside of. */
  readonly inside: readonly FilterCondition[];
}

type Node = TruthNode;
type FieldWhy = Extract<Node, { kind: "field" }>["why"];

export const textOf = (truth: Truth): TruthText => (truth === undefined ? "unknown" : truth);
export const truthOf = (text: TruthText): Truth => (text === "unknown" ? undefined : text);

function only<K extends string, V>(key: K, value: V | undefined): { [P in K]?: V } {
  return value === undefined ? {} : ({ [key]: value } as { [P in K]?: V });
}

const negatedOf = (c: { readonly negate?: boolean }) =>
  c.negate ? { negated: true as const } : {};
const cut = (why: "depth" | "cycle"): Node => ({ kind: "cut", truth: "unknown", why });

function valueWhy(c: FieldCondition, type: FieldType, d: OperatorDescriptor, have: unknown) {
  if (!fits(d.operand, c.value)) return "operand";
  if (!operandFits(d, c.value)) return "pattern";
  return fitsType(type, have) ? "test" : "value";
}

// The first reason that applies, in the order evaluation meets them.
function fieldWhy(
  c: FieldCondition,
  type: FieldType | undefined,
  cell: Cell | undefined,
): FieldWhy {
  const d = operatorOf(c, type);
  if (!type) return "undeclared";
  if (!d) return "operator";
  if (isKnown(cell)) return valueWhy(c, type, d, cell.value);
  return c.unknownAs === undefined ? "cell" : valueWhy(c, type, d, c.unknownAs);
}

function unknownPart(c: FieldCondition, type: FieldType | undefined, cell: Cell | undefined) {
  return { why: fieldWhy(c, type, cell) };
}

// What answered for a cell that is not known: the answer, else the stand-in.
function answeredPart(c: FieldCondition, type: FieldType | undefined, cell: Cell | undefined) {
  if (isKnown(cell) || operatorOf(c, type)?.reads === "state") return {};
  return {
    answeredBy: c.ifUnknown === undefined ? ("unknownAs" as const) : ("ifUnknown" as const),
  };
}

function fieldNode(c: FieldCondition, r: Reading): Node {
  const { snapshot: s, item } = r;
  const cell = s.cells.get(c.field)?.get(item);
  const type = own(s.fields, c.field);
  const truth = textOf(evaluateField(c, item, s, r.clock));
  const told = truth === "unknown" ? unknownPart : answeredPart;
  return {
    kind: "field",
    truth,
    ...negatedOf(c),
    field: c.field,
    operator: c.operator,
    ...only("expected", c.value),
    state: cell?.state ?? "missing",
    ...only("seen", isKnown(cell) ? cell.value : undefined),
    ...told(c, type, cell),
  };
}

const CLOCK_OPERATORS = new Set(["within", "isAnyOf"]);

function clockNode(c: ClockCondition, r: Reading): Node {
  const truth = textOf(evaluateClock(c, r.clock));
  const why = CLOCK_OPERATORS.has(c.operator) ? "operand" : "operator";
  return {
    kind: "clock",
    truth,
    ...negatedOf(c),
    part: c.clock,
    operator: c.operator,
    ...only("expected", c.value),
    ...only("seen", partOf(c, r.clock)),
    ...(truth === "unknown" ? { why } : {}),
  };
}

function unreadWhy(c: FilterCondition, r: Reading): "undefined" | "notJoined" | undefined {
  const definition = own(r.definitions.filters, c.filter);
  if (!definition) return "undefined";
  return r.joined && !definition.joined ? "notJoined" : undefined;
}

const flip = (truth: TruthText): TruthText => (truth === "unknown" ? truth : !truth);

// The reading is shown before the condition's own `negate`, which the node applies.
function filterNode(c: FilterCondition, at: Place, r: Reading): Node {
  if (at.inside.includes(c)) return cut("cycle");
  const base = { kind: "filter", ...negatedOf(c), type: c.filter, ...only("options", c.options) };
  const why = unreadWhy(c, r);
  if (why) return { ...base, kind: "filter", truth: "unknown", why };
  const { read } = readFilter(c, r.definitions, r.clock, r.joined, at.depth);
  if (!read) return { ...base, kind: "filter", truth: "unknown", why: "unreadable" };
  const shown = c.negate ? (negated(read, true) as Condition) : read;
  const reading = nodeOf(shown, { ...at, inside: [...at.inside, c] }, r);
  return {
    ...base,
    kind: "filter",
    truth: c.negate ? flip(reading.truth) : reading.truth,
    reading,
  };
}

function weightedPart(c: ConditionGroup, truths: Truth[], members: Node[]) {
  let least = 0;
  let most = 0;
  const weighed = members.map((member, i) => {
    const weight = finiteOr(c.weights?.[i], 1);
    const contribution = share(truths[i], weight);
    least += contribution[0];
    most += contribution[1];
    return { ...member, weight, contribution };
  });
  return { least, most, threshold: finiteOr(c.threshold, 1), members: weighed };
}

function countPart(c: ConditionGroup, truths: Truth[]) {
  return {
    passed: truths.filter((truth) => truth === true).length,
    unknown: truths.filter((truth) => truth === undefined).length,
    ...only("atLeast", bound(c.atLeast, 0)),
    ...only("atMost", bound(c.atMost, truths.length)),
  };
}

function joinPart(c: ConditionGroup, truths: Truth[], members: Node[]) {
  if (c.match === "weighted") return weightedPart(c, truths, members);
  return c.match === "count" ? countPart(c, truths) : {};
}

function groupNode(c: ConditionGroup, at: Place, r: Reading): Node {
  const deeper = { ...at, depth: at.depth + 1 };
  const members = c.conditions.map((x) => nodeOf(x, deeper, r));
  const truths = members.map((member) => truthOf(member.truth));
  return {
    kind: "group",
    truth: textOf(groupTruth(c, truths)),
    ...negatedOf(c),
    match: c.match,
    members,
    ...joinPart(c, truths, members),
  };
}

// False is decided by the first false requirement, else the first exclusion that holds; unknown
// by the first unknown of either list, the requirements first.
function decidedBy(required: Truth[], excluded: Truth[], join: Truth) {
  if (join === true) return {};
  const [mark, against] = join === false ? [false, true] : [undefined, undefined];
  const at = required.indexOf(mark);
  if (at >= 0) return { decided: ["required", at] as const };
  return { decided: ["excluded", excluded.indexOf(against)] as const };
}

function requirementsNode(c: RequirementsCondition, at: Place, r: Reading): Node {
  const deeper = { ...at, depth: at.depth + 1 };
  const required = requiredOf(c).map((x) => nodeOf(x, deeper, r));
  const excluded = excludedOf(c).map((x) => nodeOf(x, deeper, r));
  const truths = [...required, ...excluded].map((member) => truthOf(member.truth));
  const join = requirementsTruth(c, truths);
  return {
    kind: "requirements",
    truth: textOf(groupTruth(c, truths)),
    ...negatedOf(c),
    required,
    excluded,
    ...decidedBy(truths.slice(0, required.length), truths.slice(required.length), join),
  };
}

function innerNode(c: Group, at: Place, r: Reading): Node {
  return isRequirements(c) ? requirementsNode(c, at, r) : groupNode(c, at, r);
}

function leafNode(c: Condition, at: Place, r: Reading): Node {
  if (isFilter(c)) return filterNode(c, at, r);
  return isClock(c) ? clockNode(c, r) : fieldNode(c as FieldCondition, r);
}

// Mirrors the walk evaluation takes, so a node is cut exactly where an answer is.
function nodeOf(c: Condition, at: Place, r: Reading): Node {
  if (at.depth > MAX_DEPTH) return cut("depth");
  if (isLeaf(c)) return leafNode(c, at, r);
  if (at.open.includes(c)) return cut("cycle");
  at.open.push(c);
  const node = innerNode(c, at, r);
  at.open.pop();
  return node;
}

/** The truth tree, on a composite's joined result when `joined`. */
export function truthTree(
  c: Condition,
  item: AnyId,
  snapshot: Snapshot<AnyId>,
  clock: Clock,
  definitions: Definitions,
  joined: boolean,
): TruthNode {
  const reading = { item, snapshot, clock, definitions, joined };
  return nodeOf(c, { depth: 0, open: [], inside: [] }, reading);
}

/**
 * The truth tree of a condition for one item: a node for each condition, with its answer as
 * {@link evaluate} gives it, the value it saw and expected, and why it is unknown where it is.
 *
 * @since 0.2.0
 */
export function explainCondition<Id extends number | string = number>(
  c: Condition,
  item: Id,
  snapshot: Snapshot<Id>,
  clock: Clock,
  definitions: Definitions = {},
): TruthNode {
  return truthTree(c, item, snapshot as Snapshot<AnyId>, clock, definitions, false);
}
