"""Export the local Codex subscription evaluation as a browser snapshot."""

import argparse
from decimal import Decimal, InvalidOperation
import json
from pathlib import Path
from tempfile import NamedTemporaryFile


ROOT = Path(__file__).resolve().parents[1]
DEFAULT_SOURCE = ROOT / ".scratch/svg-mvp/batch/source.json"
DEFAULT_OUTPUT = ROOT / "app/data/real.json"
RECORD_KEYS = ("batch", "round", "question", "configuration")


def read_json(path):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError) as error:
        raise ValueError(f"{path}: {error}") from error


def recorded(value, supplement):
    return supplement if value is None else value


def has_text(value):
    return isinstance(value, str) and bool(value.strip())


def turn_usage(events, thread_id, turn_id):
    for event in reversed(events):
        params = event.get("params", {})
        if (event.get("method") == "thread/tokenUsage/updated"
                and thread_id and params.get("threadId") == thread_id
                and turn_id and params.get("turnId") == turn_id):
            return params.get("tokenUsage", {}).get("last")
    return None


def valid_usage(usage):
    fields = ("inputTokens", "cachedInputTokens", "outputTokens")
    return (isinstance(usage, dict)
            and all(type(usage.get(field)) is int and 0 <= usage[field] < 2**53
                    for field in fields)
            and usage["cachedInputTokens"] <= usage["inputTokens"])


def attempt_credits(attempt, rates):
    usage = attempt["tokenUsage"]
    if not (rates and has_text(attempt["threadId"]) and has_text(attempt["turnId"]) and valid_usage(usage)):
        return None
    cached = usage["cachedInputTokens"]
    return ((usage["inputTokens"] - cached) * Decimal(str(rates["uncachedInput"]))
            + cached * Decimal(str(rates["cachedInput"]))
            + usage["outputTokens"] * Decimal(str(rates["output"]))) / 1_000_000


def export_attempt(raw, reference, number, single_attempt):
    thread_id = raw.get("thread", {}).get("id")
    turn_id = raw.get("turn_id")
    matching_ids = all(value is None or reference.get(field) in (None, value) for field, value in (
        ("threadId", thread_id), ("turnId", turn_id),
    ))
    manual = reference if matching_ids and has_text(reference.get("evidence")) else {}
    thread_id = recorded(thread_id, manual.get("threadId"))
    turn_id = recorded(turn_id, manual.get("turnId"))
    usage = turn_usage(raw.get("events", []), thread_id, turn_id)
    elapsed = raw.get("task_elapsed_seconds")
    if single_attempt:
        elapsed = recorded(elapsed, raw.get("elapsed_seconds"))
    attempt = {
        "number": number,
        "status": recorded(raw.get("status"), manual.get("status")),
        "startedUtc": recorded(raw.get("started_utc"), manual.get("startedUtc")),
        "endedUtc": recorded(raw.get("ended_utc"), manual.get("endedUtc")),
        "taskElapsedSeconds": recorded(elapsed, manual.get("taskElapsedSeconds")),
        "threadId": thread_id,
        "turnId": turn_id,
        "tokenUsage": recorded(usage, manual.get("tokenUsage")),
    }
    retryable = recorded(raw.get("retryable"), manual.get("retryable"))
    if isinstance(retryable, bool):
        attempt["retryable"] = retryable
    if reference.get("file"):
        attempt["file"] = reference["file"]
    if manual:
        attempt["evidence"] = manual["evidence"]
    return attempt


def evidence_mismatches(raw, run, number, configuration, question):
    reasons = []
    known_fields = {key: run[key] for key in RECORD_KEYS}
    known_fields["attempt"] = number
    if any(key in raw and raw[key] != value for key, value in known_fields.items()):
        reasons.append(f"第 {number} 次尝试的凭证与单题记录标识不一致。")

    thread = raw.get("thread", {})
    scope = {
        "model": recorded(thread.get("model"), raw.get("model")),
        "effort": recorded(thread.get("reasoningEffort"), raw.get("effort")),
        "channel": thread.get("modelProvider"),
        "serviceTier": thread.get("serviceTier"),
    }
    if any(value is not None and key in configuration and configuration[key] != value
           for key, value in scope.items()):
        reasons.append(f"第 {number} 次尝试的模型、推理强度或调用渠道与候选配置不一致。")
    if any(event.get("method") == "model/rerouted" for event in raw.get("events", [])):
        reasons.append(f"第 {number} 次尝试出现模型改派。")

    prompt = raw.get("turn_request", {}).get("params", {}).get("input")
    if question and prompt is not None and prompt != [{"type": "text", "text": question["prompt"]}]:
        reasons.append(f"第 {number} 次尝试发送的题面与评测批次不一致。")
    return reasons


def final_answer(raw):
    texts = [message["text"] for message in raw.get("messages", [])
             if message.get("type") == "agentMessage" and message.get("phase") == "final_answer"
             and has_text(message.get("text"))]
    return "\n\n".join(texts) if texts else None


