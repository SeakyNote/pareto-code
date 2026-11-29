const isObject = value => value !== null && typeof value === "object" && !Array.isArray(value);
const isText = value => typeof value === "string" && value.trim() !== "";
const isNonnegative = value => Number.isFinite(value) && value >= 0;
const isPositive = value => Number.isFinite(value) && value > 0;
const isDate = value => {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString().startsWith(value);
};
const timestamp = value => isText(value) ? Date.parse(value) : NaN;
const sum = values => values.reduce((total, value) => total + value, 0);
const average = values => sum(values) / values.length;
const sameScope = ["channel", "method", "speed"];

function requireValid(condition, message) {
  if (!condition) throw new Error(message);
}

function uniqueIds(items) {
  return items.every(item => isObject(item) && isText(item.id)) &&
    new Set(items.map(item => item.id)).size === items.length;
}

function validRates(rates) {
  return isObject(rates) && ["uncachedInput", "cachedInput", "output"].every(
    field => isNonnegative(rates[field]),
  );
}

function validateBatch(snapshot) {
  requireValid(isObject(snapshot) && isObject(snapshot.batch), "缺少评测批次信息。");
  const { batch, questions, configurations, runs } = snapshot;
  const { comparison, dates, rounds } = batch;
  requireValid(isText(batch.id) && batch.scenario === "SVG 绘图" && isText(batch.source) &&
    Array.isArray(dates) && dates.length > 0 && dates.every(isDate), "评测批次的标识、场景、来源或日期无效。");
  requireValid(Array.isArray(rounds) && rounds[0] === 1 && new Set(rounds).size === rounds.length &&
    rounds.every(number => Number.isSafeInteger(number) && number > 0), "评测轮次无效，须包含首轮及唯一的轮次编号。");
  requireValid(Array.isArray(questions) && questions.length === 3 && uniqueIds(questions) &&
    questions.every(question => isText(question.title) && isText(question.prompt) &&
      Array.isArray(question.hardRequirements) && question.hardRequirements.length > 0 &&
      question.hardRequirements.every(isText)), "批次须包含三道不同的题目及其题面和硬性要求。");
  requireValid(Array.isArray(configurations) && uniqueIds(configurations) &&
    configurations.every(configuration => isText(configuration.name) && typeof configuration.paid === "boolean"),
  "候选配置的标识、名称或订阅标记无效。");
  requireValid(Array.isArray(runs) && runs.every(isObject), "单题记录列表无效。");

  requireValid(isObject(comparison) && sameScope.every(field => isText(comparison[field])) &&
    comparison.cost === "credits-cny" && comparison.time === "first-start-to-complete" &&
    isPositive(comparison.timeoutSeconds) && isObject(comparison.retry) &&
    [0, 1].includes(comparison.retry.maxRetries) && isText(comparison.retry.rule),
  "共用的调用渠道、方式、速度、费用、耗时或重试口径无效。");
  const { scoring, pricing } = comparison;
  requireValid(comparison.scoringVersion === "svg-quality-v1" && isObject(scoring) && isText(scoring.procedure) &&
    Array.isArray(scoring.parts) && scoring.parts.length === 3 && uniqueIds(scoring.parts) &&
    scoring.parts.every((part, index) => isText(part.label) && part.maximum === [40, 40, 20][index]) &&
    Array.isArray(scoring.tiersPercent) && scoring.tiersPercent.join(",") === "0,25,50,75,100" &&
    scoring.tiersPercent.every(Number.isInteger), "共用评分规则无效。");
  requireValid(isObject(pricing) && isPositive(pricing.usdPerCredit) && isText(pricing.reference) &&
    isPositive(pricing.cnyPerUsd) && isObject(pricing.ratesPerMillion) &&
    Object.keys(pricing.ratesPerMillion).length > 0 &&
    Object.values(pricing.ratesPerMillion).every(validRates) &&
    isText(pricing.ratesSource) && isDate(pricing.ratesDate) &&
    isText(pricing.exchangeSource) && isDate(pricing.exchangeDate), "共用费率、参考美元价值或人民币汇率无效。");
}

