import { evaluateBatch } from "./batch.mjs";
import { renderParetoChart } from "./pareto-chart.mjs";
import { selectCandidates } from "./selection.mjs";

const byId = id => document.getElementById(id);
const metrics = [
  { key: "effect", title: "任务效果", label: "任务效果", unit: "分", digits: 2, recommendation: "效果最好" },
  { key: "costCny", title: "本次评测单次最高估算费用", label: "费用", unit: "元", digits: 6, recommendation: "费用最低" },
  { key: "elapsedSeconds", title: "本次评测单次最长耗时", label: "耗时", unit: "秒", digits: 3, recommendation: "耗时最短" },
];
const metricTitle = ({ title, unit }) => `${title}（${unit}）`;
const candidateStatuses = { frontier: "前沿", dominated: "被支配", "over-limit": "超限" };

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function number(value, digits) {
  return new Intl.NumberFormat("zh-CN", { maximumFractionDigits: digits }).format(value);
}

function definitionList(entries) {
  const list = element("dl");
  for (const [label, value] of entries) list.append(element("dt", label), element("dd", value));
  return list;
}

function listOf(tag, items) {
  const list = element(tag);
  list.append(...items.map(text => element("li", text)));
  return list;
}

function section(title) {
  const node = element("section");
  node.append(element("h3", title));
  return node;
}

function configurationButton(configuration, openConfiguration) {
  const button = element("button", configuration.name, "config-button");
  button.type = "button";
  button.setAttribute("aria-haspopup", "dialog");
  button.addEventListener("click", () => openConfiguration(configuration));
  return button;
}

function openChartPoint(entries, openConfiguration) {
  if (entries.length === 1) {
    openConfiguration(entries[0].configuration);
    return;
  }

  const title = "同一图点的候选配置";
  const list = element("ul", undefined, "entry-list");
  for (const { configuration, metrics, status } of entries) {
    const item = element("li");
    const button = configurationButton(configuration, selected => {
      openConfiguration(selected, () => {
        showDetail(title, [list]);
        button.focus();
      });
    });
    const elapsed = formatMetric("elapsedSeconds", metrics.elapsedSeconds);
    item.append(button, element("p", `${elapsed} · ${candidateStatuses[status]}`, "muted"));
    list.append(item);
  }
  showDetail(title, [list]);
}

function roundName(round) {
  return round.number === 1 ? "首轮" : `复测第 ${round.number} 轮`;
}

function renderRound(result, round, openConfiguration) {
  const details = element("details");
  const summary = element("summary");
  const heading = element("span", roundName(round), "round-heading");
  const partlyIncluded = round.number === 1 && result.incomplete.length > 0;
  const status = round.included ? (partlyIncluded ? "部分配置纳入汇总" : "纳入汇总") : "未纳入汇总";
  heading.append(element("span", status, round.included ? "round-status included" : "round-status"));
  summary.append(heading);
  details.append(summary);

  if (!round.included && round.number !== 1) {
    const reason = result.comparable.length === 0
      ? "首轮没有可比配置。"
      : "参与比较的配置须全部取得三题完整记录，复测才整轮纳入。";
    details.append(element("p", reason, "muted"));
  }
  const entries = element("ul", undefined, "entry-list");
  for (const entry of round.configurations) {
    const item = element("li");
    item.append(configurationButton(entry.configuration, openConfiguration));
    if (entry.reasons.length > 0) item.append(listOf("ul", entry.reasons));
    entries.append(item);
  }
  if (entries.childElementCount > 0) details.append(entries);
  return details;
}

/** @param {HTMLInputElement} input */
function validateLimit(input) {
  const text = input.value.trim();
  const decimal = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;
  const value = decimal.test(text) ? Number(text) : NaN;
  const invalid = text !== "" && (!Number.isFinite(value) || value <= 0);
  input.setAttribute("aria-invalid", String(invalid));
  byId(`${input.id}-error`).hidden = !invalid;
  if (invalid) return null;
  return text === "" ? undefined : value;
}

