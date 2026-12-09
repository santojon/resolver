import type { Definitions, FieldType, ItemId, Request, Snapshot, Source } from "../src";
import { FAMILIES, type Family } from "./families";
import { noon, type Row, snapshotOf } from "./snapshot";

// Invented filter types and sort keys, defined as a provider would define them.
export const invented: Definitions = {
  filters: {
    shortGame: {
      condition: {
        field: "item.playtime",
        operator: "lessThanOrEqual",
        value: { option: "hours", default: 2, times: 60 },
        unknownAs: 0,
      },
    },
    tagged: {
      condition: {
        option: "tags",
        ifMissing: { match: "all", conditions: [] },
        ifEmpty: { match: "all", conditions: [] },
        otherwise: {
          field: "item.genres",
          operator: "hasAnyOf",
          value: { option: "tags" },
          ifUnknown: false,
        },
      },
      joined: true,
    },
    catalogOnly: {
      condition: { field: "item.added", operator: "equals", value: false, unknownAs: false },
    },
    shared: {
      condition: {
        match: "weighted",
        conditions: { option: "conditions" },
        weights: { option: "weights" },
        threshold: { option: "threshold", default: 1 },
      },
    },
    either: { condition: { match: "any", conditions: { option: "conditions" } } },
    neither: { condition: { match: "any", conditions: { option: "conditions" }, negate: true } },
  },
  sorts: {
    byName: { parts: [{ field: "item.name", unknownAs: "" }] },
    longest: { parts: [{ field: "item.playtime", descending: true, unknownAs: 0 }] },
  },
};
export const byName = { keys: "byName" };

const roles = {
  name: "item.name",
  hidden: "item.hidden",
  added: "item.added",
  group: "item.group",
};

/** A snapshot over the `item.*` fields, with the four roles named. */
export function world(rows: Record<ItemId, Row>, fields: Record<string, FieldType> = {}): Snapshot {
  const types: Record<string, FieldType> = {
    "item.name": { kind: "string" },
    "item.added": { kind: "boolean" },
    "item.hidden": { kind: "boolean" },
    "item.group": { kind: "string" },
    "item.playtime": { kind: "duration" },
    ...fields,
  };
  return snapshotOf(types, rows, roles);
}

export const names = (...pairs: [ItemId, string][]) =>
  world(Object.fromEntries(pairs.map(([id, name]) => [id, { "item.name": name }])));

export const listOf = (items: ItemId[], family: Family = "stock"): Source => ({
  kind: "provided",
  id: `l${items.join("-")}`,
  family,
  items,
});

/** A request that reads the invented definitions and the test families, and orders by name where
 *  a source asks. */
export const requestFor = (source: Source, extra: Partial<Request> = {}): Request => ({
  source,
  limit: 20,
  viewId: "s",
  seed: 7,
  clock: noon,
  definitions: invented,
  families: FAMILIES,
  nameSort: byName,
  ...extra,
});
