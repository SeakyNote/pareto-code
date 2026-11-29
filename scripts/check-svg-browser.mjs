import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { evaluateBatch } from "../app/batch.mjs";
import { selectCandidates } from "../app/selection.mjs";
import { selectionSample } from "../tests/fixtures/selection.mjs";
import { openLocalPage, serveApp } from "./browser-devtools.mjs";

const appSource = new URL("../app/", import.meta.url);
const exporter = fileURLToPath(new URL("export-svg-snapshot.py", import.meta.url));
const runCommand = promisify(execFile);
const samplePage = "?data=verification";
const sampleLabel = "核对样例 · 假设数据";
const recommendationTypes = ["效果最好", "费用最低", "耗时最短"];
const statusLabels = { frontier: "前沿", dominated: "被支配", "over-limit": "超限" };

function log(message) {
  console.log(`${new Date().toISOString()} ${message}`);
}

async function step(label, check) {
  log(`开始 ${label}`);
  try {
    const evidence = await check();
    log(`通过 ${label}${evidence ? " " + JSON.stringify(evidence) : ""}`);
  } catch (error) {
    throw new Error(`失败 ${label}`, { cause: error });
  }
}

function readResults(page) {
  return page.evaluate(() => {
    const visible = element => !!element?.getClientRects().length &&
      element.checkVisibility({ opacityProperty: true, visibilityProperty: true });
    const onScreen = element => {
      if (!visible(element)) return false;
      const { top, right, bottom, left, width, height } = element.getBoundingClientRect();
      return width > 0 && height > 0 && top >= 0 && left >= 0 && bottom <= innerHeight && right <= innerWidth;
    };
    const all = selector => [...document.querySelectorAll(selector)];
    return {
      rows: all("#configuration-rows tr").filter(visible).map(row => [...row.cells].map(cell => cell.innerText)),
      recommendations: all("#recommendation-groups section").filter(visible).map(group => [
        group.querySelector("h3").innerText,
        [...group.querySelectorAll("button")].filter(visible).map(button => button.innerText),
      ]),
      chart: visible(document.querySelector("#pareto-chart")),
      chartOnScreen: onScreen(document.querySelector("#pareto-chart h2")),
      points: all("#pareto-chart svg [role=button]").map(point => {
        const label = point.querySelector("text");
        return {
          configurations: point.getAttribute("aria-label"),
          time: visible(label) ? label.textContent : null,
          onScreen: onScreen(label),
          dashed: [...point.querySelectorAll("circle")].some(marker => getComputedStyle(marker).strokeDasharray !== "none"),
        };
      }),
      limits: ["#budget", "#max-elapsed"].map(selector => document.querySelector(selector).value),
      status: document.querySelector("#selection-status").innerText,
      sample: visible(document.querySelector("#sample-label")) ? document.querySelector("#sample-label").innerText : null,
      incomplete: visible(document.querySelector("#incomplete")) ? document.querySelector("#incomplete").innerText : null,
    };
  });
}

