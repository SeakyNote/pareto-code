import { evaluateBatch } from "./batch.mjs";

const byId = id => document.getElementById(id);
const metrics = [
  { key: "effect", title: "任务效果", label: "任务效果", unit: "分", digits: 2 },
  { key: "costCny", title: "本次评测单次最高估算费用", label: "费用", unit: "元", digits: 6 },
  { key: "elapsedSeconds", title: "本次评测单次最长耗时", label: "耗时", unit: "秒", digits: 3 },
];
const metricTitle = ({ title, unit }) => `${title}（${unit}）`;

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

function configurationButton(result, configuration) {
  const button = element("button", configuration.name, "config-button");
  button.type = "button";
  button.setAttribute("aria-haspopup", "dialog");
  button.addEventListener("click", () => openDetail(result, configuration));
  return button;
}

function roundName(round) {
  return round.number === 1 ? "首轮" : `复测第 ${round.number} 轮`;
}

function renderRound(result, round) {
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
    item.append(configurationButton(result, entry.configuration));
    if (entry.reasons.length > 0) item.append(listOf("ul", entry.reasons));
    entries.append(item);
  }
  if (entries.childElementCount > 0) details.append(entries);
  return details;
}

function render(result) {
  byId("sample-label").hidden = result.batch.sample !== true;
  const dates = byId("batch-dates");
  dates.textContent = `评测日期 ${result.batch.dates.join("、")}`;
  dates.hidden = false;

  const headings = byId("configuration-headings");
  for (const metric of metrics) {
    const heading = element("th", metricTitle(metric));
    heading.scope = "col";
    headings.append(heading);
  }
  for (const entry of result.comparable) {
    const row = element("tr");
    const name = element("th");
    name.scope = "row";
    name.append(configurationButton(result, entry.configuration));
    row.append(name, ...metrics.map(({ key, digits }) => element("td", number(entry.metrics[key], digits))));
    byId("configuration-rows").append(row);
  }

  for (const { configuration, reasons } of result.incomplete) {
    const item = element("li");
    item.append(configurationButton(result, configuration), listOf("ul", reasons));
    byId("incomplete-entries").append(item);
  }

  const rounds = byId("rounds");
  rounds.append(...result.rounds.map(round => renderRound(result, round)));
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
  byId("results").hidden = false;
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

  const tasks = section("题目");
  for (const question of questions) {
    const details = element("details");
    details.append(element("summary", question.title), element("p", question.prompt),
      element("h4", "硬性要求"), listOf("ol", question.hardRequirements));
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
      ["费用", "各次尝试的 token 按批次费率估算 credits，合计后按固定参考美元价值和汇率折算人民币。"],
      ["耗时", "以单调时钟计量从任务首次发起到完整结果返回的时间，包含重试等待。"],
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

function renderObservation({ question, records, reasons }) {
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
    observations.append(...entry.observations.map(renderObservation));
    details.append(observations);
    records.append(details);
  }
  return records;
}

function openDetail(result, configuration) {
  const dialog = byId("configuration-detail");
  const detail = byId("detail-content");
  const entry = result.comparable.find(row => row.configuration.id === configuration.id);
  const summary = section("汇总指标");
  if (entry) {
    summary.append(definitionList(metrics.map(metric => [
      metricTitle(metric), number(entry.metrics[metric.key], metric.digits),
    ])));
    summary.append(element("p", `纳入 ${entry.recordCount} 条记录，${entry.passedCount} 条通过合格门槛。`, "muted"));
  } else {
    summary.append(element("p", "此配置首轮有缺项，详见单题记录。"));
  }
  summary.append(element("p", [configuration.agent, configuration.model, configuration.version, configuration.effort]
    .filter(value => typeof value === "string").join(" · "), "muted"));

  byId("detail-title").textContent = configuration.name;
  detail.replaceChildren(summary, ...batchEvidence(result), recordEvidence(result, configuration));
  dialog.showModal();
  dialog.scrollTop = 0;
}

async function loadSnapshot() {
  let response;
  try {
    response = await fetch("./data/verification.json");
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
