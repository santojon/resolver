// Scoring an item by a ranking: each preference read once for the snapshot, the floor and the
// ceiling summed in order and turned into points over the weights' total size.
import { finiteOr, readerOf, share } from "./conditions";
import type { Truth } from "./condition-types";
import type { Definitions } from "./definition-types";
import { expandCondition } from "./definitions";
import type { Ranking, Score } from "./ranking-types";
import type { AnyId, Clock, Snapshot } from "./snapshot-types";
import { textOf } from "./truth-tree";

const POINTS = 1000;

const listOf = <T>(v: unknown): readonly T[] => (Array.isArray(v) ? v : []);

/** The points of a sum over the weights' total size, half rounded up; zero without weights. */
export const pointsOf = (sum: number, total: number): number =>
  total === 0 ? 0 : Math.floor((POINTS * sum) / total + 0.5);

function scored(truths: Truth[], weights: number[]): Score {
  let least = 0;
  let most = 0;
  let total = 0;
  truths.forEach((truth, i) => {
    const weight = weights[i] as number;
    const [low, high] = share(truth, weight);
    least += low;
    most += high;
    total += Math.abs(weight);
  });
  const preferences = truths.map((truth, i) => ({
    truth: textOf(truth),
    weight: weights[i] as number,
  }));
  return { floor: pointsOf(least, total), ceiling: pointsOf(most, total), preferences };
}

/** A ranking read once for a snapshot and a clock: the score of an item. */
export function scorer(
  ranking: Ranking,
  snapshot: Snapshot<AnyId>,
  clock: Clock,
  definitions: Definitions,
): (item: AnyId) => Score {
  const preferred = listOf<Ranking["preferred"][number]>(ranking?.preferred);
  const readers = preferred.map((p) =>
    readerOf(expandCondition(p.condition, definitions, clock), snapshot, clock),
  );
  const weights = preferred.map((p) => finiteOr(p.weight, 1));
  return (item) =>
    scored(
      readers.map((read) => read(item)),
      weights,
    );
}

/**
 * The score of an item in a ranking: the floor and the ceiling in points, with each preference's
 * answer and weight. Conditions are read through the definitions given.
 *
 * @example
 * ```ts
 * const shortFirst: Ranking = {
 *   preferred: [{ condition: { field: "pages", operator: "lessThan", value: 400 }, weight: 2 }],
 * };
 * const { floor, ceiling } = scoreOf(shortFirst, 3, snapshot, clock);
 * ```
 *
 * @since 0.2.0
 */
export function scoreOf<Id extends number | string = number>(
  ranking: Ranking,
  item: Id,
  snapshot: Snapshot<Id>,
  clock: Clock,
  definitions: Definitions = {},
): Score {
  return scorer(ranking, snapshot as Snapshot<AnyId>, clock, definitions)(item);
}