function gateEvidence({ passedCount, recordCount }) {
  return `${passedCount} 条通过合格门槛，共纳入 ${recordCount} 条记录。`;
}

function renderRecommendations(recommendations, openConfiguration) {
  const groups = [];
  for (const metric of metrics) {
    const entries = recommendations[metric.key];
    if (entries.length === 0) continue;
    const group = section(metric.recommendation);
    group.append(element("p", displayMetric(entries[0].metrics[metric.key], metric.digits, metric.unit)));
    const list = element("ul", undefined, "entry-list");
    for (const entry of entries) {
      const item = element("li");
      item.append(configurationButton(entry.configuration, openConfiguration),
        element("p", gateEvidence(entry), "muted"));
      list.append(item);
    }
    group.append(list);
    groups.push(group);
  }
  byId("recommendation-groups").replaceChildren(...groups);
  byId("recommendations").hidden = groups.length === 0;
}

function renderSelection(selection, limits, openConfiguration) {
  const { rows, recommendations } = selection;
  const feasible = rows.filter(row => row.status !== "over-limit");
  renderParetoChart(byId("pareto-chart"), feasible, {
    formatMetric,
    statuses: candidateStatuses,
    openPoint: entries => openChartPoint(entries, openConfiguration),
  });
  const table = byId("configuration-rows");
  table.replaceChildren();
  for (const entry of rows) {
    const row = element("tr");
    const name = element("th");
    name.scope = "row";
    name.append(configurationButton(entry.configuration, openConfiguration));
    row.append(name, ...metrics.map(({ key, digits }) => element("td", number(entry.metrics[key], digits))),
      element("td", candidateStatuses[entry.status]));
    table.append(row);
  }
  renderRecommendations(recommendations, openConfiguration);

  const applied = [];
  if (limits.budgetCny !== undefined) applied.push(`预算 ≤ ${limits.budgetCny} 元`);
  if (limits.maxElapsedSeconds !== undefined) applied.push(`耗时 ≤ ${limits.maxElapsedSeconds} 秒`);
  const messages = applied.length > 0 ? [`已应用 ${applied.join("、")}。`] : [];
  if (rows.length > 0 && feasible.length === 0) {
    messages.push("当前上限下没有可行候选。请放宽或清空上限。");
  }
  byId("selection-status").textContent = messages.join("");
}

function render(result) {
  byId("sample-label").hidden = result.batch.sample !== true;
  const dates = byId("batch-dates");
  dates.textContent = `评测日期 ${result.batch.dates.join("、")}`;
  dates.hidden = false;

  const headings = byId("configuration-headings");
  for (const title of [...metrics.map(metricTitle), "状态"]) {
    const heading = element("th", title);
    heading.scope = "col";
    headings.append(heading);
  }

  let selection;
  const openConfiguration = (configuration, returnToPoint) => openDetail(result, selection, configuration, returnToPoint);
  function applyLimits(limits = {}) {
    selection = selectCandidates(result.comparable, limits);
    renderSelection(selection, limits, openConfiguration);
  }

  const form = /** @type {HTMLFormElement} */ (byId("limits-form"));
  const budget = /** @type {HTMLInputElement} */ (byId("budget"));
  const maxElapsed = /** @type {HTMLInputElement} */ (byId("max-elapsed"));
  form.addEventListener("submit", event => {
    event.preventDefault();
    const budgetCny = validateLimit(budget);
    const maxElapsedSeconds = validateLimit(maxElapsed);
    if (budgetCny === null || maxElapsedSeconds === null) {
      const invalid = budgetCny === null ? budget : maxElapsed;
      invalid.focus();
      return;
    }
    applyLimits({ budgetCny, maxElapsedSeconds });
  });
  byId("clear-limits").addEventListener("click", () => {
    form.reset();
    validateLimit(budget);
    validateLimit(maxElapsed);
    applyLimits();
  });
  byId("results").hidden = false;
  applyLimits();

  for (const { configuration, reasons } of result.incomplete) {
    const item = element("li");
    item.append(configurationButton(configuration, openConfiguration), listOf("ul", reasons));
    byId("incomplete-entries").append(item);
  }

  const rounds = byId("rounds");
  rounds.append(...result.rounds.map(round => renderRound(result, round, openConfiguration)));
  if (result.unassigned.length > 0) {
    const details = element("details");
    const entries = element("ul", undefined, "entry-list");
    for (const { run, reasons } of result.unassigned) {
      const item = element("li");
      const fields = [["轮次", run.round], ["配置", run.configuration], ["题目", run.question]];
      const identity = fields.map(([label, value]) => {
        const name = typeof value === "string" || typeof value === "number" ? value : "缺失或无效";
        return `${label} ${name}`;
      });
      item.append(element("p", identity.join(" · ")), listOf("ul", reasons));
      entries.append(item);
    }
    details.append(element("summary", "无法对应本批次轮次、题目或候选配置的记录"), entries);
    rounds.append(details);
  }
  byId("incomplete").hidden = result.incomplete.length === 0;
  byId("comparable").hidden = result.comparable.length === 0;
  byId("status").hidden = result.comparable.length > 0;
  byId("status").textContent = "当前评测无可比数据";
}

