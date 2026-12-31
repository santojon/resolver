// Snapshots built from records, written in their JSON form and read back from it.
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  type Cell,
  type Diagnostic,
  decodeSnapshot,
  encodeSnapshot,
  type FieldType,
  resolve,
  type Snapshot,
  snapshotFrom,
  validateRequest,
  validateSnapshot,
} from "../src";

type AnyId = number | string;
type Members = Record<string, unknown>;

const fields: Record<string, FieldType> = {
  title: { kind: "string" },
  pages: { kind: "number" },
  read: { kind: "boolean" },
  tags: { kind: "set" },
};
const schema = { fields, roles: { name: "title" } };
const clock = { now: 0, offsetMinutes: 0 };
const STATES = ["known", "stale", "unknown", "loading", "error", "offline", "absent"] as const;

const pairs = (list: readonly Diagnostic[]) => list.map((d) => [d.code, d.path]);
const codes = (list: readonly Diagnostic[]) => list.map((d) => d.code);
const cellAt = (s: Snapshot<AnyId> | undefined, field: string, id: AnyId) =>
  s?.cells.get(field)?.get(id);

function frozen<T>(value: T): T {
  if (value !== null && typeof value === "object") {
    for (const member of Object.values(value)) frozen(member);
    Object.freeze(value);
  }
  return value;
}

// Every cell as a field, an id and the cell, in one order, for comparing snapshots built apart.
function cellsOf(s: Snapshot<AnyId> | undefined): [string, AnyId, Cell][] {
  const all = [...(s?.cells ?? [])].flatMap(([field, column]) =>
    [...column].map(([id, cell]): [string, AnyId, Cell] => [field, id, cell]),
  );
  return all.sort((a, b) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1));
}

const roundTrip = (s: Snapshot<AnyId>) =>
  decodeSnapshot<AnyId>(JSON.parse(JSON.stringify(encodeSnapshot(s))));

describe("the schema", () => {
  it("takes a snapshot wherever a schema is asked", () => {
    const made = snapshotFrom([{ id: 1, title: "bay" }], schema).snapshot as Snapshot;
    const built = snapshotFrom([{ id: 2, title: "cove" }], made);
    expect(built.snapshot?.fields).toBe(fields);
    expect(built.snapshot?.roles).toEqual({ name: "title" });
    const request = { source: { kind: "filter" }, limit: 5, viewId: "v", seed: 1, clock };
    expect(validateRequest({ ...request, sort: { keys: "title" } }, made)).toEqual([]);
    expect(codes(validateRequest({ ...request, sort: { keys: "plot" } }, made))).toEqual([
      "sort.key.unheld",
    ]);
  });

  it("reads the ids from id when the schema names its property by no text", () => {
    const built = snapshotFrom([{ id: 1 }], { ...schema, id: 3 } as never);
    expect(pairs(built.diagnostics)).toEqual([["shape", ["id"]]]);
  });

  it("reads the ids from the property it names, else from id", () => {
    const keyed = snapshotFrom([{ key: 7 }, { key: 3 }, { key: 5 }], { ...schema, id: "key" });
    const plain = snapshotFrom([{ id: 7 }, { id: 3 }, { id: 5 }], schema);
    for (const built of [keyed, plain]) {
      expect(built.snapshot?.items).toEqual([7, 3, 5]);
      expect(built.snapshot?.fields).toBe(fields);
      expect(built.diagnostics).toEqual([]);
    }
  });
});

