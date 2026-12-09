// An operator of field conditions as data: the types that offer it, the shape of its value, what it
// reads, and the test.
import type { ClockMember } from "./analysis-types";
import type { Truth } from "./condition-types";
import type { OperandShape } from "./operands";
import type { Clock, FieldType } from "./snapshot-types";

/** What a test reads besides the known value and the operand. */
export interface OperatorContext {
  /** The type of the field the condition tests. */
  readonly type: FieldType;
  /** The condition's flag, false when it states none. */
  readonly matchCase: boolean;
  /** The condition's flag, true when it states none. */
  readonly matchMarks: boolean;
  /** Text folded as the two flags ask. */
  readonly fold: (text: string) => string;
  /** The members of the clock the descriptor states, and none when it states none. */
  readonly clock?: Partial<Clock>;
}

/** A known value, an operand, and the answer a condition gives with them. */
export interface OperatorExample {
  /** The known value. */
  readonly have: unknown;
  /** The operand, left out for an operator that takes none. */
  readonly want?: unknown;
  /** The descriptor's first type unless stated. */
  readonly type?: FieldType;
  /** The condition's flag, false unless stated. */
  readonly matchCase?: boolean;
  /** The condition's flag, true unless stated. */
  readonly matchMarks?: boolean;
  /** The epoch at offset zero unless stated. */
  readonly clock?: Clock;
  /** The answer, before any negation. */
  readonly gives: boolean | "unknown";
}

/** Everything the engine knows about one operator on one group of field types. */
export interface OperatorDescriptor {
  /** What a condition writes as its operator. */
  readonly name: string;
  /** The field kinds that offer it. */
  readonly types: readonly FieldType["kind"][];
  /** The shape of the value it takes. */
  readonly operand: OperandShape;
  /** `value` unless stated. With `state` the test sees whether the cell is known. */
  readonly reads?: "value" | "state";
  /** The members of the request's clock the test reads. */
  readonly clock?: readonly ClockMember[];
  /** One sentence on what passes, for documentation and editors. */
  readonly summary: string;
  /** Answers the test must give, checked when an engine is made with the descriptor. */
  readonly examples: readonly OperatorExample[];
  /**
   * The answer for a known value that fits its type and an operand that fits its shape: true,
   * false, or undefined for unknown. It may take narrower arguments than these, since the engine
   * calls it only with values that fit.
   */
  readonly test: (have: never, want: never, context: OperatorContext) => Truth;
}
