import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { evaluateBatch } from "../app/batch.mjs";

const fixture = new URL("../app/data/verification.json", import.meta.url);

function sampleThrough(lastRound) {
  const sample = JSON.parse(readFileSync(fixture, "utf8"));
  sample.batch.rounds = sample.batch.rounds.filter(round => round <= lastRound);
  sample.runs = sample.runs.filter(run => run.round <= lastRound);
  return sample;
}

test("首轮计入完整返回的 0 分，调用费用缺测的候选配置单列", () => {
  const { comparable, incomplete } = evaluateBatch(sampleThrough(1));

  assert.deepEqual(comparable.map(({ configuration }) => configuration.id), [
    "a-low", "a-high", "b-low",
  ]);
  assert.deepEqual(comparable[0].metrics, {
    effect: 50,
    costCny: 0.35,
    elapsedSeconds: 22,
  });
  assert.deepEqual(incomplete.map(({ configuration }) => configuration.id), ["b-high"]);
  assert.match(incomplete[0].reasons.join(" "), /鹈鹕骑自行车.*用量凭证缺失/);
});

test("完整复测整轮纳入，三题等权，调用费用和任务耗时分别取最高值", () => {
  const { comparable, rounds } = evaluateBatch(sampleThrough(2));

  assert.deepEqual(rounds.map(({ number, included }) => [number, included]), [[1, true], [2, true]]);
  assert.deepEqual(comparable[0].metrics, {
    effect: 190 / 3,
    costCny: 0.45,
    elapsedSeconds: 30,
  });
  assert.equal(comparable[0].passedCount, 5);
  assert.equal(comparable[0].recordCount, 6);
});

test("复测缺一题时保留整轮记录与缺项原因，汇总沿用已纳入轮次", () => {
  const sample = sampleThrough(3);
  const observation = sample.runs.find(run => run.round === 3 && run.configuration === "b-low");
  sample.runs.push({ ...observation, configuration: "b-high" });
  const { comparable, rounds } = evaluateBatch(sample);
  const retest = rounds.find(round => round.number === 3);

  assert.deepEqual(comparable, evaluateBatch(sampleThrough(2)).comparable);
  assert.equal(retest.included, false);
  const failed = retest.configurations.find(({ configuration }) => configuration.id === "b-low");
  assert.match(failed.reasons.join(" "), /重试后仍未完整返回/);
  assert.equal(failed.observations[2].records[0].run.attempts.length, 2);
  assert.equal(failed.observations[2].records[0].included, false);
  const nonparticipant = retest.configurations.find(({ configuration }) => configuration.id === "b-high");
  assert.match(nonparticipant.reasons.join(" "), /首轮缺项/);
  assert.equal(nonparticipant.observations[0].records[0].run.round, 3);
});

test("排除免费候选配置、其他口径的候选配置和其他评测批次的记录", () => {
  const sample = sampleThrough(1);
  sample.configurations.find(entry => entry.id === "a-high").channel = "other-channel";
  sample.configurations.find(entry => entry.id === "b-low").paid = false;
  sample.runs.find(run => run.configuration === "a-low" && run.question === "approval").batch = "other-batch";

  const { comparable, incomplete } = evaluateBatch(sample);

  assert.deepEqual(comparable, []);
  assert.deepEqual(incomplete.map(({ configuration }) => configuration.id), ["a-low", "a-high", "b-high"]);
  assert.match(incomplete[0].reasons.join(" "), /记录来自其他评测批次/);
  assert.match(incomplete[1].reasons.join(" "), /与批次口径不一致/);
});

test("共用费率、汇率、调用费用、任务耗时或评分规则无效时拒绝评测批次", () => {
  for (const [change, message] of [
    [comparison => { comparison.pricing.ratesPerMillion = {}; }, /共用费率/],
    [comparison => { comparison.pricing.cnyPerUsd = 0; }, /人民币汇率/],
    [comparison => { comparison.cost = "credits-jpy"; }, /费用.*口径/],
    [comparison => { comparison.time = "last-attempt"; }, /耗时.*口径/],
    [comparison => { comparison.scoring.tiersPercent = ["0", "25", "50", "75", "100"]; }, /共用评分规则/],
  ]) {
    const sample = sampleThrough(1);
    change(sample.batch.comparison);
    assert.throws(() => evaluateBatch(sample), message);
  }
});

test("调用费用须与同次任务的用量凭证一致，尝试次数须符合重试规则", () => {
  const sample = sampleThrough(1);
  const wrongCost = sample.runs.find(run => run.configuration === "a-high" && run.question === "approval");
  wrongCost.estimatedCny = 123;
  sample.batch.comparison.retry.maxRetries = 0;

  const { comparable, incomplete } = evaluateBatch(sample);

  assert.deepEqual(comparable.map(({ configuration }) => configuration.id), ["b-low"]);
  assert.match(incomplete[0].reasons.join(" "), /超过批次重试上限/);
  assert.match(incomplete[1].reasons.join(" "), /估算与同次任务的用量凭证不一致/);
});

test("任务耗时须与同次任务的计时凭证一致", () => {
  const sample = sampleThrough(1);
  sample.runs[0].elapsedSeconds = 123;
  const { comparable, incomplete } = evaluateBatch(sample);

  assert.deepEqual(comparable.map(({ configuration }) => configuration.id), ["a-high", "b-low"]);
  assert.match(incomplete[0].reasons.join(" "), /任务耗时与同次任务的计时凭证不一致/);
});

test("任务耗时超过批次总超时时列为不可比", () => {
  const sample = sampleThrough(1);
  sample.batch.comparison.timeoutSeconds = 10;
  const { comparable, incomplete } = evaluateBatch(sample);

  assert.deepEqual(comparable.map(({ configuration }) => configuration.id), ["b-low"]);
  assert.match(incomplete[0].reasons.join(" "), /任务耗时超过批次总超时/);
});

test("保留评测批次内无法匹配轮次、题目或候选配置的记录", () => {
  const sample = sampleThrough(1);
  const run = { ...sample.runs[0], round: 4, question: "foreign-task", configuration: "foreign-config" };
  sample.runs.push(run);
  const { unassigned, comparable } = evaluateBatch(sample);

  assert.equal(comparable.length, 3);
  assert.deepEqual(unassigned, [{
    run,
    reasons: ["批次未声明此轮次。", "批次未声明此题目。", "批次未声明此候选配置。"],
  }]);
});
