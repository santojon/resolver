// Reading a filter condition through the definition of its type: the stored options give the
// values, choices pick a branch, and the result is a tree of field conditions and groups. Sort
// definitions are read the same way, with no options.
import type {
  ClockCondition,
  Condition,
  ConditionGroup,
  FieldCondition,
  FilterCondition,
} from "./condition-types";
import { groupOf, negated, type Read } from "./defined-groups";
import {
  definedValue,
  isList,
  missing,
  type Options,
  STOPS,
  UNREADABLE,
  type Value,
} from "./defined-values";
import type {
  DefinedChoice,
  DefinedClock,
  DefinedField,
  DefinedGroup,
  Definition,
  Definitions,
} from "./definition-types";
import type { Clock } from "./snapshot-types";
import { inUse } from "./operator-table";
import { type Group, isFilter, isRequirements, MAX_DEPTH, requiredOf, walk } from "./tree";
import { own } from "./own";

const ALWAYS: Condition = { match: "all", conditions: [] };
const NEVER: Condition = { match: "any", conditions: [] };

interface Context {
  readonly definitions: Definitions;
  readonly clock: Clock;
  /** On a composite's joined result: a value not known stays unknown, whatever the definition. */
  readonly joined: boolean;
  readonly depth: number;
  /** The stored groups the reading is inside of. */
  readonly open: ConditionGroup[];
  /** The filter conditions the reading is inside of. */
  readonly inside: FilterCondition[];
}

const empty = (v: unknown) => v === "" || (Array.isArray(v) && v.length === 0);

// A condition on a list operator takes a single value as a list of one.
function listed(operator: string, value: unknown): unknown {
  return inUse().listed.has(operator) && !missing(value) && !Array.isArray(value) ? [value] : value;
}

function only<K extends string, V>(key: K, value: V | undefined): { [P in K]?: V } {
  return value === undefined ? {} : ({ [key]: value } as { [P in K]?: V });
}

function fieldOf(d: DefinedField, value: Value, ctx: Context): Read {
  if (value === UNREADABLE) return undefined;
  const read = listed(d.operator, value);
  const { value: _value, unknownAs, ifUnknown, ...rest } = d;
  const unknowns = ctx.joined
    ? {}
    : { ...only("unknownAs", unknownAs), ...only("ifUnknown", ifUnknown) };
  const out: FieldCondition = { ...rest, ...only("value", read), ...unknowns };
  return out;
}

function clockOf(d: DefinedClock, value: Value): Read {
  if (value === UNREADABLE) return undefined;
  const { value: _value, ...rest } = d;
  const out: ClockCondition = { ...rest, ...(value === undefined ? {} : { value }) };
  return out;
}

// One condition per member of a stored list: the template's value read from the member, or the
// member itself as the value.
function memberOf(template: DefinedField | DefinedClock, member: unknown, ctx: Context): Read {
  const value =
    template.value === undefined ? member : definedValue(template.value, {}, ctx.clock, member);
  if (value === UNREADABLE) return false;
  return "clock" in template ? clockOf(template, value) : fieldOf(template, value, ctx);
}

function membersOf(listed: DefinedGroup["conditions"], options: Options, ctx: Context): Read[] {
  if (isList(listed)) return listed.map((x) => build(x as Definition, options, ctx));
  const stored = own(options, listed.option);
  const values = Array.isArray(stored) ? stored : [];
  if ("each" in listed) return values.map((member) => memberOf(listed.each, member, ctx));
  return values
    .filter((x): x is Condition => !!x && typeof x === "object")
    .map((x) => expandIn(x, { ...ctx, depth: ctx.depth + 1 }));
}

function named(d: DefinedChoice, value: unknown): Definition | undefined {
  if (missing(value) || typeof value === "object" || !d.cases) return undefined;
  return Object.hasOwn(d.cases, String(value)) ? d.cases[String(value)] : undefined;
}