describe("a snapshot from records", () => {
  it("makes a known cell of a plain value and the cell as given of a record with a state", () => {
    const stated = STATES.flatMap((state, i) => [
      { id: 10 + i, pages: { state } },
      { id: 20 + i, pages: { state, value: i } },
    ]);
    const records = [
      { id: 1, read: true, pages: 3, title: "bay", tags: ["a"] },
      ...stated,
      { id: 2, title: null, pages: undefined },
    ];
    const s = snapshotFrom(records, schema).snapshot;
    expect(cellAt(s, "read", 1)).toEqual({ state: "known", value: true });
    expect(cellAt(s, "pages", 1)).toEqual({ state: "known", value: 3 });
    expect(cellAt(s, "title", 1)).toEqual({ state: "known", value: "bay" });
    expect(cellAt(s, "tags", 1)).toEqual({ state: "known", value: ["a"] });
    STATES.forEach((state, i) => {
      expect(cellAt(s, "pages", 10 + i)).toEqual({ state });
      expect(cellAt(s, "pages", 20 + i)).toEqual({ state, value: i });
    });
    expect([cellAt(s, "title", 2), cellAt(s, "pages", 2), cellAt(s, "read", 2)]).toEqual([
      undefined,
      undefined,
      undefined,
    ]);
  });

  it("reads only the record's own properties the schema names", () => {
    const inherited = Object.assign(Object.create({ title: "lent" }), { id: 2 });
    const records = [{ id: 1, plot: "long", title: "bay" }, inherited];
    const s = snapshotFrom(records, schema).snapshot;
    expect([...(s?.cells.keys() ?? [])]).toEqual(["title"]);
    expect(cellAt(s, "title", 2)).toBeUndefined();
    const named = snapshotFrom([{ id: 4 }], { fields: { id: { kind: "number" } } }).snapshot;
    expect(cellAt(named, "id", 4)).toEqual({ state: "known", value: 4 });
  });

  it("converts nothing, and reports what cannot be read at the record", () => {
    const records = [
      { id: 1, title: 12, pages: "300" },
      { id: 2, title: new Date(0), pages: { value: 3 } },
    ];
    const built = snapshotFrom(records, schema);
    expect(built.snapshot).toBeUndefined();
    expect(built.diagnostics).toEqual([
      { code: "cell.value.unfit", severity: "warning", path: [0, "pages"], found: "text" },
      { code: "cell.value.unfit", severity: "warning", path: [0, "title"], found: "number" },
      {
        code: "shape",
        severity: "error",
        path: [1, "pages", "state"],
        expected: "text",
        found: "missing",
      },
      { code: "shape", severity: "error", path: [1, "title"], expected: "record", found: "other" },
    ]);
    const kept = snapshotFrom([records[0] as Members], schema).snapshot;
    expect(cellAt(kept, "title", 1)).toEqual({ state: "known", value: 12 });
    expect(cellAt(kept, "pages", 1)).toEqual({ state: "known", value: "300" });
  });

  it("builds the cells of outside records and sets the loading flag", () => {
    const records = [
      { id: 1, title: "bay" },
      { id: 2, pages: 3 },
    ];
    const outside = [
      { id: 8, title: "far" },
      { id: 9, read: false },
    ];
    const s = snapshotFrom(records, schema, { outside, loading: true }).snapshot;
    expect(s?.items).toEqual([1, 2]);
    expect(new Set(cellsOf(s).map(([, id]) => id))).toEqual(new Set([1, 2, 8, 9]));
    expect(s?.loading).toBe(true);
    expect(snapshotFrom(records, schema).snapshot).not.toHaveProperty("loading");
  });

  it("reports each id that cannot be one, by its path", () => {
    const records = [{ id: 1 }, { id: Number.NaN }, { id: -0 }, { id: "" }, { id: true }];
    const built = snapshotFrom([...records, { id: "b" }, { id: 4 }], schema, {
      outside: [{ id: 4 }],
    });
    expect(built.snapshot).toBeUndefined();
    expect(pairs(built.diagnostics)).toEqual([
      ["id.invalid", [1, "id"]],
      ["id.invalid", [2, "id"]],
      ["id.invalid", [3, "id"]],
      ["id.invalid", [4, "id"]],
      ["id.mixed", [5, "id"]],
      ["id.duplicate", ["outside", 0, "id"]],
    ]);
  });

  it("builds the snapshot beside a warning", () => {
    const built = snapshotFrom([{ id: 1, pages: "many" }], schema);
    expect(built.snapshot?.items).toEqual([1]);
    expect(codes(built.diagnostics)).toEqual(["cell.value.unfit"]);
  });

  it.each([
    ["null", null, schema],
    ["a text", "records", schema],
    ["records that are numbers", [1, 2], schema],
    ["a schema without fields", [{ id: 1 }], {}],
    ["no schema", [{ id: 1 }], null],
  ])("answers %s without throwing or writing", (_title, records, given) => {
    const built = snapshotFrom(frozen(records) as never, frozen(given) as never, frozen({}));
    expect(built.snapshot).toBeUndefined();
    expect(built.diagnostics.length).toBeGreaterThan(0);
  });

  it("never throws or writes, whatever it is given", () => {
    fc.assert(
      fc.property(fc.anything(), fc.anything(), fc.anything(), (records, given, options) => {
        const built = snapshotFrom(
          frozen(records) as never,
          frozen(given) as never,
          frozen(options) as never,
        );
        expect(Array.isArray(built.diagnostics)).toBe(true);
      }),
    );
  });
});

