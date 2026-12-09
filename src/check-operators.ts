// The checks of the descriptors an engine is created with: their shape, their names against the
// built-in ones and each other, and their examples run as conditions.
import { memberIn, memberIs, type Members } from "./check-members";
import type { Truth } from "./condition-types";
import { BUILT_INS } from "./descriptors";
import type { DiagnosticPath } from "./diagnostic-types";
import { add, type Findings, isRecord, kindOf, shown } from "./diagnostics";
import { evaluateField } from "./fields";
import { type Table, within } from "./operator-table";
import type { OperatorDescriptor, OperatorExample } from "./operator-types";
import { FIELD_KINDS, SHAPES } from "./operands";
import type { Cell, FieldType, FieldValue, Snapshot } from "./snapshot-types";

type Path = DiagnosticPath;

const MEMBERS = ["now", "offsetMinutes"];
const GIVES: readonly unknown[] = [true, false, "unknown"];
const BUILT_NAMES = new Set<string>(BUILT_INS.map((d) => d.name));

function checkEach(f: Findings, d: Members, key: string, path: Path, values: readonly unknown[]) {
  for (const [i, v] of (d[key] as unknown[]).entries()) {
    if (!values.includes(v))
      add(f, "shape", [...path, key, i], { expected: MEMBERS, found: shown(v) });
  }
}

function checkName(f: Findings, d: Members, path: Path): void {
  if (memberIs({ f }, d, "name", path, "text", true) && d.name === "") {
    add(f, "shape", [...path, "name"], { expected: "text", found: "" });
  }
}

function checkTypes(f: Findings, d: Members, path: Path): void {
  if (!memberIs({ f }, d, "types", path, "list", true)) return;
  const types = d.types as unknown[];
  if (types.length === 0)
    add(f, "shape", [...path, "types"], { expected: FIELD_KINDS, found: "list" });
  for (const [i, v] of types.entries()) {
    if (!FIELD_KINDS.includes(v as string)) {
      add(f, "shape", [...path, "types", i], { expected: FIELD_KINDS, found: shown(v) });
    }
  }
}

function checkExample(f: Findings, example: unknown, path: Path): void {
  if (!isRecord(example)) {
    add(f, "shape", path, { expected: "record", found: kindOf(example) });
    return;
  }
  if (!GIVES.includes(example.gives)) {
    add(f, "shape", [...path, "gives"], {
      expected: ["true", "false", "unknown"],
      found: shown(example.gives),
    });
  }
  for (const flag of ["matchCase", "matchMarks"]) memberIs({ f }, example, flag, path, "flag");
  memberIs({ f }, example, "type", path, "record");
  memberIs({ f }, example, "clock", path, "record");
}

function checkExamples(f: Findings, d: Members, path: Path): void {
  if (!memberIs({ f }, d, "examples", path, "list", true)) return;
  for (const [i, example] of (d.examples as unknown[]).entries()) {
    checkExample(f, example, [...path, "examples", i]);
  }
}

function checkTest(f: Findings, d: Members, path: Path): void {
  if (typeof d.test !== "function") {
    add(f, "shape", [...path, "test"], { expected: "function", found: kindOf(d.test) });
  }
}

function checkShape(f: Findings, d: Members, path: Path): void {
  checkName(f, d, path);
  checkTypes(f, d, path);
  memberIn({ f }, d, "operand", path, SHAPES, true);
  memberIn({ f }, d, "reads", path, ["value"]);
  if (memberIs({ f }, d, "clock", path, "list")) checkEach(f, d, "clock", path, MEMBERS);
  memberIs({ f }, d, "summary", path, "text", true);
  checkExamples(f, d, path);
  checkTest(f, d, path);
}

/** The descriptors an engine is given, each shaped as the types state or reported at its path. */
export function checkDescriptors(f: Findings, given: unknown): void {
  if (!Array.isArray(given)) {
    add(f, "shape", ["operators"], { expected: "list", found: kindOf(given) });
    return;
  }
  for (const [i, d] of given.entries()) {
    if (isRecord(d)) checkShape(f, d, ["operators", i]);
    else add(f, "shape", ["operators", i], { expected: "record", found: kindOf(d) });
  }
}

function checkNamed(
  f: Findings,
  d: OperatorDescriptor,
  at: Path,
  seen: Map<string, Set<string>>,
): void {
  if (BUILT_NAMES.has(d.name)) {
    add(f, "operator.conflict", at, { found: d.name });
    return;
  }
  const kinds = seen.get(d.name) ?? new Set<string>();
  if (d.types.some((kind) => kinds.has(kind))) add(f, "operator.duplicate", at, { found: d.name });
  for (const kind of d.types) kinds.add(kind);
  seen.set(d.name, kinds);
}

/** A name a built-in descriptor carries, and two given descriptors that share a name and a type. */
export function checkNames(f: Findings, given: readonly OperatorDescriptor[]): void {
  const seen = new Map<string, Set<string>>();
  for (const [i, d] of given.entries()) checkNamed(f, d, ["operators", i, "name"], seen);
}

const EPOCH = { now: 0, offsetMinutes: 0 };

const typeOf = (kind: FieldType["kind"] | undefined): FieldType =>
  (kind === "enum" ? { kind, values: [] } : { kind }) as FieldType;

function cellOf(d: OperatorDescriptor, have: unknown): Cell {
  if (d.reads === "state") return { state: have === true ? "known" : "unknown" };
  return { state: "known", value: have as FieldValue };
}

/** What an example gives when run as a condition over one item whose cell holds its value. */
export function exampleAnswer(d: OperatorDescriptor, example: OperatorExample): Truth {
  const { want, matchCase, matchMarks } = example;
  const snapshot: Snapshot = {
    items: [0],
    fields: { f: example.type ?? typeOf(d.types[0]) },
    cells: new Map([["f", new Map([[0, cellOf(d, example.have)]])]]),
  };
  const condition = { field: "f", operator: d.name, value: want, matchCase, matchMarks };
  return evaluateField(condition, 0, snapshot, example.clock ?? EPOCH);
}

const named = (truth: Truth): boolean | "unknown" => truth ?? "unknown";

function checkHeld(f: Findings, d: OperatorDescriptor, path: Path): void {
  for (const [j, example] of d.examples.entries()) {
    const found = named(exampleAnswer(d, example));
    if (found === example.gives) continue;
    add(f, "operator.example", [...path, "examples", j], {
      expected: String(example.gives),
      found: String(found),
    });
  }
}

/** Each example of the given descriptors that its test does not give, run with the engine's table. */
export function checkExamplesHold(
  f: Findings,
  given: readonly OperatorDescriptor[],
  table: Table,
): void {
  within(table, () => {
    for (const [i, d] of given.entries()) checkHeld(f, d, ["operators", i]);
  });
}
