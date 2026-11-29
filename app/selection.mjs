/** @typedef {{effect: number, costCny: number, elapsedSeconds: number}} Metrics */

/** @param {Metrics} candidate @param {Metrics} other */
function dominates(candidate, other) {
  return candidate.effect >= other.effect &&
    candidate.costCny <= other.costCny &&
    candidate.elapsedSeconds <= other.elapsedSeconds &&
    (candidate.effect > other.effect || candidate.costCny < other.costCny ||
      candidate.elapsedSeconds < other.elapsedSeconds);
}

/**
 * @template {{metrics: Metrics}} Entry
 * @param {Entry[]} frontier
 * @param {keyof Metrics} metric
 * @param {(...values: number[]) => number} bestValue
 */
function bestOnFrontier(frontier, metric, bestValue) {
  const best = bestValue(...frontier.map(entry => entry.metrics[metric]));
  return frontier.filter(entry => entry.metrics[metric] === best);
}

/** @template {{metrics: Metrics}} Entry @param {Entry[]} comparable */
export function selectCandidates(comparable, { budgetCny = Infinity, maxElapsedSeconds = Infinity } = {}) {
  const withinLimits = ({ metrics }) => metrics.costCny <= budgetCny && metrics.elapsedSeconds <= maxElapsedSeconds;
  const feasible = comparable.filter(withinLimits);
  const rows = comparable.map(entry => {
    let status = "over-limit";
    if (withinLimits(entry)) {
      status = feasible.some(other => dominates(other.metrics, entry.metrics)) ? "dominated" : "frontier";
    }
    return { ...entry, status };
  });
  const frontier = rows.filter(entry => entry.status === "frontier");
  return {
    rows,
    recommendations: {
      effect: bestOnFrontier(frontier, "effect", Math.max),
      costCny: bestOnFrontier(frontier, "costCny", Math.min),
      elapsedSeconds: bestOnFrontier(frontier, "elapsedSeconds", Math.min),
    },
  };
}
