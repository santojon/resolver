// The checks of a source's policy and of the key dedupe it may name.
import { checkCondition } from "./check-conditions";
import { type Checking, flagsOf, memberIn, memberIs, type Members, note } from "./check-members";
import type { DiagnosticPath } from "./diagnostic-types";
import { isRecord, kindOf, shown } from "./diagnostics";
import { own } from "./own";
import { CLOSED, isCount, isShare } from "./policies";

type Path = DiagnosticPath;

function checkField(field: unknown, path: Path, ctx: Checking): void {
  if (typeof field !== "string") {
    note(ctx, "shape", path, { expected: "text", found: kindOf(field) });
  } else if (own(ctx.fields, field) === undefined) {
    note(ctx, "field.undeclared", path, { found: field });
  }
}

// `by` names one field, or a list of at least one.
function checkBy(by: unknown, path: Path, ctx: Checking): void {
  if (!Array.isArray(by)) {
    checkField(by, path, ctx);
    return;
  }
  if (by.length === 0) note(ctx, "shape", path, { expected: "text", found: "list" });
  by.forEach((field, i) => {
    checkField(field, [...path, i], ctx);
  });
}

function checkKeep(keep: unknown, path: Path, ctx: Checking): void {
  if (keep === undefined || keep === "first" || keep === "last") return;
  if (isRecord(keep) && keep.prefer !== undefined) {
    checkCondition(keep.prefer, [...path, "prefer"], ctx);
    return;
  }
  note(ctx, "shape", path, { expected: ["first", "last", "record"], found: shown(keep) });
}

function checkKeyDedupe(d: Members, path: Path, ctx: Checking): void {
  checkBy(d.by, [...path, "by"], ctx);
  flagsOf(ctx, d, ["matchCase", "matchMarks"], path);
  checkKeep(d.keep, [...path, "keep"], ctx);
  memberIn(ctx, d, "unkeyed", path, ["keep", "leaveOut"]);
  if (d.among !== undefined) checkCondition(d.among, [...path, "among"], ctx);
}

function checkDedupe(dedupe: unknown, path: Path, ctx: Checking): void {
  if (dedupe === undefined || dedupe === "none" || dedupe === "added") return;
  if (isRecord(dedupe)) checkKeyDedupe(dedupe, path, ctx);
  else note(ctx, "shape", path, { expected: ["none", "added", "record"], found: shown(dedupe) });
}

function checkNumber(value: unknown, path: Path, ctx: Checking, fits: (v: unknown) => boolean) {
  if (!fits(value)) note(ctx, "shape", path, { expected: "number", found: shown(value) });
}

function checkShare(slack: Members, path: Path, ctx: Checking): void {
  checkNumber(slack.ofLimit, [...path, "ofLimit"], ctx, isShare);
  if (slack.atLeast !== undefined) checkNumber(slack.atLeast, [...path, "atLeast"], ctx, isCount);
}

// A slack is a whole number, or a share of the limit with the fewest items it reads.
function checkSlack(slack: unknown, path: Path, ctx: Checking): void {
  if (slack === undefined || isCount(slack)) return;
  if (isRecord(slack)) checkShare(slack, path, ctx);
  else checkNumber(slack, path, ctx, isCount);
}

function checkChoices(policy: Members, at: Path, ctx: Checking): void {
  for (const [key, values] of Object.entries(CLOSED)) memberIn(ctx, policy, key, at, values);
  checkDedupe(policy.dedupe, [...at, "dedupe"], ctx);
  checkSlack(policy.slack, [...at, "slack"], ctx);
}

/** Checks the policy a source carries, when it carries one. */
export function checkPolicy(of: Members, path: Path, ctx: Checking): void {
  if (memberIs(ctx, of, "policy", path, "record"))
    checkChoices(of.policy as Members, [...path, "policy"], ctx);
}

/** Checks the policy of each family the request declares. */
export function checkFamilies(ctx: Checking): void {
  for (const name of Object.keys(ctx.families)) {
    if (memberIs(ctx, ctx.families, name, ["families"], "record", true)) {
      checkChoices(ctx.families[name] as Members, ["families", name], ctx);
    }
  }
}