async function checkTimeLabelPaint(page) {
  const selector = "#pareto-chart svg [role=button] text";
  const labels = await page.evaluate(selector => [...document.querySelectorAll(selector)].map(label => {
    const { left, top, right, bottom } = label.getBoundingClientRect();
    const x = Math.floor(left + scrollX);
    const y = Math.floor(top + scrollY);
    return {
      text: label.textContent,
      style: label.getAttribute("style"),
      clip: { x, y, width: Math.ceil(right + scrollX) - x, height: Math.ceil(bottom + scrollY) - y, scale: 1 },
    };
  }), selector);

  for (const [index, { text, style, clip }] of labels.entries()) {
    const capture = () => page.send("Page.captureScreenshot", { format: "png", clip, captureBeyondViewport: false });
    const shown = await capture();
    await page.evaluate((selector, index) => {
      const { style } = document.querySelectorAll(selector)[index];
      // Keep the outline and layout identical in the comparison image.
      style.setProperty("fill-opacity", "0", "important");
      style.setProperty("stroke-opacity", "0", "important");
    }, selector, index);
    let withoutPaint;
    try {
      withoutPaint = await capture();
    } finally {
      await page.evaluate((selector, index, style) => {
        const label = document.querySelectorAll(selector)[index];
        if (style === null) label.removeAttribute("style");
        else label.setAttribute("style", style);
      }, selector, index, style);
    }
    const painted = await page.evaluate(async (shown, withoutPaint) => {
      async function pixels(encoded) {
        const bytes = Uint8Array.from(atob(encoded), char => char.charCodeAt(0));
        const bitmap = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
        const { width, height } = bitmap;
        const canvas = new OffscreenCanvas(width, height);
        const context = canvas.getContext("2d");
        context.drawImage(bitmap, 0, 0);
        bitmap.close();
        return context.getImageData(0, 0, width, height).data;
      }
      const [normal, unpainted] = await Promise.all([pixels(shown), pixels(withoutPaint)]);
      return normal.some((value, index) => value !== unpainted[index]);
    }, shown.data, withoutPaint.data);
    assert.ok(painted, `耗时标注「${text}」没有绘制出可见文字`);
  }
}

async function loadBatch(page, path) {
  if (path === undefined) await page.reload();
  else await page.open(path);
  await page.waitFor(() => {
    const status = document.querySelector("#status");
    return status && !status.textContent.startsWith("正在加载");
  }, "评测批次结果");
}

function applyLimits(page, budget, elapsed) {
  return page.evaluate((maxCost, maxTime) => {
    document.querySelector("#budget").value = maxCost;
    document.querySelector("#max-elapsed").value = maxTime;
    document.querySelector("#limits-form [type=submit]").click();
  }, String(budget), String(elapsed));
}

function click(page, selector) {
  return page.evaluate(target => document.querySelector(target).click(), selector);
}

async function openPoint(page, name) {
  const position = await page.evaluate(configuration => {
    const point = [...document.querySelectorAll("#pareto-chart svg [role=button]")].find(element =>
      element.getAttribute("aria-label").includes(`${configuration}，`));
    const marker = point?.querySelector(".chart-marker");
    if (!marker) throw new Error(`找不到 ${configuration} 的图点`);
    marker.scrollIntoView({ block: "center" });
    const { x, y, width, height } = marker.getBoundingClientRect();
    return { x: x + width / 2, y: y + height / 2 };
  }, name);
  for (const type of ["mousePressed", "mouseReleased"]) {
    await page.send("Input.dispatchMouseEvent", { type, ...position, button: "left", clickCount: 1 });
  }
  assert.equal(await page.evaluate(() => document.querySelector("#configuration-detail").open), true, "图点应打开详情");
}

function recommend(groups) {
  return groups.map((names, index) => [recommendationTypes[index], names]);
}

function formatMetrics({ effect, costCny, elapsedSeconds }) {
  return [[effect, 2], [costCny, 6], [elapsedSeconds, 3]].map(([value, maximumFractionDigits]) =>
    new Intl.NumberFormat("zh-CN", { maximumFractionDigits }).format(value));
}

function checkRealResults(actual, expected) {
  const { rows, recommendations } = expected;
  assert.deepEqual(actual.rows, rows.map(({ configuration, metrics, status }) =>
    [configuration.name, ...formatMetrics(metrics), statusLabels[status]]));
  assert.deepEqual(actual.recommendations, recommend(Object.values(recommendations).map(entries =>
    entries.map(({ configuration }) => configuration.name))));
  assert.equal(actual.chart, true, "帕累托图应可见");
  assert.equal(actual.sample, null, "默认页面应显示真实批次");
  for (const { configuration, metrics, status } of rows) {
    const point = actual.points.find(item => item.configurations.includes(`${configuration.name}，`));
    if (status === "over-limit") {
      assert.equal(point, undefined, `${configuration.name} 超限后应移出图表`);
    } else {
      const times = point?.time?.split(" · ")[0].split(" / ");
      assert.ok(times?.includes(`${formatMetrics(metrics)[2]} 秒`), `${configuration.name} 缺少可见的耗时标注`);
    }
  }
}

