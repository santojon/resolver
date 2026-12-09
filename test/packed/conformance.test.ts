// The conformance fixtures, judged against the packed package both ways a caller loads it.
import { describe } from "vitest";
import { judge } from "../conformance-runner";
import { imported, required } from "./consumer";

describe("imported as an ES module", () => judge(imported));
describe("required as CommonJS", () => judge(required));
