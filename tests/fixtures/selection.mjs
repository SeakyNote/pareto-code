import { readFileSync } from "node:fs";

const verification = new URL("../../app/data/verification.json", import.meta.url);

// 选型规则工单 05 的 A 至 G 样例，补齐首轮三道题所需的证据。
export function selectionSample() {
  const { batch, questions, configurations, runs } = JSON.parse(readFileSync(verification, "utf8"));
  batch.rounds = [1];
  batch.source = "选型规则工单的 A 至 G 核对样例";
  const candidates = [
    { id: "A", parts: [40, 40, 10], costCny: 0.204, elapsedSeconds: 25 },
    { id: "B", parts: [40, 30, 10], costCny: 0.20, elapsedSeconds: 30 },
    { id: "C", parts: [30, 30, 10], costCny: 0.20, elapsedSeconds: 20 },
    { id: "D", parts: [30, 30, 10], costCny: 0.20, elapsedSeconds: 20 },
    { id: "E", parts: [30, 30, 15], costCny: 0.24, elapsedSeconds: 35 },
    { id: "F", parts: [40, 40, 15], costCny: 0.21, elapsedSeconds: 18 },
    { id: "G", parts: [40, 40, 20], costCny: 0, elapsedSeconds: 10 },
  ];
  const configuration = configurations[0];
  const rates = { uncachedInput: 100, cachedInput: 25, output: 200 };
  const usdPerCredit = 0.05;
  const cnyPerUsd = 5;
  const cnyPerCredit = usdPerCredit * cnyPerUsd;
  const cnyPerInputToken = rates.uncachedInput * cnyPerCredit / 1_000_000;
  Object.assign(batch.comparison.pricing, {
    ratesPerMillion: { [configuration.model]: rates }, usdPerCredit, cnyPerUsd, cnyPerCredit,
  });
  const sampleRuns = runs.filter(run => run.configuration === "a-high" && run.round === 1);
  return {
    batch,
    questions,
    configurations: candidates.map(({ id }) => ({ ...configuration, id, name: id, paid: id !== "G" })),
    runs: candidates.flatMap(({ id, parts, costCny, elapsedSeconds }) => sampleRuns.map(run => {
      const startedUtc = "2026-11-29T09:00:00.000Z";
      const completedUtc = new Date(Date.parse(startedUtc) + elapsedSeconds * 1000).toISOString();
      return {
        ...run,
        configuration: id,
        startedUtc,
        completedUtc,
        elapsedSeconds,
        estimatedCredits: costCny / cnyPerCredit,
        estimatedCny: costCny,
        scoring: {
          passed: true,
          checks: run.scoring.checks.map(() => true),
          parts,
          score: parts.reduce((total, part) => total + part, 0),
          reason: "规则核对样例",
        },
        attempts: [{
          status: "completed",
          threadId: `${id}-${run.question}`,
          turnId: "1",
          startedUtc,
          endedUtc: completedUtc,
          taskElapsedSeconds: elapsedSeconds,
          tokenUsage: id === "F" && run.question === "pelican" ? null : {
            inputTokens: Math.round(costCny / cnyPerInputToken), cachedInputTokens: 0, outputTokens: 0,
          },
        }],
      };
    })),
  };
}