function verifyRealCoverage(snapshot, { batch, questions, comparable, rounds }) {
  const models = new Set(comparable.map(({ configuration }) => configuration.model));
  const firstRoundRecords = rounds[0].configurations.filter(entry => entry.included)
    .flatMap(entry => entry.observations.flatMap(({ records }) => records.filter(record => record.included)));
  const coverage = { models: models.size, configurations: comparable.length, questions: questions.length,
    firstRoundRecords: firstRoundRecords.length };
  const hasMinimum = !batch.sample && coverage.models >= 2 && coverage.configurations >= 3 &&
    coverage.questions === 3 && coverage.firstRoundRecords >= 9;
  assert.ok(hasMinimum, `真实批次至少需要两模型、三个订阅配置、三题九条首轮可比记录。实际覆盖 ${JSON.stringify(coverage)}`);
  const byModel = new Map();
  for (const { configuration } of comparable) {
    assert.equal(configuration.paid, true, `${configuration.name} 应为付费候选配置`);
    const identity = JSON.stringify([
      configuration.model, configuration.version, configuration.agent, configuration.channel,
      configuration.method, configuration.speed, configuration.serviceTier,
    ]);
    if (!byModel.has(identity)) byModel.set(identity, new Set());
    byModel.get(identity).add(configuration.effort);
  }
  assert.ok([...byModel.values()].some(efforts => efforts.size >= 2), "真实批次应包含同模型仅调整推理强度的两档配置");

  const includedRounds = new Set(rounds.filter(round => round.included).map(round => round.number));
  const verified = comparable.map(({ configuration, metrics }) => {
    // Use the declared scoring records as the oracle, independently of the app's summary.
    const records = snapshot.runs.filter(run => run.batch === batch.id && run.configuration === configuration.id &&
      includedRounds.has(run.round) && questions.some(question => question.id === run.question));
    const questionMeans = questions.map(({ id }) => {
      const scores = records.filter(run => run.question === id).map(run => run.scoring.score);
      assert.equal(scores.length, includedRounds.size, `${configuration.name} 的复算记录应覆盖全部纳入轮次`);
      return scores.reduce((sum, score) => sum + score, 0) / scores.length;
    });
    const expected = {
      effect: questionMeans.reduce((sum, score) => sum + score, 0) / questions.length,
      costCny: Math.max(...records.map(run => run.estimatedCny)),
      elapsedSeconds: Math.max(...records.map(run => run.elapsedSeconds)),
    };
    assert.deepEqual(metrics, expected, `${configuration.name} 的汇总指标与逐题复算不一致`);
    return { configuration: configuration.name, metrics: expected };
  });
  return { ...coverage, verified };
}

