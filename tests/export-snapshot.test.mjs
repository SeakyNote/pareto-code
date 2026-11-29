import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { evaluateBatch } from "../app/batch.mjs";

const exporter = fileURLToPath(new URL("../scripts/export-svg-snapshot.py", import.meta.url));
const shippedSnapshot = new URL("../app/data/real.json", import.meta.url);
const verification = new URL("../app/data/verification.json", import.meta.url);
const readJson = path => JSON.parse(readFileSync(path, "utf8"));
const writeJson = (path, value) => writeFileSync(path, JSON.stringify(value));
const runExporter = promisify(execFile);

test("真实评测快照可以从默认源文件重新生成并由页面读取", async t => {
  const folder = mkdtempSync(join(tmpdir(), "pareto-export-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const output = join(folder, "snapshot.json");
  await runExporter("python3", [exporter, "--output", output]);
  const snapshot = readJson(output);

  assert.deepEqual(snapshot, readJson(shippedSnapshot));
  assert.notEqual(snapshot.batch.sample, true);
  assert.doesNotThrow(() => evaluateBatch(snapshot));
});

test("导出同次任务的评分、原始回答及用量，保留重试的缺测和排除原因", async t => {
  const folder = mkdtempSync(join(tmpdir(), "pareto-export-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const input = join(folder, "source.json");
  const output = join(folder, "snapshot.json");
  const manifest = readJson(verification);
  manifest.batch.rounds = [1];
  manifest.batch.source = "已核对的源表更新";
  manifest.configurations = manifest.configurations.filter(entry => entry.id === "a-low");
  manifest.runs = manifest.runs.filter(entry => entry.configuration === "a-low" && entry.round === 1);
  for (const entry of manifest.runs) {
    entry.rawAnswer = "<svg/>";
    entry.rawAnswerEvidence = "样例补录原始回答";
    for (const attempt of entry.attempts) attempt.evidence = "样例补录尝试凭证";
  }

  const run = manifest.runs.find(entry => entry.question === "cat");
  Object.assign(run.scoring, { parts: [40, 40, 10], score: 90, reason: "重新核对视觉细节。" });
  const [failed, successful] = run.attempts;
  const retryFile = "cat-retry.json";
  successful.file = run.rawAnswerFile = retryFile;
  delete successful.evidence;
  const retryUsage = { inputTokens: 200, cachedInputTokens: 0, outputTokens: 6000 };
  const retry = {
    batch: run.batch,
    round: run.round,
    question: run.question,
    configuration: run.configuration,
    attempt: 2,
    status: "completed",
    started_utc: successful.startedUtc,
    ended_utc: successful.endedUtc,
    elapsed_seconds: 12,
    task_elapsed_seconds: 22,
    thread: { id: successful.threadId },
    turn_id: successful.turnId,
    events: [{
      method: "thread/tokenUsage/updated",
      params: {
        threadId: successful.threadId,
        turnId: successful.turnId,
        tokenUsage: { last: retryUsage, total: { ...retryUsage, outputTokens: 9900 } },
      },
    }],
    messages: [
      { type: "agentMessage", phase: "commentary", text: "正在完成。" },
      { type: "agentMessage", phase: "final_answer", text: "<svg><!-- 完整回答 --></svg>" },
    ],
  };
  const retryPath = join(folder, retryFile);
  writeJson(retryPath, retry);
  const args = [exporter, "--source", input, "--output", output];
  writeJson(input, manifest);
  await runExporter("python3", args);
  const snapshot = readJson(output);
  const updated = snapshot.runs.find(entry => entry.rawAnswerFile === retryFile);
  assert.equal(snapshot.batch.source, "已核对的源表更新");
  assert.equal(updated.scoring.score, 90);
  assert.equal(updated.scoring.reason, "重新核对视觉细节。");
  assert.equal(updated.rawAnswer, "<svg><!-- 完整回答 --></svg>");
  assert.equal(updated.startedUtc, failed.startedUtc);
  assert.equal(updated.completedUtc, successful.endedUtc);
  assert.equal(updated.elapsedSeconds, 22);
  assert.equal(updated.attempts[1].file, retryFile);
  assert.equal(updated.attempts[1].turnId, successful.turnId);
  assert.deepEqual(updated.attempts[1].tokenUsage, retryUsage);
  assert.equal(updated.estimatedCredits, 1.42);
  assert.equal(updated.estimatedCny, 0.355);
  assert.deepEqual(evaluateBatch(snapshot).comparable[0].metrics, {
    effect: 170 / 3, costCny: 0.355, elapsedSeconds: 22,
  });

  const failedEvidence = failed.evidence;
  delete failed.evidence;
  run.missing.push("首试中断后未取得该轮次用量。");
  writeJson(input, manifest);
  await runExporter("python3", args);
  const incomplete = readJson(output);
  const missing = incomplete.runs.find(entry => entry.rawAnswerFile === retryFile);
  assert.equal(missing.estimatedCredits, null);
  assert.equal(missing.estimatedCny, null);
  assert.equal(missing.attempts[1].estimatedCredits, 1.22);
  assert.ok(missing.missing.includes("首试中断后未取得该轮次用量。"));
  assert.equal(evaluateBatch(incomplete).incomplete[0].configuration.id, "a-low");

  failed.evidence = failedEvidence;
  run.missing = [];
  delete retry.task_elapsed_seconds;
  writeJson(retryPath, retry);
  writeJson(input, manifest);
  await runExporter("python3", args);
  const unmeasured = readJson(output);
  const unmeasuredRun = unmeasured.runs.find(entry => entry.rawAnswerFile === retryFile);
  assert.equal(unmeasuredRun.elapsedSeconds, null);
  assert.ok(unmeasuredRun.missing.includes("完整返回的任务计时凭证缺失。"));
  assert.equal(evaluateBatch(unmeasured).incomplete[0].configuration.id, "a-low");

  retry.task_elapsed_seconds = 22;
  writeJson(retryPath, retry);
  failed.file = "cat-first.json";
  writeJson(join(folder, failed.file), { status: "failed", retryable: false });
  writeJson(input, manifest);
  await runExporter("python3", args);
  const forbiddenRetry = readJson(output);
  const invalidRun = forbiddenRetry.runs.find(entry => entry.rawAnswerFile === retryFile);
  assert.ok(invalidRun.missing.includes("第 1 次尝试不可重试，仍发起了后续尝试。"));
  assert.equal(evaluateBatch(forbiddenRetry).incomplete[0].configuration.id, "a-low");
});
