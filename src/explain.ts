// Explaining one item in a request: the resolution runs with notes for that item, and the result
// says whether it holds it.
import type { Condition } from "./condition-types";
import type { Explanation, Notes } from "./explain-types";
import type { Request } from "./request-types";
import { resolveWith } from "./resolve";
import type { AnyId, Snapshot } from "./snapshot-types";
import { truthTree } from "./truth-tree";

function notesFor(request: Request<AnyId>, snapshot: Snapshot<AnyId>, item: AnyId): Notes {
  const origins = new Map<Condition, Condition>();
  const definitions = request.definitions ?? {};
  return {
    item,
    steps: [],
    at: [],
    origins,
    tree: (c, joined) =>
      truthTree(origins.get(c) ?? c, item, snapshot, request.clock, definitions, joined),
  };
}

/**
 * Whether {@link resolve} includes an item for a request and a snapshot, its place when it does,
 * and each step the item met on the way, with the truth tree of every condition a step read.
 *
 * @example
 * ```ts
 * const why = explain(request, snapshot, 1);
 * if (!why.included) console.log(why.steps.at(-1)); // the step that left it out
 * ```
 *
 * @since 0.2.0
 */
export function explain<Id extends number | string = number>(
  request: Request<Id>,
  snapshot: Snapshot<Id>,
  item: Id,
): Explanation<Id>;
export function explain(
  request: Request<AnyId>,
  snapshot: Snapshot<AnyId>,
  item: AnyId,
): Explanation<AnyId> {
  const notes = notesFor(request, snapshot, item);
  const result = resolveWith(request, snapshot, notes);
  const position = result.ids.indexOf(item);
  return {
    item,
    included: position >= 0,
    ...(position >= 0 ? { position } : {}),
    state: result.state,
    absent: result.absent,
    steps: notes.steps,
  };
}