async function checkRealBatch(page, path, signal) {
  let real;
  await step("真实批次首屏", async () => {
    const delivered = await readFile(path);
    const snapshot = JSON.parse(delivered);
    const evaluation = evaluateBatch(snapshot);
    const coverage = verifyRealCoverage(snapshot, evaluation);
    const { batch, comparable } = evaluation;
    const unrestricted = selectCandidates(comparable);
    await loadBatch(page, "");
    const actual = await readResults(page);
    assert.deepEqual(actual.limits, ["", ""]);
    checkRealResults(actual, unrestricted);
    assert.equal(actual.chartOnScreen, true, "帕累托图应在首屏可见");
    assert.ok(actual.points.every(point => point.onScreen), "帕累托图的耗时标注应在首屏可见");
    await checkTimeLabelPaint(page);
    real = { delivered, batch, comparable, unrestricted };
    return { batch: batch.id, coverage, rows: actual.rows, recommendations: actual.recommendations,
      chartTimes: actual.points.map(point => point.time) };
  });
  const { delivered, batch, comparable, unrestricted } = real;

  await step("真实汇总值恰好达标并打开推荐详情", async () => {
    const boundary = unrestricted.rows.find(({ status, metrics }) =>
      status === "frontier" && metrics.costCny > 0 && metrics.elapsedSeconds > 0);
    assert.ok(boundary, "至少一个前沿配置需要正的费用和耗时才能验证双上限");
    const { costCny, elapsedSeconds } = boundary.metrics;
    await applyLimits(page, costCny, elapsedSeconds);
    const actual = await readResults(page);
    checkRealResults(actual, selectCandidates(comparable, { budgetCny: costCny, maxElapsedSeconds: elapsedSeconds }));
    assert.deepEqual(actual.limits, [String(costCny), String(elapsedSeconds)]);
    await openPoint(page, boundary.configuration.name);
    const samePoint = await page.evaluate(() => document.querySelector("#detail-title").innerText === "同一图点的候选配置");
    if (samePoint) {
      await page.evaluate(name => {
        [...document.querySelectorAll("#detail-content button")].find(button => button.innerText === name).click();
      }, boundary.configuration.name);
    }
    const detail = await page.evaluate(() => ({
      title: document.querySelector("#detail-title").innerText,
      text: document.querySelector("#detail-content").innerText,
    }));
    assert.equal(detail.title, boundary.configuration.name);
    for (const expected of [...formatMetrics(boundary.metrics), "推荐理由", "效果最好", batch.source,
      batch.dates.join("、"), "比较口径", "评分说明", "单题记录"]) {
      assert.ok(detail.text.includes(expected), `详情缺少「${expected}」`);
    }
    await click(page, "#configuration-detail header button");
    return { budget: costCny, elapsed: elapsedSeconds, rows: actual.rows, detail: detail.title, source: batch.source };
  });

  await step("真实批次收紧上限并清空恢复", async () => {
    const shortest = Math.min(...comparable.map(({ metrics }) => metrics.elapsedSeconds));
    const cheapest = Math.min(...comparable.map(({ metrics }) => metrics.costCny));
    assert.ok(shortest > 0 || cheapest > 0, "真实批次需要正的最低费用或耗时才能验证无可行候选");
    const limits = shortest > 0 ? ["", String(shortest / 2)] : [String(cheapest / 2), ""];
    await applyLimits(page, ...limits);
    const actual = await readResults(page);
    assert.deepEqual(actual.limits, limits);
    assert.match(actual.status, /没有可行候选.*请放宽或清空/);
    assert.deepEqual(actual.rows.map(row => row.at(-1)), comparable.map(() => "超限"));
    assert.deepEqual(actual.recommendations, []);
    assert.equal(actual.chart, false);
    await click(page, "#clear-limits");
    const cleared = await readResults(page);
    assert.deepEqual(cleared.limits, ["", ""]);
    checkRealResults(cleared, unrestricted);
    return { limits: actual.limits, status: actual.status };
  });

  await step("重新导出临时快照并刷新", async () => {
    await runCommand("python3", [exporter, "--output", path], { timeout: 15_000, signal });
    assert.ok(delivered.equals(await readFile(path)), "重导结果与交付快照不一致，请核对源表或刷新交付快照");
    await loadBatch(page);
    const actual = await readResults(page);
    checkRealResults(actual, unrestricted);
    await click(page, "#configuration-rows button");
    const detail = await page.evaluate(() => document.querySelector("#detail-content").innerText);
    assert.ok(detail.includes(batch.source), "刷新后详情应显示真实批次来源");
    await click(page, "#configuration-detail header button");
    return { batch: batch.id, source: batch.source, rows: actual.rows };
  });
}

const unrestrictedSample = {
  frontier: ["A", "B", "C", "D"], dominated: ["E"],
  recommendations: [["A"], ["B", "C", "D"], ["C", "D"]],
};

