// The data an evaluation reads: ids, cells by field and item, field types, roles and the clock.
// Plain data only, so any caller can build it.

/** An item's id where a snapshot does not say otherwise; a snapshot of text ids is a
 *  `Snapshot<string>`. */
export type ItemId = number;
/** Either kind of id, for code that reads both. */
export type AnyId = number | string;
/** The name of a field, as a snapshot's types and cells hold it. */
export type FieldId = string;

/** What is known of a cell: `known` and `stale` carry a value; the other five say why none. */
export type CellState = "known" | "stale" | "unknown" | "loading" | "error" | "offline" | "absent";
/** A known value: a flag, a number, a text or a set's members; a day as a time or `YYYY-MM-DD`. */
export type FieldValue = boolean | number | string | readonly string[];

/** One field of one item. Only a known or stale cell carries a value. */
export interface Cell {
  /** How far the value can be trusted, or why there is none. */
  readonly state: CellState;
  /** Read only in a `known` or a `stale` cell. */
  readonly value?: FieldValue;
}

/** A field's type: its kind, with the values an `enum` declares and those a `set` may hold. */
export type FieldType =
  | { readonly kind: "boolean" | "number" | "percentage" | "duration" | "string" }
  | { readonly kind: "date" | "datetime" }
  | {
      readonly kind: "enum";
      /** The values, in the order a sort by the field keeps. */
      readonly values: readonly string[];
    }
  | {
      readonly kind: "set";
      /** The members the field may hold, when it states them. */
      readonly values?: readonly string[];
    };

/** The fields some of the engine's own rules read. A rule whose fields are not named is off. */
export interface Roles {
  /** The item's name, which the by-name rules compare. */
  readonly name?: FieldId;
  /** True for an item hidden in the library, which a `hidden` choice may leave out. */
  readonly hidden?: FieldId;
  /**
   * True for an item added by hand, which may repeat another: of the added items that share a
   * name and a group only the first stays, and one without a name is left out. Needs `name`.
   */
  readonly added?: FieldId;
  /** What tells added items of the same name apart, such as the program that opens them. */
  readonly group?: FieldId;
}

/** The data one evaluation reads, gathered before it starts. Its ids are finite numbers other than
 *  negative zero, or texts with a character, all of one kind. */
export interface Snapshot<Id extends number | string = number> {
  /** Every item in the library, in library order. */
  readonly items: readonly Id[];
  /** Each field's type. */
  readonly fields: Readonly<Record<FieldId, FieldType>>;
  /** The cells by field, then by item; an item with no cell there is not known. */
  readonly cells: ReadonlyMap<FieldId, ReadonlyMap<Id, Cell>>;
  /** The fields the engine's own rules read. */
  readonly roles?: Roles;
  /** True while some cell the request reads has not arrived. */
  readonly loading?: boolean;
}

/** The time conditions and seeded orders read; days are local at this offset from UTC. */
export interface Clock {
  /** Milliseconds since the epoch. */
  readonly now: number;
  /** Added to UTC to give local time; -180 three hours behind. */
  readonly offsetMinutes: number;
}

/** The fields and roles of the snapshots a request will read; a snapshot serves as one. */
export interface Schema {
  /** Each field's type. */
  readonly fields: Readonly<Record<FieldId, FieldType>>;
  /** The fields the engine's own rules read. */
  readonly roles?: Roles;
  /** The property that holds a record's id when a snapshot is built from records; `id`. */
  readonly id?: string;
}