def export_run(run, configuration, question, pricing, cny_per_credit, base):
    missing = list(run.get("missing", []))
    attempts, credits = [], []
    rates = pricing["ratesPerMillion"].get(configuration.get("model"))
    last_raw = {}
    references = run["attempts"]
    for index, reference in enumerate(references, start=1):
        path = reference.get("file")
        last_raw = read_json(base / path) if path else {}
        number = reference.get("number", index)
        mismatches = evidence_mismatches(last_raw, run, number, configuration, question)
        missing.extend(mismatches)
        attempt = export_attempt(last_raw, reference, number, len(references) == 1)
        if index < len(references) and attempt.get("retryable") is False:
            missing.append(f"第 {number} 次尝试不可重试，仍发起了后续尝试。")
        value = None if mismatches else attempt_credits(attempt, rates)
        attempt["estimatedCredits"] = float(value) if value is not None else None
        credits.append(value)
        attempts.append(attempt)

    last = attempts[-1] if attempts else {}
    status = recorded(last.get("status"), run.get("status"))
    started = attempts[0]["startedUtc"] if attempts else None
    completed, elapsed = None, None
    answer_file = run.get("rawAnswerFile")
    answer = run.get("rawAnswer") if has_text(run.get("rawAnswerEvidence")) else None
    if status == "completed":
        completed = last.get("endedUtc")
        elapsed = last.get("taskElapsedSeconds")
        answer_file = answer_file or last.get("file")
        answer_log = last_raw
        if answer_file and answer_file != last.get("file"):
            answer_log = read_json(base / answer_file)
            missing.extend(evidence_mismatches(answer_log, run, last.get("number"), configuration, question))
            if any(actual and expected and actual != expected for actual, expected in (
                (answer_log.get("thread", {}).get("id"), last.get("threadId")),
                (answer_log.get("turn_id"), last.get("turnId")),
            )):
                missing.append("原始回答的线程或轮次与完整返回的尝试不一致。")
        answer = recorded(final_answer(answer_log), answer)
        if not has_text(answer):
            missing.append("完整返回的原始产出缺失。")
        if not run.get("scoring"):
            missing.append("完整返回的人工评分缺失。")
        if started is None or completed is None or elapsed is None:
            missing.append("完整返回的任务计时凭证缺失。")
    else:
        missing.append("任务未完整返回。")

    total = sum(credits, Decimal(0)) if credits and all(value is not None for value in credits) else None
    if total is None:
        missing.append("缺少该模型费率或至少一次尝试缺少可核对的 token 凭证，无法估算费用。")
    return {
        **run,
        "status": status,
        "startedUtc": started,
        "completedUtc": completed,
        "elapsedSeconds": elapsed,
        "estimatedCredits": float(total) if total is not None else None,
        "estimatedCny": float(total * cny_per_credit) if total is not None else None,
        "attempts": attempts,
        "rawAnswerFile": answer_file,
        "rawAnswer": answer,
        "missing": list(dict.fromkeys(missing)),
    }


def build_snapshot(source_path):
    source = read_json(source_path)
    batch = source["batch"]
    try:
        batch["sourceFile"] = source_path.resolve().relative_to(ROOT).as_posix()
    except ValueError:
        batch["sourceFile"] = source_path.name
    comparison = batch["comparison"]
    comparison["costNote"] = comparison["cost"]
    comparison["timeNote"] = comparison["time"]
    comparison["cost"] = "credits-cny"
    comparison["time"] = "first-start-to-complete"
    pricing = comparison["pricing"]
    cny_per_credit = Decimal(str(pricing["usdPerCredit"])) * Decimal(str(pricing["cnyPerUsd"]))
    pricing["cnyPerCredit"] = float(cny_per_credit)
    configurations = {entry["id"]: entry for entry in source["configurations"]}
    questions = {entry["id"]: entry for entry in source["questions"]}
    return {
        "batch": batch,
        "configurations": source["configurations"],
        "questions": source["questions"],
        "runs": [
            export_run(run, configurations.get(run["configuration"], {}), questions.get(run["question"]),
                       pricing, cny_per_credit, source_path.parent)
            for run in source["runs"]
        ],
    }


def write_snapshot(path, snapshot):
    content = json.dumps(snapshot, ensure_ascii=False, indent=2, allow_nan=False) + "\n"
    temporary = None
    try:
        with NamedTemporaryFile(mode="w", encoding="utf-8", dir=path.parent, delete=False) as file:
            temporary = Path(file.name)
            file.write(content)
        temporary.replace(path)
    finally:
        if temporary and temporary.exists():
            temporary.unlink()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path, default=DEFAULT_SOURCE)
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT)
    args = parser.parse_args()
    try:
        snapshot = build_snapshot(args.source)
        write_snapshot(args.output, snapshot)
    except (OSError, ValueError, KeyError, TypeError, AttributeError, InvalidOperation) as error:
        parser.exit(1, f"导出评测快照失败：{error}\n")
    print(f"已导出 {snapshot['batch']['id']}，共 {len(snapshot['runs'])} 条单题记录 → {args.output}")


if __name__ == "__main__":
    main()
