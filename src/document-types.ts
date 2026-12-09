// A snapshot built from records or read from its JSON form, and that form.
import type { Diagnostic } from "./diagnostic-types";
import type { CellState, FieldId, FieldType, FieldValue, Roles, Snapshot } from "./snapshot-types";

/** The parts of a snapshot built from records that its records do not give. */
export interface SnapshotOptions {
  /** Records of items the library does not hold, whose cells a provided source reads. */
  readonly outside?: readonly object[];
  /** Sets the snapshot's loading flag. */
  readonly loading?: boolean;
}

/** The snapshot, left out when a diagnostic is an error, and what was found. */
export interface SnapshotOutcome<Id extends number | string = number> {
  /** Left out when a diagnostic is an error. */
  readonly snapshot?: Snapshot<Id>;
  /** What was found, errors and warnings alike. */
  readonly diagnostics: readonly Diagnostic[];
}

/** A cell as written: a known value bare, any other cell with its state. */
export type EncodedCell = FieldValue | { readonly state: CellState; readonly value?: FieldValue };

/** An item in a snapshot's JSON form: its id and a cell for each field it has one in. */
export interface EncodedItem<Id extends number | string = number> {
  /** Identifies the item in its snapshot. */
  readonly id: Id;
  /** Its cells, by field. */
  readonly values: Readonly<Record<FieldId, EncodedCell>>;
}

/** A snapshot in its JSON form. */
export interface EncodedSnapshot<Id extends number | string = number> {
  /** Names the form. */
  readonly format: "snapshot";
  /** The form's version; another is refused. */
  readonly version: 1;
  /** Each field's type. */
  readonly fields: Readonly<Record<FieldId, FieldType>>;
  /** The fields the engine's own rules read. */
  readonly roles?: Roles;
  /** Written only when the snapshot's loading flag is set. */
  readonly loading?: true;
  /** The library, in library order. */
  readonly items: readonly EncodedItem<Id>[];
  /** Items the library does not hold, whose cells a provided source reads. */
  readonly outside?: readonly EncodedItem<Id>[];
}
