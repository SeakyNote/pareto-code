import assert from "node:assert/strict";
import test from "node:test";
import { evaluateBatch } from "../app/batch.mjs";
import { selectCandidates } from "../app/selection.mjs";
import { selectionSample } from "./fixtures/selection.mjs";

const ids = entries => entries.map(({ configuration }) => configuration.id);
const withStatus = (selection, status) => ids(selection.rows.filter(row => row.status === status));
const recommended = ({ recommendations }) => ({
  effect: ids(recommendations.effect),
  costCny: ids(recommendations.costCny),
  elapsedSeconds: ids(recommendations.elapsedSeconds),
});

test("两项上限留空时比较评测批次中的全部付费可比配置，保留相同指标和并列推荐", () => {
  const batch = evaluateBatch(selectionSample());
  const selection = selectCandidates(batch.comparable);

  assert.deepEqual(ids(selection.rows), ["A", "B", "C", "D", "E"]);
  assert.deepEqual(withStatus(selection, "frontier"), ["A", "B", "C", "D"]);
  assert.deepEqual(withStatus(selection, "dominated"), ["E"]);
  assert.deepEqual(recommended(selection), { effect: ["A"], costCny: ["B", "C", "D"], elapsedSeconds: ["C", "D"] });
  assert.deepEqual(ids(batch.incomplete), ["F"]);
  assert.match(batch.incomplete[0].reasons.join(" "), /用量凭证缺失/);
});

test("应用双上限或单项上限时，等于上限的配置仍可行，超限配置保留状态", () => {
  const { comparable } = evaluateBatch(selectionSample());
  const withinBudget = {
    frontier: ["B", "C", "D"],
    overLimit: ["A", "E"],
    recommendations: { effect: ["B"], costCny: ["B", "C", "D"], elapsedSeconds: ["C", "D"] },
  };
  const cases = [
    { limits: { budgetCny: 0.20, maxElapsedSeconds: 30 }, ...withinBudget },
    { limits: { budgetCny: 0.20 }, ...withinBudget },
    {
      limits: { maxElapsedSeconds: 25 },
      frontier: ["A", "C", "D"],
      overLimit: ["B", "E"],
      recommendations: { effect: ["A"], costCny: ["C", "D"], elapsedSeconds: ["C", "D"] },
    },
  ];
  for (const { limits, frontier, overLimit, recommendations } of cases) {
    const selection = selectCandidates(comparable, limits);
    assert.deepEqual(withStatus(selection, "frontier"), frontier);
    assert.deepEqual(withStatus(selection, "over-limit"), overLimit);
    assert.deepEqual(recommended(selection), recommendations);
  }
});

test("候选配置均超限或评测批次只有缺测配置时没有推荐", () => {
  const sample = selectionSample();
  const { comparable } = evaluateBatch(sample);
  const none = { effect: [], costCny: [], elapsedSeconds: [] };
  const tooExpensive = selectCandidates(comparable, { budgetCny: 0.19 });
  assert.deepEqual(withStatus(tooExpensive, "over-limit"), ["A", "B", "C", "D", "E"]);
  assert.deepEqual(recommended(tooExpensive), none);

  sample.configurations = sample.configurations.filter(({ id }) => id === "F");
  sample.runs = sample.runs.filter(run => run.configuration === "F");
  const onlyMissing = evaluateBatch(sample);
  assert.deepEqual(ids(onlyMissing.incomplete), ["F"]);
  assert.deepEqual(recommended(selectCandidates(onlyMissing.comparable)), none);
});

test("显示值相同时仍用完整精度判断并列、支配和超限", () => {
  const comparable = [
    { configuration: { id: "P" }, metrics: { effect: 80.00000001, costCny: 0.2, elapsedSeconds: 30 } },
    { configuration: { id: "Q" }, metrics: { effect: 80, costCny: 0.2, elapsedSeconds: 30 } },
    { configuration: { id: "R" }, metrics: { effect: 80.00000001, costCny: 0.2000000001, elapsedSeconds: 29.9999999 } },
  ];
  const selection = selectCandidates(comparable);
  assert.deepEqual(withStatus(selection, "dominated"), ["Q"]);
  assert.deepEqual(recommended(selection), { effect: ["P", "R"], costCny: ["P"], elapsedSeconds: ["R"] });
  assert.deepEqual(withStatus(selectCandidates(comparable, { budgetCny: 0.2 }), "over-limit"), ["R"]);
  assert.deepEqual(withStatus(selectCandidates(comparable, { maxElapsedSeconds: 29.9999999 }), "over-limit"), ["P", "Q"]);
});
