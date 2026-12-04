// Reading a filter condition through the definition of its type: the stored options give the
// values, choices pick a branch, and the result is a tree of field conditions and groups. Sort
// definitions are read the same way, with no options.
import { isFilter, isGroup, MAX_DEPTH } from "./conditions";
import type {
  ClockCondition,
  Clock,
  Condition,
  ConditionGroup,
  DefinedChoice,
  DefinedClock,
  DefinedField,
  DefinedGroup,
  DefinedValue,
  Definition,
  Definitions,
  FieldCondition,
  FilterCondition,
  MemberValue,
  OptionValue,
} from "./types";

type Options = Readonly<Record<string, unknown>>;
/** A tree, a constant for a definition that passes or fails every item, or unreadable. */
type Read = Condition | boolean | undefined;

const UNREADABLE = Symbol("unreadable");
type Value = unknown | typeof UNREADABLE;

const ALWAYS: Condition = { match: "all", conditions: [] };
const NEVER: Condition = { match: "any", conditions: [ALWAYS], negate: true };
const LISTS = new Set(["isAnyOf", "hasAnyOf", "hasAllOf"]);

interface Context {
  readonly definitions: Definitions;
  readonly clock: Clock;
  /** On a composite's joined result: a value not known stays unknown, whatever the definition. */
  readonly joined: boolean;
  readonly depth: number;
}

const missing = (v: unknown) => v === undefined || v === null;
const isList = (v: unknown): v is readonly unknown[] => Array.isArray(v);
const empty = (v: unknown) => v === "" || (Array.isArray(v) && v.length === 0);
const isRecord = (v: unknown): v is Readonly<Record<string, unknown>> =>
  !!v && typeof v === "object" && !Array.isArray(v);
const isOption = (v: unknown): v is OptionValue => isRecord(v) && "option" in v;
const isMember = (v: unknown): v is MemberValue => isRecord(v) && "member" in v;

function kindOf(v: unknown): string {
  return Array.isArray(v) ? "list" : typeof v;
}

// A number reads as JavaScript reads one, so numeric text counts; anything else keeps its kind.
function sameKind(stored: unknown, fallback: unknown): unknown {
  if (kindOf(fallback) === "number") {
    const n = Number(stored);
    return Number.isFinite(n) ? n : fallback;
  }
  return kindOf(stored) === kindOf(fallback) ? stored : fallback;
}

// The option's stored value, or its default; a stored value of another kind than the default reads
// as the default.
function stored(v: OptionValue, options: Options): Value {
  const value = options[v.option];
  if (missing(value)) return v.default === undefined ? UNREADABLE : v.default;
  return v.default === undefined ? value : sameKind(value, v.default);
}

function mapped(table: NonNullable<OptionValue["map"]>, value: unknown): Value {
  const through = (x: unknown) => (Object.hasOwn(table, String(x)) ? table[String(x)] : UNREADABLE);
  const out = Array.isArray(value) ? value.map(through) : through(value);
  return out === UNREADABLE || (Array.isArray(out) && out.includes(UNREADABLE)) ? UNREADABLE : out;
}

function scaled(value: unknown, times: number): Value {
  const n = Number(value);
  return !Number.isFinite(n) || typeof value === "boolean" ? UNREADABLE : n * times;
}

function optionValue(v: OptionValue, options: Options): Value {
  const value = stored(v, options);
  if (value === UNREADABLE) return UNREADABLE;
  const read = v.map ? mapped(v.map, value) : value;
  if (read === UNREADABLE || v.times === undefined) return read;
  return scaled(read, v.times);
}

// A member property that is missing reads as unreadable too, and its member then fails.
function memberValue(v: MemberValue, member: unknown): Value {
  const value = isRecord(member) ? member[v.member] : undefined;
  return missing(value) ? UNREADABLE : value;
}

function definedList(
  v: readonly unknown[],
  options: Options,
  clock: Clock,
  member: unknown,
): Value {
  if (!v.some(isRecord)) return v;
  const read = v.map((x) => definedValue(x as DefinedValue, options, clock, member));
  return read.includes(UNREADABLE) ? UNREADABLE : read;
}

function secondsAgo(
  v: { readonly secondsAgo: number | OptionValue },
  options: Options,
  clock: Clock,
) {
  const seconds =
    typeof v.secondsAgo === "number" ? v.secondsAgo : optionValue(v.secondsAgo, options);
  if (seconds === UNREADABLE || typeof seconds !== "number") return UNREADABLE;
  return (Math.floor(clock.now / 1000) - Math.floor(seconds)) * 1000;
}

function definedValue(
  v: DefinedValue | undefined,
  options: Options,
  clock: Clock,
  member?: unknown,
): Value {
  if (v === undefined || typeof v !== "object") return v;
  if (isList(v)) return definedList(v, options, clock, member);
  if (isOption(v)) return optionValue(v, options);
  if (isMember(v)) return memberValue(v, member);
  return secondsAgo(v, options, clock);
}

// A condition on a list operator takes a single value as a list of one.
function listed(operator: string, value: unknown): unknown {
  return LISTS.has(operator) && !missing(value) && !Array.isArray(value) ? [value] : value;
}