const fitting: Record<string, fc.Arbitrary<unknown>> = {
  title: fc.string(),
  pages: fc.integer(),
  read: fc.boolean(),
  tags: fc.array(fc.string(), { maxLength: 2 }),
};
const anyValue = fc.oneof(fc.string(), fc.integer(), fc.boolean(), fc.constant(["x"]));
const recordOf = (id: AnyId) =>
  fc
    .record(
      Object.fromEntries(
        Object.keys(fields).map((field) => [field, fc.oneof(fitting[field] ?? anyValue, anyValue)]),
      ),
      { requiredKeys: [] },
    )
    .map((values) => ({ ...values, id }));
const records = fc
  .uniqueArray(fc.integer({ min: 1, max: 30 }), { maxLength: 6 })
  .chain((ids) => fc.tuple(...ids.map(recordOf)));

// A warning as a field, an id and its code: snapshotFrom places it at the record, validation at
// the cell.
const fromRecords = (d: Diagnostic, rows: readonly Members[]) =>
  [d.path[1], rows[d.path[0] as number]?.id, d.code].join();
const fromCells = (d: Diagnostic) => [d.path[1], d.path[2], d.code].join();

describe("a snapshot built from records, validated", () => {
  it("has no error, and the warnings it was built with", () => {
    fc.assert(
      fc.property(records, (rows) => {
        const built = snapshotFrom(rows, schema);
        const found = validateSnapshot(built.snapshot);
        expect(found.filter((d) => d.severity === "error")).toEqual([]);
        expect(found.map(fromCells).sort()).toEqual(
          built.diagnostics.map((d) => fromRecords(d, rows)).sort(),
        );
      }),
    );
  });

  it("is read as the same snapshot written by hand", () => {
    const rows = [
      { id: 3, title: "cove", pages: 90 },
      { id: 1, title: "bay", pages: { state: "loading" } },
    ];
    const hand: Snapshot = {
      items: [3, 1],
      fields,
      roles: { name: "title" },
      cells: new Map([
        [
          "title",
          new Map<number, Cell>([
            [3, { state: "known", value: "cove" }],
            [1, { state: "known", value: "bay" }],
          ]),
        ],
        [
          "pages",
          new Map<number, Cell>([
            [3, { state: "known", value: 90 }],
            [1, { state: "loading" }],
          ]),
        ],
      ]),
    };
    const built = snapshotFrom(rows, schema).snapshot as Snapshot;
    for (const sort of [{ keys: "title" }, { keys: "pages" }]) {
      const request = {
        source: { kind: "filter" as const },
        limit: 5,
        viewId: "v",
        seed: 1,
        clock,
        sort,
      };
      expect(resolve(request, built)).toEqual(resolve(request, hand));
    }
  });
});