function validScore(scoring, question, rubric) {
  if (!isObject(scoring) || typeof scoring.passed !== "boolean" || !isText(scoring.reason) ||
    !Array.isArray(scoring.checks) || scoring.checks.length !== question.hardRequirements.length ||
    !scoring.checks.every(check => typeof check === "boolean") ||
    scoring.passed !== scoring.checks.every(Boolean)) return false;
  if (!scoring.passed) return scoring.score === 0;

  return Array.isArray(scoring.parts) && scoring.parts.length === rubric.parts.length &&
    scoring.parts.every((score, index) =>
      rubric.tiersPercent.some(percent => score === rubric.parts[index].maximum * percent / 100)) &&
    scoring.score === sum(scoring.parts);
}

function hasTokenEvidence(attempt) {
  if (!isObject(attempt) || !isText(attempt.threadId) || !isText(attempt.turnId)) return false;
  const { tokenUsage } = attempt;
  return isObject(tokenUsage) && ["inputTokens", "cachedInputTokens", "outputTokens"].every(
    field => Number.isSafeInteger(tokenUsage[field]) && tokenUsage[field] >= 0,
  ) && tokenUsage.cachedInputTokens <= tokenUsage.inputTokens;
}

function agreesWithUsage(run, pricing, rates) {
  const credits = sum(run.attempts.map(({ tokenUsage }) => {
    const { inputTokens, cachedInputTokens, outputTokens } = tokenUsage;
    return ((inputTokens - cachedInputTokens) * rates.uncachedInput +
      cachedInputTokens * rates.cachedInput + outputTokens * rates.output) / 1_000_000;
  }));
  const close = (observed, expected) => Number.isFinite(expected) &&
    Math.abs(observed - expected) <= Number.EPSILON * 8 * Math.max(1, expected);
  return close(run.estimatedCredits, credits) &&
    close(run.estimatedCny, credits * pricing.usdPerCredit * pricing.cnyPerUsd);
}

function recordReasons(run, question, configuration, comparison) {
  const reasons = [];
  if (run.status !== "completed") {
    reasons.push("未完整返回，任务效果缺测。");
  } else if (!validScore(run.scoring, question, comparison.scoring)) {
    reasons.push("任务效果的评分缺失或无效。");
  }
  if (!Array.isArray(run.attempts) || run.attempts.length === 0 || !run.attempts.every(hasTokenEvidence)) {
    reasons.push("人民币等价费用缺测，同次任务的用量凭证缺失或无效。");
  } else if (!isNonnegative(run.estimatedCny) || !isNonnegative(run.estimatedCredits)) {
    reasons.push("估算 credits 或人民币等价费用缺失或无效。");
  } else {
    const rates = comparison.pricing.ratesPerMillion;
    if (isText(configuration.model) && Object.hasOwn(rates, configuration.model) &&
      !agreesWithUsage(run, comparison.pricing, rates[configuration.model])) {
      reasons.push("调用费用估算与同次任务的用量凭证不一致。");
    }
  }
  const attempts = Array.isArray(run.attempts) ? run.attempts : [];
  if (attempts.length > 1 + comparison.retry.maxRetries) reasons.push("尝试次数超过批次重试上限。");
  const started = timestamp(run.startedUtc);
  const completed = timestamp(run.completedUtc);
  const completedAttempt = attempts.at(-1);
  if (run.status === "completed" && (completedAttempt?.status !== "completed" ||
    attempts.slice(0, -1).some(attempt => attempt?.status === "completed") ||
    timestamp(attempts[0]?.startedUtc) !== started ||
    timestamp(completedAttempt.endedUtc) !== completed ||
    completedAttempt.taskElapsedSeconds !== run.elapsedSeconds)) {
    reasons.push("任务耗时与同次任务的计时凭证不一致或计时凭证缺失。");
  }
  if (!isNonnegative(run.elapsedSeconds) || !Number.isFinite(started) ||
    !Number.isFinite(completed) || started > completed) {
    reasons.push("从发起到完整返回的耗时缺失或无效。");
  } else if (run.elapsedSeconds > comparison.timeoutSeconds) {
    reasons.push("任务耗时超过批次总超时。");
  }
  if (Array.isArray(run.missing)) reasons.push(...run.missing.filter(isText));
  return [...new Set(reasons)];
}

