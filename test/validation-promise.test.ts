import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  type Diagnostic,
  type DiagnosticCode,
  decodeSnapshot,
  evaluate,
  type Request,
  resolve,
  sortIds,
  validateRequest,
  validateSnapshot,
} from "../src";
import { definitions, fields, request, snapshot } from "./arbitraries";
import { noon, snapshotOf } from "./snapshot";
import { FAMILIES } from "./families";

type Members = Record<string, unknown>;

const errorFree = (list: readonly Diagnostic[]) => list.every((d) => d.severity === "warning");

describe("what a clean request promises", () => {
  it("resolves without throwing, and names no absent part but sources", () => {
    let clean = 0;
    fc.assert(
      fc.property(request, snapshot, (written, over) => {
        if (!errorFree(validateSnapshot(over)) || !errorFree(validateRequest(written, over)))
          return;
        clean += 1;
        const result = resolve(written as unknown as Request, over);
        expect(result.absent.filter((name) => !name.startsWith("source "))).toEqual([]);
      }),
      { numRuns: 600 },
    );
    console.log(clean);
    expect(clean).toBeGreaterThan(30);
  });

  it("finds nothing in a request whose data says it all", () => {
    const sound = { limit: 5, viewId: "v", seed: 1, clock: noon, families: FAMILIES };
    const over = snapshotOf(fields, { 1: { title: "A" } });
    const sources = [
      { kind: "provided", id: "p", family: "stock" },
      { kind: "filter" },
      { kind: "provided", id: "q", family: "stock", items: [1], state: "error" },
    ];
    const states = sources.map((one, i) => {
      const written = { ...sound, source: one };
      expect(validateRequest(written, over)).toEqual([]);
      return resolve(written as Request, i === 1 ? { ...over, loading: true } : over).state;
    });
    expect(states).toEqual(["absent", "loading", "error"]);
  });
});

const ERRORS: readonly DiagnosticCode[] = [
  "shape",
  "budget.nodes",
  "budget.diagnostics",
  "condition.depth",
  "condition.cycle",
  "composite.depth",
  "composite.cycle",
  "field.undeclared",
  "operator.notOffered",
  "value.unfit",
  "pattern.invalid",
  "pattern.tooLong",
  "count.bound.invalid",
  "filter.undefined",
  "filter.unreadable",
  "filter.notJoined",
  "sort.key.blank",
  "sort.key.unheld",
  "sort.name.manual",
  "id.invalid",
  "id.mixed",
  "id.duplicate",
  "field.kind.unknown",
  "role.undeclared",
  "snapshot.format",
  "snapshot.version",
  "collation.locale",
];
const WARNINGS: readonly DiagnosticCode[] = [
  "condition.kinds",
  "enum.undeclared",
  "day.outOfCalendar",
  "range.reversed",
  "clock.outOfRange",
  "group.empty",
  "group.match",
  "group.weights",
  "group.threshold",
  "count.unreachable",
  "sort.chain.orderOnly",
  "sort.part.unreadable",
  "composite.empty",
  "family.undeclared",
  "limit.nothing",
  "role.missing",
  "role.type",
  "cell.undeclared",
  "cell.state.unknown",
  "cell.value.missing",
  "cell.value.unfit",
  "snapshot.member",
];

function raiseAll(): Diagnostic[] {
  let deep: unknown = { field: "pages", operator: "isKnown" };
  for (let i = 0; i < 33; i++) deep = { match: "all", conditions: [deep] };
  let nested: unknown = { kind: "filter" };
  for (let i = 0; i < 5; i++)
    nested = { kind: "composite", combine: "union", children: [{ source: nested }] };
  const loop: Members = { match: "all", conditions: [] };
  (loop.conditions as unknown[]).push(loop);
  const loopSource: Members = { kind: "composite", combine: "union", children: [] };
  (loopSource.children as unknown[]).push({ source: loopSource });
  const conditions = [
    deep,
    loop,
    { filter: "lacking", clock: "hour" },
    { field: "nope", operator: "isKnown" },
    { field: "read", operator: "contains" },
    { field: "pages", operator: "equals", value: "x", ifUnknown: 3 },
    { field: "title", operator: "matches", value: "(" },
    { field: "title", operator: "matches", value: "abcdef" },
    { match: "count", conditions: [], atLeast: 1.5 },
    { match: "count", conditions: [], atLeast: 2 },
    { filter: "missing" },
    { filter: "short" },
    { field: "genre", operator: "isAnyOf", value: ["poem"] },
    { field: "published", operator: "between", value: ["2026-13-45", "2026-01-01"] },
    { clock: "hour", operator: "isAnyOf", value: [25] },
    { match: "some", conditions: [] },
    { match: "weighted", conditions: [], weights: 3, threshold: "x" },
  ];
  const source = {
    kind: "composite",
    combine: "union",
    joinedFilter: { filter: "always" },
    children: [
      { source: { kind: "filter", condition: { match: "all", conditions } } },
      { source: nested },
      { source: loopSource },
      { source: { kind: "composite", combine: "union", children: [] } },
      { source: { kind: "provided", id: "p", family: "nowhere", items: [] } },
    ],
  };
  const written = {
    source,
    limit: 0,
    viewId: "v",
    seed: 1,
    clock: noon,
    dedupeByName: true,
    manualOrder: [Number.NaN, 1, "a"],
    sort: { keys: ["", "nope", "random", "partial"] },
    nameSort: { keys: "manual" },
    definitions,
  };
  const over = {
    items: [1, 1],
    fields: { ...fields, odd: { kind: "colour" } },
    roles: { name: "nope", hidden: "title" },
    cells: new Map<string, unknown>([
      ["nope", new Map()],
      [
        "pages",
        new Map<unknown, unknown>([
          [1, { state: "lost" }],
          [2, { state: "known" }],
          [3, { state: "known", value: "x" }],
        ]),
      ],
    ]),
  };
  return [
    ...validateRequest(written, { fields }, { limits: { patternLength: 3 } }),
    ...validateRequest(
      { ...written, source: { kind: "filter", condition: deep } },
      { fields },
      { limits: { nodes: 5 } },
    ),
    ...validateSnapshot(over, { limits: { diagnostics: 1 } }),
    ...validateSnapshot(over),
    ...validateRequest({ ...written, collation: { locale: "not a locale" } }, { fields }),
    ...decodeSnapshot({ format: "world" }).diagnostics,
    ...decodeSnapshot({ format: "snapshot", version: 2 }).diagnostics,
    ...decodeSnapshot({ format: "snapshot", version: 1, fields, items: [], notes: 1 }).diagnostics,
  ];
}