const library = (items: AnyId[], cells: [string, AnyId, Cell][], extra: Members = {}) =>
  ({
    items,
    fields,
    cells: cells.reduce((all, [field, id, cell]) => {
      const column = all.get(field) ?? new Map<AnyId, Cell>();
      return all.set(field, column.set(id, cell));
    }, new Map<string, Map<AnyId, Cell>>()),
    ...extra,
  }) as Snapshot<AnyId>;

const known = (value: unknown) => ({ state: "known", value }) as Cell;

describe("the JSON form", () => {
  it("writes its members in order, each only where it applies", () => {
    const full = library([1], [["title", 4, known("far")]], {
      roles: { name: "title" },
      loading: true,
    });
    expect(Object.keys(encodeSnapshot(full))).toEqual([
      "format",
      "version",
      "fields",
      "roles",
      "loading",
      "items",
      "outside",
    ]);
    const bare = library([1], [["title", 1, known("bay")]], { roles: {} });
    expect(Object.keys(encodeSnapshot(bare))).toEqual(["format", "version", "fields", "items"]);
    expect(encodeSnapshot(bare)).toMatchObject({ format: "snapshot", version: 1 });
  });

  it("lists the library in order and the outside ids ascending", () => {
    const numbers = library(
      [5, 1, 3],
      [9, 10, 2].map((id): [string, AnyId, Cell] => ["read", id, known(true)]),
    );
    const encoded = encodeSnapshot(numbers);
    expect(encoded.items.map((item) => item.id)).toEqual([5, 1, 3]);
    expect(encoded.outside?.map((item) => item.id)).toEqual([2, 9, 10]);
    const texts = library(
      ["c"],
      ["b", "B", "a"].map((id): [string, AnyId, Cell] => ["read", id, known(true)]),
    );
    expect(encodeSnapshot(texts).outside?.map((item) => item.id)).toEqual(["B", "a", "b"]);
  });

  it("writes a known value bare, any other cell with its state, and every cell", () => {
    const stated = STATES.flatMap((state, i): [string, AnyId, Cell][] => [
      ["pages", 10 + i, { state } as Cell],
      ["pages", 20 + i, { state, value: i } as Cell],
    ]);
    const s = library([1, 2], [["title", 1, known("bay")], ["plot", 1, known("long")], ...stated]);
    const values = (id: AnyId) =>
      [...encodeSnapshot(s).items, ...(encodeSnapshot(s).outside ?? [])].find((r) => r.id === id)
        ?.values;
    expect(values(1)).toEqual({ title: "bay", plot: "long" });
    expect(values(2)).toEqual({});
    STATES.forEach((state, i) => {
      expect(values(10 + i)).toEqual({ pages: { state } });
      expect(values(20 + i)).toEqual({ pages: state === "known" ? i : { state, value: i } });
    });
  });

  it("gives equal text for equal snapshots, whatever order their cells were filled in", () => {
    const cells: [string, AnyId, Cell][] = [
      ["plot", 1, known("a")],
      ["read", 2, known(true)],
      ["title", 1, known("bay")],
      ["zone", 2, known("b")],
      ["title", 2, known("cove")],
    ];
    const one = JSON.stringify(encodeSnapshot(library([1, 2], cells)));
    const other = JSON.stringify(encodeSnapshot(library([1, 2], [...cells].reverse())));
    expect(one).toBe(other);
    expect(Object.keys(JSON.parse(one).items[1].values)).toEqual(["title", "read", "zone"]);
  });

  it("writes a value JSON cannot carry as its state alone, and negative zero as zero", () => {
    const odd = [Number.NaN, Number.POSITIVE_INFINITY, { deep: 1 }, [Number.NaN]];
    const cells = odd.map((value, i): [string, AnyId, Cell] => ["pages", i + 1, known(value)]);
    const s = library([1, 2, 3, 4, 5], [...cells, ["pages", 5, known(-0)]]);
    const back = roundTrip(s).snapshot;
    for (const id of [1, 2, 3, 4]) expect(cellAt(back, "pages", id)).toEqual({ state: "known" });
    expect(Object.is(cellAt(back, "pages", 5)?.value, 0)).toBe(true);
  });
});

