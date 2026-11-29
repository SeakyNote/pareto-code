import { execFileSync } from "node:child_process";
import { posix } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));

function git(...args) {
  return execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });
}

function markdownLines(content) {
  let fence = "";
  const withoutComments = content.replace(/<!--[\s\S]*?-->/g, comment => comment.replace(/[^\n]/g, ""));
  return withoutComments.split(/\r?\n/).map(line => {
    const marker = line.match(/^ {0,3}(`{3,}|~{3,})(.*)$/);
    if (marker && !fence) {
      fence = marker[1];
    } else if (marker && marker[1].startsWith(fence) && !marker[2].trim()) {
      fence = "";
      return "";
    }
    return fence ? "" : line;
  });
}

function headingAnchors(lines) {
  const anchors = new Set();
  for (const line of lines) {
    const heading = line.match(/^ {0,3}#{1,6}[ \t]+(.+)$/)?.[1];
    if (!heading) continue;
    const slug = heading.replace(/[ \t]+#+[ \t]*$/, "").trim().toLowerCase()
      .replace(/[ \t]/g, "-").replace(/[^\p{L}\p{N}\p{M}_-]/gu, "");
    let anchor = slug;
    for (let suffix = 1; anchors.has(anchor); suffix++) anchor = `${slug}-${suffix}`;
    anchors.add(anchor);
  }
  return anchors;
}

function relativeLinks(line) {
  const withoutCode = line.replace(/(?<!`)(`+)(?!`).*?(?<!`)\1(?!`)/g, "");
  const links = /(?:(?<!\\)\]\(|^ {0,3}\[[^\]]+\]:)[ \t]*(?:<([^<>]+)>|((?:\\.|[^\s()\\]|\([^()]*\))+))(?=\s|\)|$)/g;
  return [...withoutCode.matchAll(links)].map(match => (match[1] ?? match[2]).replace(/\\([()])/g, "$1"))
    .filter(link => !/^(?:[a-z][a-z0-9+.-]*:|\/)/i.test(link));
}

function checkMarkdownLinks() {
  const files = git("ls-files", "-z").split("\0").filter(Boolean);
  const paths = new Set([".", ...files]);
  const documents = new Map();
  for (const file of files) {
    for (let directory = posix.dirname(file); !paths.has(directory); directory = posix.dirname(directory)) {
      paths.add(directory);
    }
    if (/\.md$/i.test(file)) {
      const lines = markdownLines(git("show", `:${file}`));
      documents.set(file, { lines, anchors: headingAnchors(lines) });
    }
  }

  const failures = [];
  let checked = 0;
  for (const [file, { lines }] of documents) {
    for (const [index, line] of lines.entries()) {
      for (const link of relativeLinks(line)) {
        checked++;
        const location = `${file}:${index + 1}`;
        try {
          const [, path, fragment] = link.match(/^([^#]*)(?:#(.*))?$/);
          const pathname = decodeURIComponent(path.split("?")[0]);
          const target = pathname ? posix.join(posix.dirname(file), pathname).replace(/\/$/, "") : file;
          if (!paths.has(target)) {
            failures.push(`${location}  链接目标不在 Git 索引中 ${link}`);
          } else if (fragment && documents.has(target) && !documents.get(target).anchors.has(decodeURIComponent(fragment))) {
            failures.push(`${location}  找不到 Markdown 标题锚点 ${link}`);
          }
        } catch (error) {
          if (!(error instanceof URIError)) throw error;
          failures.push(`${location}  链接编码无效 ${link}`);
        }
      }
    }
  }
  if (failures.length) throw new Error(failures.join("\n"));
  console.log(`已核对 Git 索引中 ${documents.size} 份 Markdown 的 ${checked} 条相对链接。`);
}

const checks = [
  ["暂存区空白", () => execFileSync("git", ["diff", "--cached", "--check"], { cwd: root, stdio: "inherit" })],
  ["Markdown 链接", checkMarkdownLinks],
  ["仓库测试", () => execFileSync(process.execPath, ["--test"], { cwd: root, stdio: "inherit" })],
];

for (const [label, check] of checks) {
  console.log(`开始检查 ${label}`);
  try {
    check();
    console.log(`通过 ${label}`);
  } catch (error) {
    console.error(`失败 ${label}\n${error.message}`);
    process.exitCode = 1;
  }
}
