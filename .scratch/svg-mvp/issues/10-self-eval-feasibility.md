# 核验 SVG 自建评测的候选配置与投入

Type: research
Labels: wayfinder:research
Status: resolved
Assignee: Codex research agent
Parent: ../map.md
Blocked by: 01, 02, 03

## Question

参赛方案拟使用的按用量计费 API 渠道能否提供至少两个模型和三个候选配置，其中同一模型版本能在其他条件一致时使用两个推理档位？在两条数据路线共用额度的余额内，是否能为这组配置取得九条可比的 SVG 评测记录？

先核验方案所列的 OpenRouter。依据可追溯的一手资料记录可用的模型版本、支持的推理参数、路由条件、计费依据以及采集费用和耗时所需的原始信息。用九条记录的最低规模估算调用量、花费和人工耗时，写明对输入、输出、失败重试和汇率的假设。理想覆盖或复测的开销按增量列出。

结论分别列明文档已证实的事实、估算和需要实测的未知项。若需要试跑，写明最小试跑配置、预计投入与能核验的指标。本票产出可行性证据和试跑方案，记录研究的实际耗时，计入数据准备共用的四小时。

## Dependencies

- [选择 SVG 评测数据路线与不可用时的退路](01-data-route.md#answer)
- [确定 SVG 任务效果的评分依据与可信边界](02-quality.md#answer)
- [确定候选配置覆盖与最小证据规模](03-candidates.md#answer)
- 付费模型的选型范围见[确定预算约束下的前沿计算与推荐规则](05-selection.md#选型范围与约束)。

## Answer

**公开资料支持最低覆盖所需的三个付费候选配置，实际评测能否取得九条可比记录仍待试跑。** 固定 OpenRouter 的 OpenAI 标准端点，同一版本 GPT-5.4 使用 `low` 和 `high` 两档，GPT-5.4 mini 使用 `low`。三个配置均使用本机直调、同一题面和计时规则。GPT-5.4 的两档仅改 `reasoning.effort`。正式试跑以网关回显核对上游版本与档位，并用响应和账单核对实际路由与扣费。[GPT-5.4 端点目录](https://openrouter.ai/api/v1/models/openai/gpt-5.4/endpoints) · [GPT-5.4 mini 端点目录](https://openrouter.ai/api/v1/models/openai/gpt-5.4-mini/endpoints) · [推理档位文档](https://openrouter.ai/docs/guides/best-practices/reasoning-tokens)

| 首轮最低覆盖 | 生成调用 | 第一次均完成的预计扣费或保守预留 | 预计或预留经过时间 |
| --- | ---: | ---: | ---: |
| 无重试 | 9 次 | 预计 3.70 元 | 61–109 分钟 |
| 全批共一次技术重试 | 10 次 | 预留 7.14 元 | 64–118 分钟 |
| 每条均用一次技术重试 | 18 次 | 预留 12.46 元 | 最多预留 211 分钟，另计到账等额外等待 |

表中按规划汇率 1 美元兑 7.20 元计算。若信用额度为零，Standard 银行卡按公开最低充值额和费用估算预付约 41.76 元，以实际结账为准。预付现金与模型逐次扣费分别记录，核对现金预算时同一笔本金只计一次。充值前先核实实际评测地点与账号的模型使用权限。OpenAI API 支持地区列表未列出中国大陆，公开端点条目无法证明本地可调用。[OpenRouter 充值及模型使用条款](https://openrouter.ai/terms/) · [Standard 充值费](https://openrouter.ai/blog/insights/governing-team-ai-spend/) · [OpenAI API 支持地区](https://developers.openai.com/api/docs/supported-countries)

最小试跑用同一道鹈鹕题验证三个候选配置，需 3 次调用，含技术重试最多 6 次。预计扣费 1.23 元，含重试预留 4.16 元，无重试经过时间预计 39–64 分钟。核对版本、档位、完整返回、逐次实扣和任务耗时，再按既定口径盲评。同一协议下取证齐全的试跑记录可计入九条。未能确认实际路由、档位或扣费时，或余额不足以完成九条时，按已确认的数据路线停止扩跑并记录缺口。[选择 SVG 评测数据路线与不可用时的退路](01-data-route.md#answer) · [确定数据可比条件与费用耗时汇总口径](04-comparability.md#answer)

2026-11-29 背景研究实际耗时 5 分 16 秒，含主会话复核和报告归档按经过时间共约 9 分钟，计入两条路线共用的四小时。已记账的 CodexRadar 研究约 2 分 7 秒，切换数据路线沿用同一额度。生成调用 0 次，充值和额外评测费用均为 0 元。[核验 CodexRadar SVG 快照能否通过数据路线门槛](09-codexradar-evidence.md#answer)

报告保存在本地研究分支 `research/svg-openrouter-self-eval-20261129`，提交 `45ee9e2`，仓库路径 `docs/research/svg-openrouter-self-eval-20261129.md`。[OpenRouter 自建 SVG 评测可行性](/tmp/pareto-svg-self-eval.7oCxMy/docs/research/svg-openrouter-self-eval-20261129.md)