describe("a document read back", () => {
  it("reports a row that is no record, and a field it does not declare once", () => {
    const items = [3, { id: 1, values: { plot: "a" } }, { id: 2, values: { plot: "b" } }];
    const read = decodeSnapshot({ format: "snapshot", version: 1, fields, items });
    expect(pairs(read.diagnostics)).toEqual([
      ["shape", ["items", 0]],
      ["cell.undeclared", ["items", 1, "values", "plot"]],
    ]);
  });

  it.each([
    ["null", null],
    ["a number", 3],
    ["a list", []],
    ["a record with no member", {}],
  ])("answers %s without throwing", (_title, value) => {
    const read = decodeSnapshot(frozen(value));
    expect(read.snapshot).toBeUndefined();
    expect(codes(read.diagnostics)).toEqual(["snapshot.format"]);
  });

  it("reports items that are not a list, and gives no snapshot", () => {
    const read = decodeSnapshot({ format: "snapshot", version: 1, fields, items: "all" });
    expect(read.snapshot).toBeUndefined();
    expect(read.diagnostics).toEqual([
      { code: "shape", severity: "error", path: ["items"], expected: "list", found: "text" },
    ]);
  });

  it("refuses another format or version, and reports a member it does not take", () => {
    const sound = { format: "snapshot", version: 1, fields, items: [] };
    expect(decodeSnapshot({ ...sound, format: "world" }).diagnostics).toEqual([
      {
        code: "snapshot.format",
        severity: "error",
        path: ["format"],
        expected: "snapshot",
        found: "world",
      },
    ]);
    const { format: _format, ...unformatted } = sound;
    expect(pairs(decodeSnapshot(unformatted).diagnostics)).toEqual([
      ["snapshot.format", ["format"]],
    ]);
    for (const version of [2, "1"]) {
      expect(decodeSnapshot({ ...sound, version }).diagnostics).toEqual([
        {
          code: "snapshot.version",
          severity: "error",
          path: ["version"],
          expected: [1],
          found: version,
        },
      ]);
    }
    const noted = decodeSnapshot({ ...sound, notes: "x" });
    expect(noted.snapshot?.items).toEqual([]);
    expect(noted.diagnostics).toEqual([
      { code: "snapshot.member", severity: "warning", path: ["notes"] },
    ]);
  });

  it("reports a row or a cell member it does not take", () => {
    const items = [{ id: 1, values: { title: { state: "known", value: "a", at: 3 } }, mark: 1 }];
    const read = decodeSnapshot({ format: "snapshot", version: 1, fields, items });
    expect(cellAt(read.snapshot, "title", 1)).toEqual({ state: "known", value: "a" });
    expect(pairs(read.diagnostics)).toEqual([
      ["snapshot.member", ["items", 0, "mark"]],
      ["snapshot.member", ["items", 0, "values", "title", "at"]],
    ]);
  });

  it("checks the rest as a snapshot, with paths into the document", () => {
    const twice = { id: 1, values: {} };
    const broken = decodeSnapshot({
      format: "snapshot",
      version: 1,
      fields: { odd: { kind: "colour" } },
      items: [twice, twice],
    });
    expect(broken.snapshot).toBeUndefined();
    expect(pairs(broken.diagnostics)).toEqual([
      ["field.kind.unknown", ["fields", "odd", "kind"]],
      ["id.duplicate", ["items", 1, "id"]],
    ]);
    const unfit = decodeSnapshot({
      format: "snapshot",
      version: 1,
      fields,
      items: [{ id: 1, values: { pages: "many" } }],
    });
    expect(unfit.snapshot?.items).toEqual([1]);
    expect(pairs(unfit.diagnostics)).toEqual([
      ["cell.value.unfit", ["items", 0, "values", "pages"]],
    ]);
  });
});

