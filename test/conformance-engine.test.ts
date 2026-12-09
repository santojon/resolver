// The conformance fixtures, judged against an engine that knows one operator more than the
// package's entry: an operator registered beside the built-in ones changes no answer.
import { createEngine, type OperatorDescriptor, snapshotFrom } from "../src";
import { judge } from "./conformance-runner";

const sameDecade: OperatorDescriptor = {
  name: "sameDecade",
  types: ["number"],
  operand: "number",
  summary: "Passes a year of the same decade as the operand.",
  examples: [{ have: 1999, want: 1994, gives: true }],
  test: (have: number, want: number) => Math.floor(have / 10) === Math.floor(want / 10),
};

const { engine } = createEngine({ operators: [sameDecade] });
if (!engine) throw new Error("the engine does not build");

judge({ ...engine, snapshotFrom });
