# SVG 选型 MVP 离线验收与演示记录

2026-11-29 在当前本机（Arch Linux x86_64、Python 3.14.10、Chromium 158.0.8127.88 无头模式）完成浏览器预演。使用仅启用回环网卡的独立网络命名空间按 README 启动服务，浏览器禁用缓存，页面外部请求数为 0。真实批次走查与样例矩阵均通过。下表编号对应运行记录中的核对项。[实施工单](issues/17-acceptance-and-demo.md) · [验收规格](spec.md#验收证据) · [运行证据](acceptance-evidence.txt)

可从仓库根目录运行 `node scripts/check-svg-browser.mjs` 重跑真实批次与样例的浏览器检查，并生成带时间戳的验收输出。[重跑说明](../../README.md#重跑离线浏览器验收)

## 真实批次与独立复算

| 输入 | 预期 | 实际 | 结果及证据 |
| --- | --- | --- | --- |
| 核对批次源表、原始事件和默认快照 | 两模型、三个订阅候选配置、三题九条可比记录。Sol 两档仅改变推理强度 | 首轮覆盖 GPT-6.2 Sol low、GPT-6.2 Sol high、GPT-6 Luna low 各三题，九条均有完整返回、评分、费用与计时。Sol 两档使用同一模型及可见版本、Agent、渠道、方式、标准速度和服务档；实跑回显仅推理档位不同 | 通过。[源表](batch/source.json) · [默认快照](../../app/data/real.json) · [D1–D2](acceptance-evidence.txt) |
| 抽查 Sol low 猫题 | 可沿同次任务找到盲评、用量、计时和原始 SVG | 盲评 B 通过两项硬性要求，内容、布局、视觉分项为 40、40、15，共 95 分。原始记录中相同线程和轮次的 `thread/tokenUsage/updated` 提供用量，`turn/completed` 确认完整返回，`messages` 留存最终 SVG。UTC 发起和结束时间为 10:56:49.406、10:57:27.851，协议使用单调时钟记录 38.44496510599993 秒 | 通过。[猫题盲评图](batch/blind/cat.png) · [猫题原始记录](batch/runs/cat-sol-low-1.json) · [D2](acceptance-evidence.txt) |
| 用猫题原始 token 与冻结费率独立复算费用，再对 Sol low 三题独立汇总 | 与快照和页面的单题及配置指标对齐 | 未缓存输入 16,343 − 11,392 = 4,951，缓存输入 11,392，输出 1,610。`(4951 × 50 + 11392 × 2.5 + 1610 × 250) ÷ 1000000 = 0.67853` credits，再乘 `0.04 × 6.7075` 得 0.182049599 元。三题分别为 100、95、95 分，等权结果为 290 ÷ 3。费用与耗时最高值都来自猫题，为 0.182049599 元及 38.44496510599993 秒。页面显示 96.67 分、0.18205 元、38.445 秒 | 通过。[冻结协议](pilot/protocol.md#评分与费用) · [评分表和费率](batch/source.json) · [D2–D3、R1](acceptance-evidence.txt) |

## 本机演示顺序

在仓库根目录执行 `cd app`，再执行 `python3 -m http.server 8000 --bind 127.0.0.1 --directory .`，打开 <http://127.0.0.1:8000/>。下表的三项推荐依次为效果最好、费用最低、耗时最短。[启动说明](../../README.md#本机查看-svg-评测)

| 输入或操作 | 预期 | 实际 | 结果及证据 |
| --- | --- | --- | --- |
| 离线启动，打开默认地址并清空上限 | 加载真实批次，默认展开图，显示全部可比配置及三类推荐 | 首页与真实快照均返回 HTTP 200，三配置均为前沿，图上有三个实线点及耗时标注。推荐依次为 Sol high、Luna low、Luna low | 通过。[N0–N1、R0–R1](acceptance-evidence.txt) |
| 应用预算 **0.182049599 元**、最长耗时 **38.44496510599993 秒** | Sol low 恰好满足两个上限，Luna low 可行，Sol high 超限 | 图上保留 Sol low、Luna low 两个前沿点，表中 Sol high 超限。推荐变为 Sol low、Luna low、Luna low | 通过。[R2](acceptance-evidence.txt) |
| 点击图中的 Sol low，再点「查看批次来源与比较口径」，展开猫题取证 | 可读到指标、推荐理由、来源、日期、口径和单题证据 | 详情为 96.67 分、0.18205 元、38.445 秒，效果在可行前沿中第一，3 条通过合格门槛，共纳入 3 条。来源「本项目自建评测」，日期 2026-11-29，显示三题、评分版本 `svg-quality-v1`、费用与耗时及汇总口径。来源按钮定位到批次；猫题可展开查看用量凭证及最终 SVG | 通过。[R3](acceptance-evidence.txt) · [猫题原始记录](batch/runs/cat-sol-low-1.json) |
| 保持耗时上限，把预算收紧到 **0.007699 元**，随后清空上限 | 最低完整费用 0.00769927095 元仍超限。保留上限并提示放宽或清空，清空后恢复 | 三配置均超限，保留两个输入，提示「当前上限下没有可行候选。请放宽或清空上限。」图和推荐隐藏。清空后恢复三个图点及无上限推荐 | 通过。[D3、R4–R5](acceptance-evidence.txt) |
| 在仓库根目录执行 `python3 scripts/export-svg-snapshot.py`，刷新默认页 | 从真实源表重导九条记录，刷新后指标与来源一致 | 导出成功，`app/data/real.json` 与交付文件逐字节一致，刷新后三配置汇总、三类推荐、来源、评测日期和 Sol low 猫题一致 | 通过。[导出说明](../../README.md#更新真实评测快照) · [D4、R6](acceptance-evidence.txt) |
| 从仓库逐一打开交付物 | 静态应用、真实批次及来源说明、导出命令、README、验收记录均可取得 | 应用通过本机服务打开，批次与原始证据在仓库内，导出按 README 成功执行，本页与运行证据可从 README 找到 | 通过。[应用](../../app/index.html) · [真实批次说明](batch/README.md) · [导出脚本](../../scripts/export-svg-snapshot.py) · [README](../../README.md) · [运行证据](acceptance-evidence.txt) |

## A 至 G 核对样例

真实批次的三个候选均为前沿且三类推荐没有并列。预演在 `?data=verification` 入口加载工单 05 的 A 至 G 样例，页首显示「核对样例 · 假设数据」。运行时通过 Chromium 拦截该入口的样例 JSON 请求并返回测试夹具，F 单配置和三种文件错误也通过同一请求复现。人工复核时，从仓库根目录执行下方命令，再在临时应用副本目录按 README 启动并打开 `?data=verification`。[样例定义](issues/05-selection.md#核对示例) · [A 至 G 夹具](../../tests/fixtures/selection.mjs) · [S0](acceptance-evidence.txt)

```sh
pareto_demo_dir="$(mktemp -d)"
cp -R app "$pareto_demo_dir/app"
node --input-type=module -e 'import { selectionSample } from "./tests/fixtures/selection.mjs"; console.log(JSON.stringify(selectionSample()))' \
  > "$pareto_demo_dir/app/data/verification.json"
cd "$pareto_demo_dir/app"
```

| 输入或操作 | 预期 | 实际 | 结果及证据 |
| --- | --- | --- | --- |
| 两项留空，点开 C/D 共用图点 | A、B、C、D 在前沿，E 被支配，F 缺项，免费 G 排除。推荐 A／B、C、D／C、D | 前沿及推荐一致。E 为虚线点；C/D 共用同一点，各自可打开并显示并列第一；F 显示鹈鹕题用量凭证缺失，配置表及缺项列表无 G | 通过。[S1](acceptance-evidence.txt) |
| 预算 0.20 元，最长耗时 30 秒 | B 同时恰好达标，未舍入费用为 0.204 元的 A 超限。前沿 B、C、D，推荐 B／B、C、D／C、D | B、C、D 为前沿，A、E 超限，推荐与预期一致 | 通过。[S2](acceptance-evidence.txt) |
| 仅预算 0.20 元 | 前沿和推荐与双上限相同，C/D 均保留 | 前沿 B、C、D，A、E 超限，推荐 B／B、C、D／C、D | 通过。[S3](acceptance-evidence.txt) |
| 仅最长耗时 25 秒 | A 恰好达标，前沿 A、C、D，推荐 A／C、D／C、D | A、C、D 为前沿，B、E 超限，推荐与预期一致 | 通过。[S4](acceptance-evidence.txt) |
| 仅预算 0.19 元，再清空 | 无可行候选，保留输入并提示放宽或清空，无推荐，清空后恢复 | 五项均超限，保留 0.19，无图及推荐，显示无可行候选提示。清空后恢复四个前沿配置和初始推荐 | 通过。[S5–S6](acceptance-evidence.txt) |
| 预算或耗时各输入 0，另测 −1、`1e309`、`abc` | 就地提示对应项须填写大于 0 的有限数值或清空 | 各输入均就地提示「请输入大于 0 的有限数值，或清空此项」，焦点落在无效项 | 通过。[S7](acceptance-evidence.txt) |
| 批次只保留 F 的配置及三条记录，应用并清空上限 | 显示「当前评测无可比数据」及费用证据缺项，清空后状态相同，无推荐 | 提示一致，缺项列表显示 F 的用量凭证缺失，无图与推荐，应用和清空均维持该状态 | 通过。[S8](acceptance-evidence.txt) |
| 快照请求返回 HTTP 404 | 显示批次文件加载错误，暂停推荐 | 显示「数据错误。无法加载评测批次文件（HTTP 404）。」并隐藏结果区 | 通过。[S9](acceptance-evidence.txt) |
| 快照返回非法 JSON（`{`） | 显示解析错误，暂停推荐 | 显示「数据错误。无法解析评测批次 JSON。」并隐藏结果区 | 通过。[S10](acceptance-evidence.txt) |
| 将样例共用计时口径 `batch.comparison.time` 改为 `last-attempt` | 显示共用口径错误，暂停推荐 | 显示「数据错误。共用的调用渠道、方式、速度、费用、耗时或重试口径无效。」并隐藏结果区 | 通过。[S11](acceptance-evidence.txt) |
| 选型精度测试 P/Q/R 的显示值接近而原始指标不同 | Q 被 P 支配，效果并列为 P/R，费用最低为 P，耗时最短为 R。预算 0.20 排除 R；耗时 29.9999999 排除 P/Q | 现有选型测试逐项断言通过 | 通过。[选型测试](../../tests/selection.test.mjs) |

## 投入核对

数据准备取源表中已登记的经过时间，其中 CodexRadar 日期以原核验记录的 11 月 7 日为准，源表该行填的是 11 月 29 日。实现与修复取连续实施提交之间的墙钟区间估算，包含各区间内等待。验收用本次工单的工作时段估算。历史人工净用时仅能按现存的经过时间凭证估算。

| 日期 | 事项 | 用时 | 额外评测现金支出 | 凭证 |
| --- | --- | ---: | ---: | --- |
| 2026-11-07 | CodexRadar 数据核验 | 约 2 分 7 秒 | 0 元 | [核验记录](issues/09-codexradar-evidence.md#answer) |
| 2026-11-29 | OpenRouter 可行性研究 | 约 9 分 | 0 元 | [研究记录](issues/10-self-eval-feasibility.md#answer) |
| 2026-11-29 | 预检、鹈鹕题试跑、盲评与整理 | 约 17 分 | 0 元 | [试跑投入](issues/11-pilot-self-eval.md#投入与继续决定) |
| 2026-11-29 | 早先补跑、盲评与源表首次整理 | 约 9 分 | 0 元 | [未纳入记录](batch/excluded-collection.json) · [源表投入](batch/source.json) |
| 2026-11-29 | 证据复核、补跑、统一盲评及归档 | 约 13 分 | 0 元 | [批次投入](batch/README.md#取证与投入) |
| 2026-11-29 | 工单 13–16 实现、验证和修复 | 约 1 小时 1 分 37 秒 | 0 元 | 19:05:55 至 20:07:32（北京时间）。[实现提交时间](acceptance-evidence.txt) |
| 2026-11-29 | 工单 17 独立复算、离线预演、测试和归档 | 约 10 分 | 0 元 | 约 20:10 至 20:20（北京时间）。[本工单](issues/17-acceptance-and-demo.md) · [运行证据](acceptance-evidence.txt) |

全部 15 次评测调用累计估算 8.4404455 credits，其中六次来自未纳入比较的历史用量小结。Plus 用量折算后计入评测预算约 2.26 元，预算余额约 97.74 元，实际额外现金支出 0 元。[评测费用台账](batch/README.md#评测费用台账)

| 输入 | 预期 | 实际 | 结果 |
| --- | --- | --- | --- |
| 数据准备（含外部路线核验） | ≤ 4 小时 | 约 50 分 7 秒 | 通过 |
| 数据准备、实现修复、验收演示合计 | ≤ 20 小时 | 约 2 小时 2 分 | 按现有凭证估算通过 |
| 项目评测预算支出（含 Plus 折算） | ≤ 100 元 | 约 2.26 元 | 通过 |

本轮交付规模为三个候选配置、首轮三题、九条真实记录。按照已登记投入估算，无需启动止损。[止损顺序](spec.md#演示与止损)

## 预演观察

本次由 Codex 在当前机器执行浏览器预演，包含查看前沿、操作预算、点击推荐配置图点和追溯猫题凭证。试用者反馈项未触发，本次记录只包含本机预演观察。[R1–R5](acceptance-evidence.txt)