const VALUES: Record<string, fc.Arbitrary<unknown>> = {
  title: fc.string(),
  pages: fc.oneof(fc.integer(), fc.double({ noNaN: true, noDefaultInfinity: true, min: 1 })),
  read: fc.boolean(),
  tags: fc.uniqueArray(fc.string(), { maxLength: 3 }),
};
const cellFor = (field: string, value = VALUES[field] ?? fc.string()) =>
  fc.oneof(
    value.map((v) => known(v)),
    fc.record({ state: fc.constantFrom(...STATES), value }, { requiredKeys: ["state"] }),
  ) as fc.Arbitrary<Cell>;
const idKind = fc.oneof(
  fc.uniqueArray(fc.integer({ min: -50, max: 50 }), { maxLength: 8 }),
  fc.uniqueArray(fc.string({ minLength: 1 }), { maxLength: 8 }),
) as fc.Arbitrary<AnyId[]>;
const placed = (ids: AnyId[]) =>
  ids.length === 0
    ? fc.constant([] as [string, AnyId][])
    : fc.array(fc.tuple(fc.constantFrom(...Object.keys(fields)), fc.constantFrom(...ids)), {
        maxLength: ids.length * 2,
      });
const flagged = (key: string, value: unknown) => (value ? { [key]: value } : {});
const anySnapshot = idKind.chain((ids) =>
  fc
    .record({
      inLibrary: fc.subarray(ids),
      cells: placed(ids),
      roles: fc.option(fc.constant({ name: "title" }), { nil: undefined }),
      loading: fc.boolean(),
    })
    .chain(({ inLibrary, cells, roles, loading }) =>
      fc.tuple(...cells.map(([field]) => cellFor(field))).map((made) =>
        library(
          inLibrary,
          cells.map(([field, id], i): [string, AnyId, Cell] => [field, id, made[i] as Cell]),
          { ...flagged("roles", roles), ...flagged("loading", loading) },
        ),
      ),
    ),
);

describe("a snapshot written and read back", () => {
  it("keeps its library, fields, roles, flag and cells", () => {
    fc.assert(
      fc.property(anySnapshot, (s) => {
        fc.pre(!validateSnapshot(s).some((d) => d.severity === "error"));
        const back = roundTrip(s);
        expect(back.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
        expect(back.snapshot?.items).toEqual(s.items);
        expect(back.snapshot?.fields).toEqual(s.fields);
        expect(back.snapshot?.roles).toEqual(s.roles);
        expect(back.snapshot?.loading).toEqual(s.loading);
        expect(cellsOf(back.snapshot)).toEqual(cellsOf(s));
      }),
      { numRuns: 500 },
    );
  });

  it("treats a name every record inherits as an ordinary field", () => {
    const names = ["__proto__", "constructor", "toString"];
    const odd = JSON.parse(
      '{ "__proto__": { "kind": "string" }, "constructor": { "kind": "string" }, "toString": { "kind": "string" } }',
    ) as Record<string, FieldType>;
    const row = JSON.parse(
      '{ "id": 1, "__proto__": "__proto__!", "constructor": "constructor!", "toString": "toString!" }',
    );
    const built = snapshotFrom([row], { fields: odd });
    const back = roundTrip(built.snapshot as Snapshot<AnyId>);
    const read = (s: Snapshot<AnyId> | undefined) => names.map((name) => cellAt(s, name, 1));
    const expected = names.map((name) => known(`${name}!`));
    expect(Object.keys(built.snapshot?.fields ?? {})).toEqual(names);
    expect(Object.keys(back.snapshot?.fields ?? {})).toEqual(names);
    expect(read(built.snapshot)).toEqual(expected);
    expect(read(back.snapshot)).toEqual(expected);
    expect(back.diagnostics).toEqual([]);
  });
});
