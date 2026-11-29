# pareto-code

## 本机查看 SVG 评测

安装 Python 3 后，从仓库根目录进入应用目录并启动本机静态服务。

```sh
cd app
python3 -m http.server 8000 --bind 127.0.0.1 --directory .
```

在浏览器打开 <http://127.0.0.1:8000/>。页面和数据随仓库提供，可离线使用。当前加载的是核对样例，其中包含首轮、完整复测和未达到纳入条件的复测。点击候选配置名称可查看题目、评分说明、比较口径和逐题记录。

浏览器快照的批次口径使用 `comparison.cost = "credits-cny"` 和 `comparison.time = "first-start-to-complete"`。完整返回的记录在最后一次尝试的 `taskElapsedSeconds` 保留原始单调时钟观测（包括重试等待），用于核对该记录的 `elapsedSeconds`。

使用 Node.js 从仓库根目录运行批次汇总测试。

```sh
node --test
```