function sampleResults(actual, { frontier, dominated = [], overLimit = [], recommendations }) {
  const expected = { 前沿: frontier, 被支配: dominated, 超限: overLimit };
  assert.deepEqual(actual.rows.map(([name]) => name), ["A", "B", "C", "D", "E"]);
  for (const [status, names] of Object.entries(expected)) {
    assert.deepEqual(actual.rows.filter(row => row.at(-1) === status).map(([name]) => name), names);
  }
  assert.deepEqual(actual.recommendations, recommend(recommendations));
  return { limits: actual.limits, rows: actual.rows.map(row => [row[0], row.at(-1)]), recommendations: actual.recommendations };
}

async function checkSamples(page, path) {
  const sample = selectionSample();
  const writeSample = value => writeFile(path, JSON.stringify(value));
  await step("A 至 G 样例，区分支配、并列、缺测和免费配置", async () => {
    await writeSample(sample);
    await loadBatch(page, samplePage);
    const actual = await readResults(page);
    assert.equal(actual.sample, sampleLabel);
    assert.match(actual.incomplete, /F\s+.*用量凭证缺失/);
    assert.doesNotMatch(actual.incomplete, /^G$/m);
    assert.ok(actual.points.some(point => point.configurations.includes("E，被支配") && point.dashed));
    assert.ok(actual.points.some(point => point.configurations.includes("C，前沿") &&
      point.configurations.includes("D，前沿") && point.time === "20 秒 · 2 个"));
    await openPoint(page, "C");
    assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll("#detail-content li button")]
      .map(button => button.innerText)), ["C", "D"]);
    await click(page, "#configuration-detail header button");
    return { ...sampleResults(actual, unrestrictedSample), sample: actual.sample, incomplete: actual.incomplete };
  });

  const budgetBoundary = {
    frontier: ["B", "C", "D"], overLimit: ["A", "E"],
    recommendations: [["B"], ["B", "C", "D"], ["C", "D"]],
  };
  for (const [budget, elapsed, expected] of [
    ["0.20", "30", budgetBoundary],
    ["0.20", "", budgetBoundary],
    ["", "25", { frontier: ["A", "C", "D"], overLimit: ["B", "E"], recommendations: [["A"], ["C", "D"], ["C", "D"]] }],
  ]) {
    await step(`样例上限 预算 ${budget || "留空"}，耗时 ${elapsed || "留空"}`, async () => {
      await applyLimits(page, budget, elapsed);
      return sampleResults(await readResults(page), expected);
    });
  }

  await step("样例预算 0.19 元，无可行候选并清空恢复", async () => {
    await applyLimits(page, "0.19", "");
    const actual = await readResults(page);
    assert.deepEqual(actual.limits, ["0.19", ""]);
    assert.match(actual.status, /没有可行候选.*请放宽或清空/);
    assert.equal(actual.chart, false);
    assert.deepEqual(actual.recommendations, []);
    assert.deepEqual(actual.rows.map(row => row.at(-1)), Array(5).fill("超限"));
    await click(page, "#clear-limits");
    sampleResults(await readResults(page), unrestrictedSample);
    return actual.status;
  });

  await step("样例拒绝无效上限", async () => {
    const rejected = [];
    for (const invalid of ["0", "-1", "1e309", "abc"]) {
      for (const [field, bounds] of [["budget", [invalid, ""]], ["max-elapsed", ["", invalid]]]) {
        await applyLimits(page, ...bounds);
        const result = await page.evaluate(id => ({
          invalid: document.getElementById(id).getAttribute("aria-invalid"),
          focus: document.activeElement.id,
          hint: document.getElementById(`${id}-error`).getClientRects().length > 0 ?
            document.getElementById(`${id}-error`).innerText : null,
        }), field);
        assert.deepEqual(result, { invalid: "true", focus: field, hint: "请输入大于 0 的有限数值，或清空此项。" });
        rejected.push({ field, input: invalid, hint: result.hint });
      }
    }
    return rejected;
  });

  await step("样例仅有缺测配置 F", async () => {
    await writeSample({
      ...sample,
      configurations: sample.configurations.filter(({ id }) => id === "F"),
      runs: sample.runs.filter(({ configuration }) => configuration === "F"),
    });
    await loadBatch(page);
    async function checkMissing() {
      const result = await readResults(page);
      const status = await page.evaluate(() => document.querySelector("#status").getClientRects().length > 0 &&
        document.querySelector("#status").innerText);
      assert.equal(status, "当前评测无可比数据");
      assert.match(result.incomplete, /F\s+.*用量凭证缺失/);
      assert.deepEqual(result.recommendations, []);
      assert.equal(result.chart, false);
      return { limits: result.limits, status, incomplete: result.incomplete };
    }
    const initial = await checkMissing();
    await applyLimits(page, "0.20", "30");
    const applied = await checkMissing();
    await click(page, "#clear-limits");
    return { initial, applied, cleared: await checkMissing() };
  });

  const invalidScope = structuredClone(sample);
  invalidScope.batch.comparison.time = "last-attempt";
  for (const [label, fixture, expected] of [
    ["文件缺失", () => rm(path), /无法加载评测批次文件（HTTP 404）/],
    ["JSON 无效", () => writeFile(path, "{"), /无法解析评测批次 JSON/],
    ["共用口径无效", () => writeSample(invalidScope), /共用的调用渠道、方式、速度、费用、耗时或重试口径无效/],
  ]) {
    await step(`样例数据错误 · ${label}`, async () => {
      await fixture();
      await loadBatch(page);
      const result = await page.evaluate(() => ({
        status: document.querySelector("#status").innerText,
        statusVisible: document.querySelector("#status").getClientRects().length > 0,
        paused: document.querySelector("#results").hidden && document.querySelector("#recommendations").hidden,
      }));
      assert.equal(result.statusVisible, true);
      assert.equal(result.paused, true);
      assert.match(result.status, /^数据错误/);
      assert.match(result.status, expected);
      return result.status;
    });
  }
}

