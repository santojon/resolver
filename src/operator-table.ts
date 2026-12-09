// The operators the readings of conditions look up: those of the engine whose function is running,
// or the built-in ones.
import type { ClockMember } from "./analysis-types";
import { BUILT_INS } from "./descriptors";
import type { OperatorDescriptor } from "./operator-types";
import type { FieldType } from "./snapshot-types";

type Kind = FieldType["kind"];

/** The kinds in the order `OPERATORS` lists them. */
const KINDS: readonly Kind[] = [
  "boolean",
  "number",
  "percentage",
  "duration",
  "enum",
  "string",
  "date",
  "datetime",
  "set",
];
const LISTS = new Set(["numberList", "textList", "memberList"]);

export interface Table {
  readonly descriptors: readonly OperatorDescriptor[];
  /** The names each kind offers, besides those that read the state. */
  readonly operators: Readonly<Record<Kind, readonly string[]>>;
  /** Every descriptor by kind and name, those that read the state among them. */
  readonly byKind: ReadonlyMap<string, ReadonlyMap<string, OperatorDescriptor>>;
  /** The operators that read whether a cell is known, on any field. */
  readonly state: ReadonlyMap<string, OperatorDescriptor>;
  /** The names that take a list on some type, which a definition gives one value to as a list. */
  readonly listed: ReadonlySet<string>;
  /** The names that read `now` on some type. */
  readonly now: ReadonlySet<string>;
}

const readsState = (d: OperatorDescriptor) => d.reads === "state";

function byKindOf(descriptors: readonly OperatorDescriptor[]) {
  const out = new Map(KINDS.map((kind) => [kind as string, new Map<string, OperatorDescriptor>()]));
  for (const d of descriptors) for (const kind of d.types) out.get(kind)?.set(d.name, d);
  return out;
}

// The names a kind offers, besides those that read the state.
const offered = (descriptors: readonly OperatorDescriptor[], kind: Kind) =>
  descriptors.filter((d) => !readsState(d) && d.types.includes(kind)).map((d) => d.name);

const namesWhere = (descriptors: readonly OperatorDescriptor[], test: typeof readsState) =>
  new Set(descriptors.filter(test).map((d) => d.name));

export function tableOf(descriptors: readonly OperatorDescriptor[]): Table {
  const byKind = byKindOf(descriptors);
  const operators = {} as Record<Kind, readonly string[]>;
  for (const kind of KINDS) operators[kind] = Object.freeze(offered(descriptors, kind));
  return {
    descriptors: Object.freeze([...descriptors]),
    operators: Object.freeze(operators),
    byKind,
    state: new Map(descriptors.filter(readsState).map((d) => [d.name, d])),
    listed: namesWhere(descriptors, (d) => LISTS.has(d.operand)),
    now: namesWhere(descriptors, (d) => d.clock?.includes("now") === true),
  };
}

/** The table of the built-in descriptors. */
export const BUILT_IN = tableOf(BUILT_INS);

// An engine's functions run to the end before they return, so the operators they read are set for
// the length of one call rather than passed down through every reading.
let current = BUILT_IN;

/** Runs a reading with the operators of a table, and puts back the ones before after it. */
export function within<T>(table: Table, run: () => T): T {
  const outer = current;
  current = table;
  try {
    return run();
  } finally {
    current = outer;
  }
}

/** The operators of the reading that is running. */
export const inUse = (): Table => current;

/** The descriptor of an operator on a field of this type, when the type offers it. */
export function descriptorOf(
  type: FieldType | undefined,
  operator: string,
): OperatorDescriptor | undefined {
  return type === undefined ? undefined : current.byKind.get(type.kind)?.get(operator);
}

/** The clock members a descriptor states. */
export const clockOf = (d: OperatorDescriptor | undefined): readonly ClockMember[] =>
  d?.clock ?? [];
