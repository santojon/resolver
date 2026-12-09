// What a request reads, and how long a condition's answer holds as time passes.
import type { Clock, FieldId } from "./snapshot-types";

/** A member of the clock a request reads: the time, the offset, or both. */
export type ClockMember = keyof Clock;

/** What a request reads, each list in code-unit order and naming a thing once. */
export interface Dependencies {
  /** The fields its conditions test and its sorts read, and the fields of the roles its rules read. */
  readonly fields: readonly FieldId[];
  /** The sort keys that only a provider's order can hold, whether or not the request carries one. */
  readonly orders: readonly string[];
  /** Every filter type a condition names, held or not. */
  readonly filters: readonly string[];
  /** Every sort key a sort definition holds. */
  readonly sorts: readonly string[];
  /** The members of the clock its conditions and orders read. */
  readonly clock: readonly ClockMember[];
}

/**
 * How long an answer holds: always; until `at`, the first start of a local hour at which it
 * differs; or at least until `at`, the last one compared.
 */
export type Hold =
  | { readonly kind: "always" }
  | { readonly kind: "changes"; readonly at: number }
  | { readonly kind: "horizon"; readonly at: number };