async function main(signal) {
  const temporary = await mkdtemp(join(tmpdir(), "pareto-svg-browser-"));
  const app = join(temporary, "app");
  let server;
  let page;
  try {
    await step("启动临时应用与 Chromium", async () => {
      await cp(appSource, app, { recursive: true });
      server = await serveApp(app, signal);
      page = await openLocalPage(temporary, server.url, signal);
      return { url: server.url, chromium: page.product, node: process.version };
    });
    await checkRealBatch(page, join(app, "data", "real.json"), signal);
    await checkSamples(page, join(app, "data", "verification.json"));
    await step("页面仅请求本机应用", () => {
      assert.deepEqual([...page.blockedRequests], [], "页面尝试请求其他地址");
    });
  } finally {
    if (page?.blockedRequests.size) console.error("已阻断的页面请求", [...page.blockedRequests]);
    await Promise.all([page?.stop(), server?.stop()]);
    await rm(temporary, { recursive: true, force: true, maxRetries: 3 });
  }
}

const controller = new AbortController();
const onInterrupt = () => controller.abort({ signal: "SIGINT", exitCode: 130 });
const onTerminate = () => controller.abort({ signal: "SIGTERM", exitCode: 143 });
process.once("SIGINT", onInterrupt);
process.once("SIGTERM", onTerminate);
try {
  await main(controller.signal);
  controller.signal.throwIfAborted();
  log("SVG 离线浏览器验收通过");
} catch (error) {
  if (controller.signal.aborted) {
    const { signal, exitCode } = controller.signal.reason;
    console.error(new Date().toISOString(), `验收中断（${signal}）`);
    process.exitCode = exitCode;
  } else {
    console.error(new Date().toISOString(), error);
    process.exitCode = 1;
  }
} finally {
  process.off("SIGINT", onInterrupt);
  process.off("SIGTERM", onTerminate);
}
