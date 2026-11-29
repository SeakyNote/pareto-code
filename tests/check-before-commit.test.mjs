import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { closeSync, copyFileSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

const hasMarkdownParser = spawnSync("python3", ["-c", "import markdown_it"], { stdio: "ignore" }).status === 0;

test("手动检查从实际暂存快照运行测试并解析 Markdown 链接", {
  skip: !hasMarkdownParser && "安装 scripts/requirements-check.txt 以运行提交前检查的回归用例",
}, t => {
  const directory = mkdtempSync(join(tmpdir(), "pareto-check-test-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const scriptPath = "scripts/check-before-commit.mjs";
  mkdirSync(join(directory, "scripts"));
  for (const file of ["check-before-commit.mjs", "check-markdown-links.py"]) {
    copyFileSync(new URL("../scripts/" + file, import.meta.url), join(directory, "scripts", file));
  }

  const write = (file, data) => writeFileSync(join(directory, file), data);
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  const run = (command, ...args) => spawnSync(command, args, {
    cwd: directory, env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
  });
  function git(...args) {
    const result = run("git", ...args);
    assert.equal(result.status, 0, result.stderr || result.error);
  }
  function check(failure) {
    const log = join(directory, "check.log");
    const outputFd = openSync(log, "w");
    let result;
    try {
      result = spawnSync(process.execPath, [scriptPath], { cwd: directory, env, stdio: ["ignore", outputFd, outputFd] });
    } finally {
      closeSync(outputFd);
    }
    const output = readFileSync(log, "utf8");
    assert.equal(result.status, failure ? 1 : 0, output);
    if (failure) assert.match(output, failure);
  }
  git("init", "--quiet");
  git("add", "--", scriptPath, "scripts/check-markdown-links.py");
  write("README.md", "# 验收记录\n");
  write("value.mjs", "export const value = 0;\n");
  write("value.test.mjs", `import { equal } from "node:assert/strict";
import { test } from "node:test";
import { value } from "./value.mjs";
test("暂存值", () => equal(value, 1));
`);
  git("add", "--", "README.md", "value.mjs", "value.test.mjs");
  write("value.mjs", "export const value = 1;\n");
  check(/失败 仓库测试/);
  git("config", "filter.test-snapshot.smudge", "sed 's/value = 0/value = 1/'");
  write(".gitattributes", "value.mjs filter=test-snapshot\n");
  check(/失败 仓库测试/);
  rmSync(join(directory, ".gitattributes"));
  git("add", "--", "value.mjs");

  write("target.md", "评测结果\n--------\n");
  write("README.md", "# 验收记录\n\n[结果](target.md#评测结果)\n");
  git("add", "--", "README.md");
  git("add", "-N", "--", "target.md");
  check(/链接目标不在暂存快照中 target\.md#评测结果/);
  git("add", "--", "target.md");
  check();

  write("README.md", "# 验收记录\n\n[跨行链接](\n  missing.md\n)\n");
  git("add", "--", "README.md");
  check(/链接目标不在暂存快照中 missing\.md/);
  write("scripts/check-markdown-links.py", "print('工作区的检查器')\n");
  check(/链接目标不在暂存快照中 missing\.md/);
  write("README.md", "# 验收记录\n\n    [示例](missing.md)\n\n[结果](target.md#评测结果)\n");
  git("add", "--", "README.md");
  check();

  if (process.platform === "linux") {
    const prefix = Buffer.from(join(directory, "byte-paths") + "/");
    const rawName = Buffer.from([0xff]);
    const rawDirectory = Buffer.concat([prefix, rawName]);
    mkdirSync(rawDirectory, { recursive: true });
    writeFileSync(Buffer.concat([prefix, Buffer.from("stage-"), rawName]), "原始字节名");
    write("byte-paths/stage-�", "UTF-8 文件名");
    writeFileSync(Buffer.concat([rawDirectory, Buffer.from("/value.txt")]), "链接目标");
    symlinkSync(Buffer.concat([rawName, Buffer.from("/value.txt")]), join(directory, "byte-paths", "link"));
    write("byte-paths.test.mjs", `import { equal, deepEqual } from "node:assert/strict";
import { readFileSync, readlinkSync } from "node:fs";
import { test } from "node:test";
test("暂存快照保留文件名与链接目标的原始字节", () => {
  const rawName = Buffer.from([0xff]);
  const rawFile = Buffer.concat([Buffer.from("byte-paths/stage-"), rawName]);
  const rawTarget = Buffer.concat([rawName, Buffer.from("/value.txt")]);
  equal(readFileSync(rawFile, "utf8"), "原始字节名");
  equal(readFileSync("byte-paths/stage-�", "utf8"), "UTF-8 文件名");
  deepEqual(readlinkSync("byte-paths/link", { encoding: "buffer" }), rawTarget);
  equal(readFileSync("byte-paths/link", "utf8"), "链接目标");
});
`);
    git("add", "--", "byte-paths", "byte-paths.test.mjs");
    check();
  }
});
