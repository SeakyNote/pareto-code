import { execFileSync } from "node:child_process";
import { closeSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, openSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));

function git(args, env = process.env, encoding = "utf8") {
  return execFileSync("git", args, { cwd: root, env, encoding, stdio: ["ignore", "pipe", "inherit"] });
}

function materializeTree(tree, directory, env) {
  mkdirSync(directory);
  const prefix = Buffer.from(directory + sep);
  const entries = git(["ls-tree", "-r", "-z", tree], env, "buffer");
  for (let offset = 0; offset < entries.length;) {
    const end = entries.indexOf("\0", offset);
    const tab = entries.indexOf("\t", offset);
    const [mode, type, id] = entries.toString("ascii", offset, tab).split(" ");
    // Git paths and symlink targets are byte sequences on POSIX.
    const path = entries.subarray(tab + 1, end);
    offset = end + 1;
    const destination = Buffer.concat([prefix, path]);
    const slash = path.lastIndexOf("/");
    if (slash >= 0) mkdirSync(Buffer.concat([prefix, path.subarray(0, slash)]), { recursive: true });
    if (type === "commit") {
      // A normal checkout leaves submodules unpopulated.
      mkdirSync(destination);
    } else if (mode === "120000") {
      symlinkSync(git(["cat-file", "blob", id], env, "buffer"), destination);
    } else {
      const output = openSync(destination, "wx", mode === "100755" ? 0o755 : 0o644);
      try {
        // Read the blob directly. Checkout filters can depend on unstaged attributes.
        execFileSync("git", ["cat-file", "blob", id], { cwd: root, env, stdio: ["ignore", output, "inherit"] });
      } finally {
        closeSync(output);
      }
    }
  }
}

function prepareSnapshot(temporary) {
  const index = git(["rev-parse", "--path-format=absolute", "--git-path", "index"]).trimEnd();
  const objects = git(["rev-parse", "--path-format=absolute", "--git-path", "objects"]).trimEnd();
  const snapshot = join(temporary, "snapshot");
  const indexEnv = {
    ...process.env,
    GIT_INDEX_FILE: join(temporary, "index"),
    GIT_OBJECT_DIRECTORY: join(temporary, "objects"),
  };
  // Use a private index and object directory so write-tree can capture the exact
  // staged revision even when the caller's repository is read-only.
  mkdirSync(join(indexEnv.GIT_OBJECT_DIRECTORY, "info"), { recursive: true });
  writeFileSync(join(indexEnv.GIT_OBJECT_DIRECTORY, "info", "alternates"), objects + "\n");
  if (existsSync(index)) copyFileSync(index, indexEnv.GIT_INDEX_FILE);
  const tree = git(["write-tree"], indexEnv).trim();
  materializeTree(tree, snapshot, indexEnv);

  return { indexEnv, snapshot };
}

function runCheck(label, command, args, options) {
  console.log("开始检查 " + label);
  try {
    execFileSync(command, args, { ...options, stdio: "inherit" });
    console.log("通过 " + label);
  } catch (error) {
    console.error("失败 " + label + "\n" + error.message);
    process.exitCode = 1;
  }
}

const temporary = mkdtempSync(join(tmpdir(), "pareto-before-commit-"));
try {
  const { indexEnv, snapshot } = prepareSnapshot(temporary);
  runCheck("暂存区空白", "git", ["diff", "--cached", "--check"], { cwd: root, env: indexEnv });
  runCheck("Markdown 链接", "python3", [join(snapshot, "scripts", "check-markdown-links.py"), snapshot], { cwd: snapshot });
  runCheck("仓库测试", process.execPath, ["--test"], { cwd: snapshot });
} catch (error) {
  console.error("无法准备暂存快照\n" + error.message);
  process.exitCode = 1;
} finally {
  rmSync(temporary, { recursive: true, force: true });
}
