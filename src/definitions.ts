// Reading a filter condition through the definition of its type: the stored options give the
// values, choices pick a branch, and the result is a tree of field conditions and groups. Sort
// definitions are read the same way, with no options.
import { isFilter, isGroup, MAX_DEPTH } from "./conditions";
import type {
  ClockCondition,
  Clock,
  Condition,
  DefinedChoice,
  DefinedClock,
  DefinedField,
  DefinedGroup,
  DefinedValue,
  Definition,
  Definitions,
  FieldCondition,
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

function optionValue(v: OptionValue, options: Options): Value {
  let value = options[v.option];
  if (missing(value)) {
    if (v.default === undefined) return UNREADABLE;
    value = v.default;
  } else if (v.default !== undefined) value = sameKind(value, v.default);
  if (v.map) {
    const table = v.map;
    const through = (x: unknown) =>
      Object.hasOwn(table, String(x)) ? table[String(x)] : UNREADABLE;
    value = Array.isArray(value) ? value.map(through) : through(value);
    if (value === UNREADABLE || (Array.isArray(value) && value.includes(UNREADABLE)))
      return UNREADABLE;
  }
  if (v.times !== undefined) {
    const n = Number(value);
    if (!Number.isFinite(n) || typeof value === "boolean") return UNREADABLE;
    value = n * v.times;
  }
  return value;
}

// A member property that is missing reads as unreadable too, and its member then fails.
function memberValue(v: MemberValue, member: unknown): Value {
  const value = isRecord(member) ? member[v.member] : undefined;
  return missing(value) ? UNREADABLE : value;
}

function definedValue(
  v: DefinedValue | undefined,
  options: Options,
  clock: Clock,
  member?: unknown,
): Value {
  if (v === undefined || typeof v !== "object") return v;
  if (isList(v)) {
    if (!v.some(isRecord)) return v;
    const read = v.map((x) => definedValue(x as DefinedValue, options, clock, member));
    return read.includes(UNREADABLE) ? UNREADABLE : read;
  }
  if (isOption(v)) return optionValue(v, options);
  if (isMember(v)) return memberValue(v, member);
  const seconds =
    typeof v.secondsAgo === "number" ? v.secondsAgo : optionValue(v.secondsAgo, options);
  if (seconds === UNREADABLE || typeof seconds !== "number") return UNREADABLE;
  return (Math.floor(clock.now / 1000) - Math.floor(seconds)) * 1000;
}

function fieldOf(d: DefinedField, value: Value, ctx: Context): Read {
  if (value === UNREADABLE) return undefined;
  let read = value;
  if (LISTS.has(d.operator) && !missing(read) && !Array.isArray(read)) read = [read];
  if (d.operator === "matches" && typeof read === "string") {
    try {
      new RegExp(read);
    } catch {
      read = "";
    }
  }
  const { value: _value, unknownAs, ifUnknown, ...rest } = d;
  const out: FieldCondition = {
    ...rest,
    ...(read === undefined ? {} : { value: read }),
    ...(ctx.joined || unknownAs === undefined ? {} : { unknownAs }),
    ...(ctx.joined || ifUnknown === undefined ? {} : { ifUnknown }),
  };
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

function groupOf(d: DefinedGroup, options: Options, ctx: Context): Read {
  let members: Read[];
  const listed = d.conditions;
  if (isList(listed)) members = listed.map((x) => build(x as Definition, options, ctx));
  else if ("each" in listed) {
    const stored = options[listed.option];
    members = (Array.isArray(stored) ? stored : []).map((member) =>
      memberOf(listed.each, member, ctx),
    );
  } else {
    const stored = options[listed.option];
    members = (Array.isArray(stored) ? stored : [])
      .filter((x): x is Condition => !!x && typeof x === "object")
      .map((x) => expandIn(x, { ...ctx, depth: ctx.depth + 1 }));
  }
  if (members.includes(undefined)) return undefined;
  if (d.match === "weighted")
    return weightedOf(d, members as (Condition | boolean)[], options, ctx);
  const decisive = d.match === "any";
  if (members.includes(decisive)) return negated(decisive, d.negate);
  const trees = members.filter((m): m is Condition => typeof m !== "boolean");
  if (trees.length === 0) return negated(!decisive, d.negate);
  return negated({ match: d.match, conditions: trees }, d.negate);
}

// A member that always passes adds its weight to what the others must reach; one that always
// fails drops out.
function weightedOf(
  d: DefinedGroup,
  members: (Condition | boolean)[],
  options: Options,
  ctx: Context,
): Read {
  const listed = Array.isArray(d.weights)
    ? d.weights
    : d.weights
      ? options[(d.weights as { option: string }).option]
      : undefined;
  const weightAt = (i: number) => {
    const w = Array.isArray(listed) ? Number(listed[i] ?? 1) : 1;
    return Number.isFinite(w) ? w : 1;
  };
  const stated = definedValue(d.threshold, options, ctx.clock);
  if (stated === UNREADABLE) return undefined;
  let threshold = typeof stated === "number" && Number.isFinite(stated) ? stated : 1;
  const conditions: Condition[] = [];
  const weights: number[] = [];
  members.forEach((m, i) => {
    if (m === true) threshold -= weightAt(i);
    else if (m !== false) {
      conditions.push(m);
      weights.push(weightAt(i));
    }
  });
  if (conditions.length === 0) return negated(threshold <= 0, d.negate);
  return negated({ match: "weighted", conditions, weights, threshold }, d.negate);
}

function choiceOf(d: DefinedChoice, options: Options, ctx: Context): Read {
  const value = options[d.option];
  const named =
    !missing(value) && typeof value !== "object" && d.cases && Object.hasOwn(d.cases, String(value))
      ? d.cases[String(value)]
      : undefined;
  const branch =
    named ?? (missing(value) ? d.ifMissing : empty(value) ? d.ifEmpty : undefined) ?? d.otherwise;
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

function expandIn(c: Condition, ctx: Context): Condition | boolean {
  if (ctx.depth > MAX_DEPTH) return c;
  if (isGroup(c)) {
    const next = { ...ctx, depth: ctx.depth + 1 };
    return { ...c, conditions: c.conditions.map((x) => asTree(expandIn(x, next))) };
  }
  if (!isFilter(c)) return c;
  const definition = ctx.definitions.filters?.[c.filter];
  if (!definition || (ctx.joined && !definition.joined)) return c;
  const read = negated(build(definition.condition, c.options ?? {}, ctx), c.negate);
  // A stored option the definition cannot read leaves the condition as stored: an orphan.
  return read === undefined ? c : read;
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