describe("a diagnostic", () => {
  const raised = raiseAll();

  it.each([...ERRORS.map((code) => [code, "error"]), ...WARNINGS.map((code) => [code, "warning"])])(
    "%s is raised as an %s",
    (code, severity) => {
      const found = raised.filter((d) => d.code === code);
      expect(found.length).toBeGreaterThan(0);
      for (const one of found) expect(one.severity).toBe(severity);
    },
  );

  it("is plain data that survives a JSON round trip", () => {
    expect(JSON.parse(JSON.stringify(raised))).toEqual(raised);
    const members = new Set(raised.flatMap((d) => Object.keys(d)));
    expect([...members].sort()).toEqual(["code", "expected", "found", "path", "severity"]);
  });
});

describe("names a table holds only as its own", () => {
  const over = snapshotOf(
    { ...fields },
    { 1: { title: "b", pages: 2 }, 2: { title: "a", pages: 1 } },
  );
  const NAMES = ["constructor", "toString", "__proto__"];
  const context = (extra: Members = {}) => ({
    snapshot: over,
    clock: noon,
    seed: 1,
    viewId: "v",
    ...extra,
  });

  it("reads inherited names as names nothing holds, and throws for none", () => {
    for (const name of NAMES) {
      const written = {
        source: { kind: "filter", condition: { filter: name } },
        limit: 5,
        viewId: "v",
        seed: 1,
        clock: noon,
        sort: { keys: [name] },
        orders: {},
        definitions: { filters: {}, sorts: {} },
      };
      expect([...resolve(written as unknown as Request, over).absent].sort()).toEqual([
        `condition ${name}`,
        `sort ${name}`,
      ]);
      const asked = (named: string) =>
        evaluate({ field: named, operator: "isKnown" }, 1, over, noon);
      expect(asked(name)).toBe(asked("nope"));
      expect(sortIds([1, 2], { keys: name }, context({ orders: {}, definitions: {} }))).toEqual([
        1, 2,
      ]);
      const option = {
        filters: {
          pick: { condition: { field: "pages", operator: "equals", value: { option: name } } },
        },
      };
      const picked = {
        ...written,
        sort: undefined,
        source: { kind: "filter", condition: { filter: "pick", options: {} } },
        definitions: option,
      };
      expect(resolve(picked as unknown as Request, over).absent).toEqual(["condition pick"]);
    }
  });

  it("reads them as any other name once held as the table's own", () => {
    for (const name of NAMES) {
      const own = (value: unknown) => ({ [name]: value });
      const sorts = own({ parts: [{ field: "pages" }] });
      expect(sortIds([1, 2], { keys: name }, context({ definitions: { sorts } }))).toEqual([2, 1]);
      expect(sortIds([2, 1], { keys: name }, context({ orders: own([1, 2]) }))).toEqual([1, 2]);
      const named = snapshotOf({ ...fields, ...own({ kind: "number" }) }, { 1: own(3) });
      expect(evaluate({ field: name, operator: "isKnown" }, 1, named, noon)).toBe(true);
      const filters = own({
        condition: { field: "pages", operator: "equals", value: { option: name } },
      });
      const condition = { filter: name, options: own(2) };
      const written = {
        source: { kind: "filter", condition },
        limit: 5,
        viewId: "v",
        seed: 1,
        clock: noon,
      };
      expect(
        resolve({ ...written, definitions: { filters } } as unknown as Request, over).ids,
      ).toEqual([1]);
    }
  });
});