// A pattern that does not compile reads as empty.
function checked(operator: string, value: unknown): unknown {
  if (operator !== "matches" || typeof value !== "string") return value;
  try {
    new RegExp(value);
    return value;
  } catch {
    return "";
  }
}

function only<K extends string, V>(key: K, value: V | undefined): { [P in K]?: V } {
  return value === undefined ? {} : ({ [key]: value } as { [P in K]?: V });
}

function fieldOf(d: DefinedField, value: Value, ctx: Context): Read {
  if (value === UNREADABLE) return undefined;
  const read = checked(d.operator, listed(d.operator, value));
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

function negated(read: Read, negate: boolean | undefined): Read {
  if (!negate || read === undefined) return read;
  if (typeof read === "boolean") return !read;
  return { ...read, negate: !read.negate } as Condition;
}

function membersOf(listed: DefinedGroup["conditions"], options: Options, ctx: Context): Read[] {
  if (isList(listed)) return listed.map((x) => build(x as Definition, options, ctx));
  const stored = options[listed.option];
  const values = Array.isArray(stored) ? stored : [];
  if ("each" in listed) return values.map((member) => memberOf(listed.each, member, ctx));
  return values
    .filter((x): x is Condition => !!x && typeof x === "object")
    .map((x) => expandIn(x, { ...ctx, depth: ctx.depth + 1 }));
}

function groupOf(d: DefinedGroup, options: Options, ctx: Context): Read {
  const members = membersOf(d.conditions, options, ctx);
  if (members.includes(undefined)) return undefined;
  if (d.match === "weighted")
    return weightedOf(d, members as (Condition | boolean)[], options, ctx);
  const decisive = d.match === "any";
  if (members.includes(decisive)) return negated(decisive, d.negate);
  const trees = members.filter((m): m is Condition => typeof m !== "boolean");
  if (trees.length === 0) return negated(!decisive, d.negate);
  return negated({ match: d.match, conditions: trees }, d.negate);
}

function storedWeights(d: DefinedGroup, options: Options): unknown {
  const { weights } = d;
  if (!weights || Array.isArray(weights)) return weights;
  return options[(weights as { option: string }).option];
}

function weightAt(listed: unknown, i: number): number {
  const w = Array.isArray(listed) ? Number(listed[i] ?? 1) : 1;
  return Number.isFinite(w) ? w : 1;
}

const thresholdOf = (stated: unknown): number =>
  typeof stated === "number" && Number.isFinite(stated) ? stated : 1;

// A member that always passes lowers what the others must reach by its weight; one that always
// fails drops out.
function pending(members: (Condition | boolean)[], listed: unknown, threshold: number) {
  const conditions: Condition[] = [];
  const weights: number[] = [];
  let needed = threshold;
  members.forEach((m, i) => {
    if (m === true) needed -= weightAt(listed, i);
    else if (m !== false) {
      conditions.push(m);
      weights.push(weightAt(listed, i));
    }
  });
  return { conditions, weights, threshold: needed };
}

function weightedOf(
  d: DefinedGroup,
  members: (Condition | boolean)[],
  options: Options,
  ctx: Context,
): Read {
  const stated = definedValue(d.threshold, options, ctx.clock);
  if (stated === UNREADABLE) return undefined;
  const left = pending(members, storedWeights(d, options), thresholdOf(stated));
  if (left.conditions.length === 0) return negated(left.threshold <= 0, d.negate);
  return negated({ match: "weighted", ...left }, d.negate);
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
  const value = options[d.option];
  const branch = named(d, value) ?? otherwise(d, value) ?? d.otherwise;
  return branch ? build(branch, options, ctx) : true;
}

function build(d: Definition, options: Options, ctx: Context): Read {
  if (ctx.depth > MAX_DEPTH) return undefined;
  const next = { ...ctx, depth: ctx.depth + 1 };
  if ("match" in d) return groupOf(d, options, next);
  if ("field" in d) return fieldOf(d, definedValue(d.value, options, ctx.clock), ctx);
  if ("clock" in d) return clockOf(d, definedValue(d.value, options, ctx.clock));
  return choiceOf(d, options, next);
}

function expandGroup(c: ConditionGroup, ctx: Context): Condition {
  const next = { ...ctx, depth: ctx.depth + 1 };
  return { ...c, conditions: c.conditions.map((x) => asTree(expandIn(x, next))) };
}

function expandFilter(c: FilterCondition, ctx: Context): Condition | boolean {
  const definition = ctx.definitions.filters?.[c.filter];
  if (!definition || (ctx.joined && !definition.joined)) return c;
  const read = negated(build(definition.condition, c.options ?? {}, ctx), c.negate);
  // A stored option the definition cannot read leaves the condition as stored: an orphan.
  return read === undefined ? c : read;
}

function expandIn(c: Condition, ctx: Context): Condition | boolean {
  if (ctx.depth > MAX_DEPTH) return c;
  if (isGroup(c)) return expandGroup(c, ctx);
  return isFilter(c) ? expandFilter(c, ctx) : c;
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
  return asTree(expandIn(c, { definitions, clock, joined, depth: 0 }));
}

/** A static definition, such as a sort part's, as a condition. */
export function definitionCondition(d: Definition, clock: Clock): Condition | undefined {
  const read = build(d, {}, { definitions: {}, clock, joined: false, depth: 0 });
  return read === undefined ? undefined : asTree(read);
}