function otherwise(d: DefinedChoice, value: unknown): Definition | undefined {
  if (missing(value)) return d.ifMissing;
  return empty(value) ? d.ifEmpty : undefined;
}

function choiceOf(d: DefinedChoice, options: Options, ctx: Context): Read {
  const value = own(options, d.option);
  const branch = named(d, value) ?? otherwise(d, value) ?? d.otherwise;
  return branch ? build(branch, options, ctx) : true;
}

function build(d: Definition, options: Options, ctx: Context): Read {
  if (ctx.depth > MAX_DEPTH) return undefined;
  const next = { ...ctx, depth: ctx.depth + 1 };
  if ("match" in d) return groupOf(d, membersOf(d.conditions, options, next), options, ctx.clock);
  if ("field" in d) return fieldOf(d, definedValue(d.value, options, ctx.clock), ctx);
  if ("clock" in d) return clockOf(d, definedValue(d.value, options, ctx.clock));
  return choiceOf(d, options, next);
}

// A filter condition stored in its own options stays as stored where it comes up again.
function expandFilter(c: FilterCondition, ctx: Context): Condition | boolean {
  const definition = own(ctx.definitions.filters, c.filter);
  if (!definition || (ctx.joined && !definition.joined) || ctx.inside.includes(c)) return c;
  ctx.inside.push(c);
  const read = negated(build(definition.condition, c.options ?? {}, ctx), c.negate);
  ctx.inside.pop();
  // A stored option the definition cannot read leaves the condition as stored: an orphan.
  return read === undefined ? c : read;
}

// A group with its members as read, each in the list it came from.
function rebuilt(group: Group, members: (Condition | boolean)[]): Condition {
  const trees = members.map(asTree);
  if (!isRequirements(group)) return { ...group, conditions: trees };
  const n = requiredOf(group).length;
  const required = "required" in group ? { required: trees.slice(0, n) } : {};
  const excluded = "excluded" in group ? { excluded: trees.slice(n) } : {};
  return { ...group, ...required, ...excluded };
}

// What is not read stays as stored: a condition past the depth, and a stored group or filter
// condition that holds itself where it comes up again.
function expandIn(c: Condition, ctx: Context): Condition | boolean {
  return walk<Condition | boolean>(
    c,
    {
      leaf: (x, depth) => (isFilter(x) ? expandFilter(x, { ...ctx, depth }) : x),
      group: rebuilt,
      cut: (x) => x,
    },
    ctx.depth,
    ctx.open,
  );
}

const asTree = (read: Condition | boolean): Condition =>
  typeof read === "boolean" ? (read ? ALWAYS : NEVER) : read;

/**
 * The condition with every filter condition read through the definition of its type. One whose
 * type has no definition, or whose options it cannot read, stays as it is.
 */
export function expandCondition(
  c: Condition,
  definitions: Definitions,
  clock: Clock,
  joined = false,
): Condition {
  return asTree(expandIn(c, { definitions, clock, joined, depth: 0, open: [], inside: [] }));
}

/** A filter condition read on its own, or, when it cannot be, the option the reading stopped at. */
export function readFilter(
  c: FilterCondition,
  definitions: Definitions,
  clock: Clock,
  joined: boolean,
  depth = 0,
): { read?: Condition; stop?: string } {
  const stops: string[] = [];
  const noted = { ...c, options: { ...c.options, [STOPS]: stops } };
  const ctx = { definitions, clock, joined, depth, open: [], inside: [c] };
  const read = expandFilter(noted, ctx);
  return read === noted ? { stop: stops[0] } : { read: asTree(read) };
}

/** A static definition, such as a sort part's, as a condition. */
export function definitionCondition(d: Definition, clock: Clock): Condition | undefined {
  const ctx = { definitions: {}, clock, joined: false, depth: 0, open: [], inside: [] };
  const read = build(d, {}, ctx);
  return read === undefined ? undefined : asTree(read);
}
