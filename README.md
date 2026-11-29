# pareto-code

## 本机查看 SVG 评测

安装 Python 3 后，从仓库根目录进入应用目录并启动本机静态服务。

```sh
cd app
python3 -m http.server 8000 --bind 127.0.0.1 --directory .
```

在浏览器打开 <http://127.0.0.1:8000/>。页面默认加载真实的 Codex 订阅评测批次，所需文件随仓库提供，可离线使用。点击候选配置名称进入详情，查看批次来源、题目、评分和比较口径。在「单题记录」中展开轮次及「评分与取证」，可查看逐次用量凭证和原始产出。

汇总口径核对样例包含首轮、完整复测和有缺测的复测。用 <http://127.0.0.1:8000/?data=verification> 打开，页首显示「核对样例 · 假设数据」。

真实批次的演示输入、逐项结果及原始证据见[离线验收与演示记录](.scratch/svg-mvp/acceptance.md)。

## 更新真实评测快照

在仓库根目录用 Python 3 运行以下命令。

```sh
python3 scripts/export-svg-snapshot.py
```

- 输入源表保存批次、配置、三道题、费率及汇率依据。`runs[].attempts[].file` 和 `runs[].rawAnswerFile` 指向本批次的 App Server JSON 和沿用的试跑记录，路径均相对于源表所在目录。[评测源表](.scratch/svg-mvp/batch/source.json)
- 在源表的 `runs[].scoring` 录入人工评分。`checks` 对应题目硬性要求的顺序，`parts` 依次是内容表达、布局与可读性、视觉细节与氛围。填写 `passed`、`score` 和 `reason`。完整返回但门槛未通过时，`score` 填 `0`，`parts` 填 `null`。
- 原始记录未提供的字段可按凭证补录。例如在对应 `attempts[]` 填 `threadId`、`turnId`、`tokenUsage` 或 `taskElapsedSeconds`，在 `evidence` 记录凭证位置。补录原始回答时填 `runs[].rawAnswer` 和 `rawAnswerEvidence`。在 `runs[].missing` 写下缺测原因。导出按各次尝试的用量和批次费率重新计算 credits 与人民币等价费用，实际额外现金支出记录在源表的 `investment`。
- 输出路径为 `app/data/real.json`。更新源文件后重新运行导出命令并刷新默认页面，核对批次来源、单题记录和配置汇总。可用 `--source` 和 `--output` 指定其他输入和输出文件，用于核对源文件副本。[真实批次 JSON](app/data/real.json)

在仓库根目录运行测试需安装 Node.js 和 Python 3。

```sh
node --test
```

## 手动提交前检查

检查使用 Node.js、Python 3.10+ 和 Markdown 解析库。若当前 Python 环境缺少解析库，在虚拟环境中安装检查依赖。

```sh
python3 -m pip install -r scripts/requirements-check.txt
```

用 `git add` 暂存要提交的文件后，在仓库根目录运行。

```sh
node scripts/check-before-commit.mjs
```

命令检查暂存差异的空白问题，从暂存树的原始文件生成临时快照，再使用快照里的检查器核对 Markdown 相对链接和标题锚点，并运行 `node --test`。任一项失败时返回非零退出码。

## 重跑离线浏览器验收

在安装了 Node.js、Python 3 和 Chromium 的机器上，从仓库根目录执行。

```sh
node scripts/check-svg-browser.mjs
```

命令默认从 PATH 查找 `chromium`。可用环境变量 `CHROMIUM` 指定浏览器可执行文件。运行机器需要允许进程在回环地址监听。

命令在临时目录启动应用副本和无头浏览器，阻断页面发往临时服务地址之外的 HTTP 请求。它核对真实批次最低覆盖，从单题记录独立复算汇总，检查首屏、选型、详情和重导刷新，并跑 A 至 G 选型样例。每步输出 UTC 时间、结果和验收数据，失败时输出步骤及原因并返回非零退出码。收到 `SIGINT` 或 `SIGTERM` 时清理临时服务、浏览器和文件。需要保留日志时，将标准输出和标准错误重定向到同一个文件。