function batchEvidence({ batch, questions }) {
  const { comparison } = batch;
  const { scoring, pricing } = comparison;
  const source = section("评测批次");
  source.append(definitionList([
    ["批次来源", batch.source],
    ["批次标识", batch.id],
    ["评测日期", batch.dates.join("、")],
  ]));
  if (batch.sourceFile) source.append(definitionList([["评测源表", batch.sourceFile]]));
  if (batch.protocol) source.append(definitionList([["评测协议文件", batch.protocol]]));
  if (batch.versionNote) source.append(element("p", batch.versionNote, "muted"));

  const tasks = section("题目");
  for (const question of questions) {
    const details = element("details");
    details.append(element("summary", question.title), element("p", question.prompt),
      element("h4", "硬性要求"), listOf("ol", question.hardRequirements));
    if (question.scoringNote) details.append(element("p", question.scoringNote));
    tasks.append(details);
  }

  const rubric = section("评分说明");
  rubric.append(element("p", scoring.procedure),
    listOf("ul", scoring.parts.map(({ label, maximum }) => `${label} ${maximum} 分`)),
    definitionList([
      ["评分规则版本", comparison.scoringVersion],
      ["评分档位", scoring.tiersPercent.map(percent => `${percent}%`).join("、")],
    ]));
  if (typeof scoring.reviewer === "string") rubric.append(element("p", `评分者 ${scoring.reviewer}`));

  const scope = section("比较口径");
  scope.append(
    element("p", "任务效果先按题平均，再将三题等权平均。费用和耗时分别取纳入记录的单次最高值。"),
    definitionList([
      ["渠道、调用方式和速度", [comparison.channel, comparison.method, comparison.speed].join(" · ")],
      ["超时与重试", `超时 ${comparison.timeoutSeconds} 秒，最多重试 ${comparison.retry.maxRetries} 次。${comparison.retry.rule}`],
      ["费用", comparison.costNote ?? "各次尝试的 token 按批次费率估算 credits，合计后按固定参考美元价值和汇率折算人民币。"],
      ["耗时", comparison.timeNote ?? "以单调时钟计量从任务首次发起到完整结果返回的时间，包含重试等待。"],
      ["费率依据", `${pricing.ratesSource}（${pricing.ratesDate}）`],
      ["参考美元价值", `${pricing.usdPerCredit} 美元／credit。${pricing.reference}`],
      ["人民币汇率", `1 美元 = ${pricing.cnyPerUsd} 元。${pricing.exchangeSource}（${pricing.exchangeDate}）`],
    ]),
  );
  return [source, tasks, rubric, scope];
}

function displayMetric(value, digits, unit) {
  return Number.isFinite(value) && value >= 0 ? `${number(value, digits)} ${unit}` : "缺测";
}

