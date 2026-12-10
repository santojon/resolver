// Functions that build the engine's own data: what each returns is what a caller would write by
// hand, with no member the caller did not state. They check nothing and change nothing given.
import type { Authoring, ReversedKey, WeightedMember } from "./authoring-types";
import type { Condition, ConditionGroup } from "./condition-types";
import type { Preference } from "./ranking-types";
import type { Request } from "./request-types";
import type { AnyId, Schema } from "./snapshot-types";
import type { CompositeChild, CompositeSource, Source } from "./source-types";

type Members = Readonly<Record<string, unknown>>;

// The members given a value, or nothing for options with none.
function stated(members: object | undefined): Members {
  const kept = Object.entries(members ?? {}).filter(([, value]) => value !== undefined);
  return Object.fromEntries(kept);
}

const optionsOf = (options: object | undefined): Members => {
  const kept = stated(options);
  return Object.keys(kept).length > 0 ? { options: kept } : {};
};

const NO_OPERAND = new Set(["isKnown", "isUnknown", "isEmpty"]);

function field(name: string, operator: string, ...rest: unknown[]) {
  const [value, flags] = NO_OPERAND.has(operator) ? [undefined, rest[0]] : rest;
  return { field: name, operator, ...stated({ value }), ...stated(flags as object) };
}

const group = (match: ConditionGroup["match"], conditions: Condition[], extra: object = {}) => ({
  match,
  conditions,
  ...stated(extra),
});

const isPair = (member: WeightedMember): member is readonly [Condition, number] =>
  Array.isArray(member);

function weighted(threshold: number, ...members: WeightedMember[]) {
  const conditions = members.map((m) => (isPair(m) ? m[0] : m));
  const weights = members.some(isPair) ? members.map((m) => (isPair(m) ? m[1] : 1)) : undefined;
  return group("weighted", conditions, { weights, threshold });
}

const count = (
  { atLeast, atMost }: Pick<ConditionGroup, "atLeast" | "atMost">,
  ...conditions: Condition[]
) => group("count", conditions, { atLeast, atMost });

function not<C extends Condition>(condition: C): C {
  const { negate, ...rest } = condition;
  return (negate ? rest : { ...rest, negate: true }) as C;
}

const isReversed = (key: string | ReversedKey): key is ReversedKey => typeof key !== "string";

function sort(...keys: (string | ReversedKey)[]) {
  const names = keys.map((key) => (isReversed(key) ? key.reversed : key));
  const reverse = keys.map(isReversed);
  const one = names.length === 1;
  const reversed = reverse.includes(true) ? (one ? true : reverse) : undefined;
  return { keys: one ? names[0] : names, ...stated({ reverse: reversed }) };
}

const childOf = <Id extends number | string>(child: Source<Id> | CompositeChild<Id>) =>
  "kind" in child ? { source: child } : child;

const composite =
  (combine: CompositeSource["combine"]) =>
  <Id extends number | string>(
    children: readonly (Source<Id> | CompositeChild<Id>)[],
    options?: object,
  ) => ({ kind: "composite", combine, children: children.map(childOf), ...stated(options) });

const SETTERS = [
  "source",
  "limit",
  "sort",
  "manualOrder",
  "manualBase",
  "pinned",
  "hidden",
  "dedupeByName",
  "unnamedPrefix",
  "seed",
  "clock",
  "orders",
  "definitions",
  "families",
  "nameSort",
  "collation",
  "bounded",
  "rankings",
] as const satisfies readonly (keyof Request<AnyId>)[];

// A builder holds the members set so far and nothing else; a setter gives a new one.
function builder(members: Members): object {
  const setter = (key: string) => (value: unknown) => builder({ ...members, [key]: value });
  return Object.freeze({
    ...Object.fromEntries(SETTERS.map((key) => [key, setter(key)])),
    request: () => stated(members),
  });
}

const AUTHORING = Object.freeze({
  field,
  clock: (part: string, operator: string, value: unknown) => ({ clock: part, operator, value }),
  filter: (type: string, options?: object) => ({ filter: type, ...optionsOf(options) }),
  all: (...conditions: Condition[]) => group("all", conditions),
  any: (...conditions: Condition[]) => group("any", conditions),
  weighted,
  count,
  none: (...conditions: Condition[]) => group("any", conditions, { negate: true }),
  notAll: (...conditions: Condition[]) => group("all", conditions, { negate: true }),
  exactly: (k: number, ...conditions: Condition[]) =>
    count({ atLeast: k, atMost: k }, ...conditions),
  atLeast: (k: number, ...conditions: Condition[]) => count({ atLeast: k }, ...conditions),
  atMost: (k: number, ...conditions: Condition[]) => count({ atMost: k }, ...conditions),
  majority: (...conditions: Condition[]) =>
    count({ atLeast: Math.floor(conditions.length / 2) + 1 }, ...conditions),
  not,
  requirements: (roles: object) => stated(roles),
  prefer: (condition: Condition, weight?: number) => ({ condition, ...stated({ weight }) }),
  ranking: (...preferred: Preference[]) => ({ preferred }),
  sort,
  reversed: (key: string): ReversedKey => ({ reversed: key }),
  library: (condition?: Condition, options?: object) => ({
    kind: "filter",
    ...stated({ condition }),
    ...stated(options),
  }),
  provided: (id: string, items?: readonly unknown[], options?: object) => ({
    kind: "provided",
    id,
    ...stated({ items }),
    ...stated(options),
  }),
  union: composite("union"),
  intersection: composite("intersection"),
  pick: (source: unknown, options: object) => ({ source, ...stated(options) }),
  request: (members: object) => stated(members),
  view: (id: string) => builder({ viewId: id }),
});

/**
 * Functions that build conditions, sorts, sources and requests, typed by the schema's fields when
 * the compiler knows them. The schema is not read at run time.
 *
 * @example
 * ```ts
 * const q = authoring({ fields: { title: { kind: "string" }, pages: { kind: "number" } } } as const);
 * const request = q.request({
 *   source: q.library(q.field("pages", "lessThan", 500)),
 *   sort: q.sort("title"),
 *   limit: 20,
 *   viewId: "short-reads",
 *   seed: 1,
 *   clock: { now: Date.now(), offsetMinutes: 0 },
 * });
 * ```
 */
export function authoring<const S extends Schema = Schema>(schema?: S): Authoring<S>;
export function authoring(): Authoring {
  // The functions are written over plain values; the types above say what each accepts.
  return AUTHORING as unknown as Authoring;
}