function inspectQuestion(runs, batch, configuration, question, round) {
  const matchingRecords = runs.filter(run => run.round === round &&
    run.configuration === configuration.id && run.question === question.id);
  const batchRecords = matchingRecords.filter(run => run.batch === batch.id);
  let reasons;
  if (batchRecords.length === 1) {
    reasons = recordReasons(batchRecords[0], question, configuration, batch.comparison);
  } else if (batchRecords.length > 1) {
    reasons = ["同题存在多条本批次记录。"];
  } else {
    reasons = [matchingRecords.length ? "记录来自其他评测批次。" : "缺少单题记录。"];
  }
  const records = matchingRecords.map(run => ({
    run,
    reason: run.batch !== batch.id ? "记录来自其他评测批次" : "",
  }));
  return { question, records, reasons };
}

function inspectConfiguration(snapshot, configuration, round) {
  const { batch, questions, runs } = snapshot;
  const observations = questions.map(question => inspectQuestion(runs, batch, configuration, question, round));
  const reasons = observations.flatMap(({ question, reasons }) =>
    reasons.map(reason => `${question.title}：${reason}`));
  if (!sameScope.every(field => configuration[field] === batch.comparison[field])) {
    reasons.unshift("配置的调用渠道、方式或速度与批次口径不一致。");
  }
  if (!["agent", "model", "version", "effort"].every(field => isText(configuration[field]))) {
    reasons.unshift("配置的 Agent、模型、版本或推理强度缺失。");
  }
  const rates = batch.comparison.pricing.ratesPerMillion;
  if (isText(configuration.model) && !Object.hasOwn(rates, configuration.model)) {
    reasons.unshift("共用费率表缺少此模型的费率。");
  }
  return { configuration, observations, reasons };
}

function roundResult(number, included, configurations) {
  for (const entry of configurations) {
    entry.included = included && entry.reasons.length === 0;
    for (const { records } of entry.observations) {
      for (const record of records) record.included = entry.included && !record.reason;
    }
  }
  return { number, included, configurations };
}

function summarize(configuration, includedRounds, questions) {
  const runs = includedRounds.flatMap(round => {
    const { observations } = round.configurations.find(entry => entry.configuration === configuration);
    return observations.flatMap(({ records }) => records.filter(record => record.included).map(record => record.run));
  });

  return {
    configuration,
    metrics: {
      effect: average(questions.map(question =>
        average(runs.filter(run => run.question === question.id).map(run => run.scoring.score)))),
      costCny: Math.max(...runs.map(run => run.estimatedCny)),
      elapsedSeconds: Math.max(...runs.map(run => run.elapsedSeconds)),
    },
    passedCount: runs.filter(run => run.scoring.passed).length,
    recordCount: runs.length,
  };
}

function unassignedRecords({ batch, configurations, questions, runs }) {
  const configurationIds = new Set(configurations.map(configuration => configuration.id));
  const questionIds = new Set(questions.map(question => question.id));
  const rounds = new Set(batch.rounds);
  const unassigned = [];
  for (const run of runs) {
    if (run.batch !== batch.id) continue;
    const reasons = [];
    if (!rounds.has(run.round)) reasons.push("批次未声明此轮次。");
    if (!questionIds.has(run.question)) reasons.push("批次未声明此题目。");
    if (!configurationIds.has(run.configuration)) reasons.push("批次未声明此候选配置。");
    if (reasons.length > 0) unassigned.push({ run, reasons });
  }
  return unassigned;
}

export function evaluateBatch(snapshot) {
  validateBatch(snapshot);
  const { batch, configurations, questions } = snapshot;
  const first = configurations.filter(configuration => configuration.paid).map(configuration =>
    inspectConfiguration(snapshot, configuration, 1));
  const incomplete = first.filter(entry => entry.reasons.length > 0);
  const participants = first.filter(entry => entry.reasons.length === 0).map(entry => entry.configuration);
  const rounds = [roundResult(1, participants.length > 0, first)];
  for (const number of batch.rounds.slice(1)) {
    const entries = participants.map(configuration => inspectConfiguration(snapshot, configuration, number));
    const excluded = incomplete.map(({ configuration }) => inspectConfiguration(snapshot, configuration, number))
      .filter(entry => entry.observations.some(observation => observation.records.length > 0));
    for (const entry of excluded) entry.reasons.unshift("首轮缺项，未参与比较。");
    rounds.push(roundResult(
      number,
      entries.length > 0 && entries.every(entry => entry.reasons.length === 0),
      [...entries, ...excluded],
    ));
  }
  const included = rounds.filter(round => round.included);
  const comparable = participants.map(configuration => summarize(configuration, included, questions));
  return { batch, questions, comparable, incomplete, rounds, unassigned: unassignedRecords(snapshot) };
}