function formatMetric(key, value, withUnit = true) {
  const { digits, unit } = metrics.find(metric => metric.key === key);
  return withUnit ? displayMetric(value, digits, unit) : number(value, digits);
}

function renderAttempt(attempt, index) {
  const details = element("details");
  const fields = [
    ["凭证文件", attempt.file], ["补录凭证", attempt.evidence], ["状态", attempt.status],
    ["线程标识", attempt.threadId], ["轮次标识", attempt.turnId],
    ["发起时间（UTC）", attempt.startedUtc], ["结束时间（UTC）", attempt.endedUtc],
  ].filter(([, value]) => typeof value === "string" && value);
  const usage = attempt.tokenUsage;
  fields.push(
    ["未缓存输入 token", usage ? displayMetric(usage.inputTokens - usage.cachedInputTokens, 0, "个") : "缺测"],
    ["缓存输入 token", displayMetric(usage?.cachedInputTokens, 0, "个")],
    ["输出 token", displayMetric(usage?.outputTokens, 0, "个")],
    ["估算用量", displayMetric(attempt.estimatedCredits, 9, "credits")],
  );
  details.append(element("summary", `第 ${attempt.number ?? index + 1} 次尝试与用量凭证`), definitionList(fields));
  return details;
}

function renderRunEvidence(run, question, rubric) {
  const details = element("details");
  details.append(element("summary", "评分与取证"));
  const fields = [["估算用量", displayMetric(run.estimatedCredits, 9, "credits")]];
  if (run.rawAnswerFile) fields.push(["原始产出文件", run.rawAnswerFile]);
  if (run.rawAnswerEvidence) fields.push(["原始产出补录凭证", run.rawAnswerEvidence]);
  const { scoring } = run;
  if (typeof scoring?.passed === "boolean") fields.push(["合格门槛", scoring.passed ? "通过" : "未通过"]);
  if (scoring?.blindCode) fields.push(["盲评编号", scoring.blindCode]);
  if (scoring?.image) fields.push(["盲评图文件", scoring.image]);
  details.append(definitionList(fields));
  if (Array.isArray(scoring?.checks)) {
    details.append(listOf("ol", question.hardRequirements.map((requirement, index) => {
      const check = scoring.checks[index];
      const status = check === true ? "通过" : check === false ? "未通过" : "缺测";
      return `${requirement}（${status}）`;
    })));
  }
  if (Array.isArray(scoring?.parts)) {
    details.append(listOf("ul", rubric.parts.map(({ label, maximum }, index) =>
      `${label} ${displayMetric(scoring.parts[index], 0, "分")}／${maximum} 分`)));
  }
  if (Array.isArray(run.attempts)) {
    details.append(...run.attempts.filter(attempt => attempt && typeof attempt === "object").map(renderAttempt));
  }
  if (typeof run.rawAnswer === "string" && run.rawAnswer) {
    const answer = element("details");
    answer.append(element("summary", "查看原始产出"), element("pre", run.rawAnswer, "raw-answer"));
    details.append(answer);
  }
  return details;
}

function renderObservation({ question, records, reasons }, rubric) {
  const item = element("li");
  item.append(element("h4", question.title));
  if (reasons.length > 0) item.append(listOf("ul", reasons));
  for (const { run, included, reason } of records) {
    const recordMetrics = { effect: run.scoring?.score, costCny: run.estimatedCny, elapsedSeconds: run.elapsedSeconds };
    const values = metrics.map(({ key, label, digits, unit }) =>
      `${label} ${displayMetric(recordMetrics[key], digits, unit)}`);
    values.unshift(reason || (included ? "纳入汇总" : "未纳入汇总"));
    item.append(element("p", values.join(" · "), "record-values"));
    if (typeof run.scoring?.reason === "string") item.append(element("p", run.scoring.reason));
    item.append(renderRunEvidence(run, question, rubric));
  }
  return item;
}

