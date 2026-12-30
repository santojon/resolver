// An engine of one's own: the built-in operators and the ones a caller describes, with every
// function that reads a condition reading them.
import { absentIn } from "./absent";
import { dependencies, holdsUntil, nextChange } from "./analysis";
import { checkDescriptors, checkExamplesHold, checkNames } from "./check-operators";
import { evaluate, passing } from "./conditions";
import { BUILT_INS } from "./descriptors";
import { definitionCondition, expandCondition } from "./definitions";
import type { Diagnostic } from "./diagnostic-types";
import { type Findings, findings, ordered } from "./diagnostics";
import { explain } from "./explain";
import { evaluateField } from "./fields";
import { type Table, tableOf, within } from "./operator-table";
import type { OperatorDescriptor } from "./operator-types";
import { scoreOf } from "./ranking";
import { resolve, resolveGradually } from "./resolve";
import type { FieldType } from "./snapshot-types";
import { sortIds } from "./sorting";
import { explainCondition } from "./truth-tree";
import { validateRequest } from "./validate";

/** One set of operators, with the functions that read conditions through them, each bound to those operators. */
export interface Engine {
  /** The names each field type offers, besides `isKnown` and `isUnknown`. */
  readonly operators: Readonly<Record<FieldType["kind"], readonly string[]>>;
  /** The built-in descriptors, then the registered ones. */
  readonly descriptors: readonly OperatorDescriptor[];
  /** Whether a condition holds for an item. */
  readonly evaluate: typeof evaluate;
  /** Whether a condition holds for one field's cell. */
  readonly evaluateField: typeof evaluateField;
  /** The ids of the items a condition holds for. */
  readonly passing: typeof passing;
  /** The ids a request picks from a snapshot. */
  readonly resolve: typeof resolve;
  /**
   * The ids a request picks from a snapshot, read a part at a time.
   *
   * @since 0.3.0
   */
  readonly resolveGradually: typeof resolveGradually;
  /** Every source, filter type and sort key a request names that nothing defines or holds. */
  readonly absentIn: typeof absentIn;
  /** The ids of a snapshot in the order a sort asks. */
  readonly sortIds: typeof sortIds;
  /** A condition with every filter condition read through the definition of its type. */
  readonly expandCondition: typeof expandCondition;
  /** The condition a definition stands for. */
  readonly definitionCondition: typeof definitionCondition;
  /** The findings a request has, none when it is sound. */
  readonly validateRequest: typeof validateRequest;
  /** The fields, provider orders, filter types, sort definitions and clock members a request
   *  reads. */
  readonly dependencies: typeof dependencies;
  /** The instant a condition's answer holds until. */
  readonly holdsUntil: typeof holdsUntil;
  /** The first start of a local hour at which a condition's answer for an item changes. */
  readonly nextChange: typeof nextChange;
  /** Whether a request includes an item, and what each step did with it. */
  readonly explain: typeof explain;
  /** The truth tree of a condition for one item. */
  readonly explainCondition: typeof explainCondition;
  /** The score of an item in a ranking. */
  readonly scoreOf: typeof scoreOf;
}

/** What an engine knows beside the built-in operators. */
export interface EngineOptions {
  /** The operators to know beside the built-in ones. */
  readonly operators?: readonly OperatorDescriptor[];
}

/** An engine, or the findings that kept one from being made. */
export interface EngineOutcome {
  /** Left out when a diagnostic was found. */
  readonly engine?: Engine;
  /** Why no engine was made; empty when one was. */
  readonly diagnostics: readonly Diagnostic[];
}

/** The built-in operators, grouped by the field types that offer them. */
export const OPERATOR_DESCRIPTORS: readonly OperatorDescriptor[] = BUILT_INS;

// Each part reads through the engine's operators, whoever asks for the next one.
function* partsWithin<T>(table: Table, parts: Generator<void, T, void>): Generator<void, T, void> {
  for (;;) {
    const next = within(table, () => parts.next());
    if (next.done) return next.value;
    yield;
  }
}

function bound<F extends (...args: never[]) => unknown>(table: Table, f: F): F {
  const call = f as unknown as (...args: unknown[]) => unknown;
  return ((...args: unknown[]) => within(table, () => call(...args))) as unknown as F;
}

// A copy the caller cannot change afterwards: an engine never changes.
const kept = (d: OperatorDescriptor): OperatorDescriptor =>
  Object.freeze({
    ...d,
    types: Object.freeze([...d.types]),
    examples: Object.freeze([...d.examples]),
    ...(d.clock ? { clock: Object.freeze([...d.clock]) } : {}),
  });

function engineOf(table: Table): Engine {
  return Object.freeze({
    operators: table.operators,
    descriptors: table.descriptors,
    evaluate: bound(table, evaluate),
    evaluateField: bound(table, evaluateField),
    passing: bound(table, passing),
    resolve: bound(table, resolve),
    resolveGradually: ((...args: Parameters<typeof resolveGradually>) =>
      partsWithin(table, resolveGradually(...args))) as typeof resolveGradually,
    absentIn: bound(table, absentIn),
    sortIds: bound(table, sortIds),
    expandCondition: bound(table, expandCondition),
    definitionCondition: bound(table, definitionCondition),
    validateRequest: bound(table, validateRequest),
    dependencies: bound(table, dependencies),
    holdsUntil: bound(table, holdsUntil),
    nextChange: bound(table, nextChange),
    explain: bound(table, explain),
    explainCondition: bound(table, explainCondition),
    scoreOf: bound(table, scoreOf),
  });
}

// The given descriptors, kept, once their shape and names are sound.
function checked(f: Findings, operators: unknown): OperatorDescriptor[] {
  checkDescriptors(f, operators);
  if (f.list.length) return [];
  const given = (operators as readonly OperatorDescriptor[]).map(kept);
  checkNames(f, given);
  return given;
}

/**
 * An engine that knows the built-in operators and the given ones, or, when a given one is not
 * shaped as a descriptor, takes a built-in name, repeats a name on a type or has an example its
 * test does not give, the findings and no engine. It never throws.
 */
export function createEngine(options: EngineOptions = {}): EngineOutcome {
  const f = findings();
  const given = checked(f, options.operators ?? []);
  const table = tableOf([...BUILT_INS, ...given]);
  if (f.list.length === 0) checkExamplesHold(f, given, table);
  return f.list.length ? { diagnostics: ordered(f) } : { engine: engineOf(table), diagnostics: [] };
}