function recordEvidence(result, configuration) {
  const records = section("单题记录");
  for (const round of result.rounds) {
    const entry = round.configurations.find(item => item.configuration.id === configuration.id);
    if (!entry) continue;
    const details = element("details");
    const { included } = entry;
    details.append(element("summary", `${roundName(round)} · ${included ? "纳入汇总" : "未纳入汇总"}`));
    if (entry.reasons.length > 0) {
      details.append(listOf("ul", entry.reasons));
    } else if (!included) {
      details.append(element("p", "本轮有参与比较的配置缺测，整轮记录暂未纳入汇总。", "muted"));
    }
    const observations = element("ul", undefined, "record-list");
    observations.append(...entry.observations.map(observation =>
      renderObservation(observation, result.batch.comparison.scoring)));
    details.append(observations);
    records.append(details);
  }
  return records;
}

function showDetail(title, contents) {
  const dialog = /** @type {HTMLDialogElement} */ (byId("configuration-detail"));
  byId("detail-title").textContent = title;
  byId("detail-content").replaceChildren(...contents);
  if (dialog.open) dialog.querySelector("button").focus();
  else dialog.showModal();
  dialog.scrollTop = 0;
}

function openDetail(result, selection, configuration, returnToPoint) {
  const entry = selection.rows.find(row => row.configuration.id === configuration.id);
  const summary = section("汇总指标");
  const reasons = [];
  if (entry) {
    const values = metrics.map(metric => [
      metricTitle(metric), number(entry.metrics[metric.key], metric.digits),
    ]);
    values.push(["状态", candidateStatuses[entry.status]]);
    summary.append(definitionList(values), element("p", gateEvidence(entry), "muted"));
    for (const metric of metrics) {
      const recommended = selection.recommendations[metric.key];
      if (!recommended.includes(entry)) continue;
      const rank = recommended.length > 1 ? "并列第一" : "第一";
      const value = displayMetric(entry.metrics[metric.key], metric.digits, metric.unit);
      reasons.push(`${metric.recommendation}。${metric.title} ${value}，在可行前沿中${rank}。${gateEvidence(entry)}`);
    }
  } else {
    summary.append(definitionList([["状态", "缺测"]]), element("p", "此配置首轮有缺项，详见单题记录。"));
  }
  summary.append(element("p", [configuration.agent, configuration.model, configuration.version, configuration.effort]
    .filter(value => typeof value === "string").join(" · "), "muted"));

  const evidence = batchEvidence(result);
  const [source] = evidence;
  source.tabIndex = -1;
  const entryButton = element("button", "查看批次来源与比较口径", "config-button");
  entryButton.type = "button";
  entryButton.addEventListener("click", () => {
    source.focus({ preventScroll: true });
    source.scrollIntoView({ block: "start" });
  });
  summary.append(entryButton);

  const sections = [summary];
  if (reasons.length > 0) {
    const recommendation = section("推荐理由");
    recommendation.append(listOf("ul", reasons));
    sections.push(recommendation);
  }
  const contents = [...sections, ...evidence, recordEvidence(result, configuration)];
  if (returnToPoint) {
    const back = element("button", "返回图点配置列表", "secondary-button chart-back");
    back.type = "button";
    back.addEventListener("click", returnToPoint);
    contents.unshift(back);
  }
  showDetail(configuration.name, contents);
}

async function loadSnapshot() {
  const useVerification = new URLSearchParams(location.search).get("data") === "verification";
  const path = useVerification ? "./data/verification.json" : "./data/real.json";
  let response;
  try {
    response = await fetch(path, { cache: "no-store" });
  } catch {
    throw new Error("无法加载评测批次文件。");
  }
  if (!response.ok) throw new Error(`无法加载评测批次文件（HTTP ${response.status}）。`);
  try {
    return await response.json();
  } catch {
    throw new Error("无法解析评测批次 JSON。");
  }
}

try {
  render(evaluateBatch(await loadSnapshot()));
} catch (error) {
  const status = byId("status");
  status.textContent = `数据错误。${error.message}`;
  status.classList.add("error");
  status.hidden = false;
  byId("results").hidden = true;
}
