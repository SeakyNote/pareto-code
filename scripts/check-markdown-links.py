"""Check Markdown file links and heading anchors in a staged checkout."""

import posixpath
import re
import sys
import unicodedata
from pathlib import Path
from urllib.parse import unquote, urlsplit

try:
    from markdown_it import MarkdownIt
except ImportError:
    sys.exit("请先安装 Markdown 检查依赖。运行 python3 -m pip install -r scripts/requirements-check.txt")


def parse_document(parser, source):
    tokens = parser.parse(source)
    anchors = set()
    links = []
    for index, token in enumerate(tokens):
        if token.type == "heading_open":
            children = tokens[index + 1].children
            title = "".join(child.content for child in children if child.type in {"text", "code_inline", "image"})
            slug = "".join(
                "-" if char in " \t" else char
                for char in title.strip().lower()
                if char.isalnum() or unicodedata.category(char).startswith("M") or char in " _-\t"
            )
            anchor = slug
            suffix = 1
            while anchor in anchors:
                anchor = f"{slug}-{suffix}"
                suffix += 1
            anchors.add(anchor)
        if token.type == "inline":
            line = token.map[0] + 1
            for child in token.children:
                if child.type == "link_open":
                    links.append((line, child.attrs["href"]))
                elif child.type == "image":
                    links.append((line, child.attrs["src"]))
    return anchors, links


def main(root):
    parser = MarkdownIt("commonmark").enable(["table", "strikethrough"])
    paths = {path.relative_to(root).as_posix(): path for path in root.rglob("*")}
    paths["."] = root
    documents = {
        name: parse_document(parser, path.read_text(encoding="utf-8"))
        for name, path in sorted(paths.items())
        if path.suffix.lower() == ".md" and not path.is_symlink() and path.is_file()
    }

    failures = []
    checked = 0
    for name, (_, links) in documents.items():
        for line, href in links:
            if re.match(r"^(?:[a-z][a-z0-9+.-]*:|/)", href, flags=re.IGNORECASE):
                continue
            checked += 1
            location = f"{name}:{line}"
            try:
                url = urlsplit(href)
                path = unquote(url.path, errors="strict")
                anchor = unquote(url.fragment, errors="strict")
            except (ValueError, UnicodeError):
                failures.append(f"{location}  链接编码无效 {href}")
                continue
            target = posixpath.normpath(posixpath.join(posixpath.dirname(name), path)) if path else name
            if target not in paths:
                failures.append(f"{location}  链接目标不在暂存快照中 {unquote(href)}")
            elif anchor and target in documents and anchor not in documents[target][0]:
                failures.append(f"{location}  找不到 Markdown 标题锚点 {unquote(href)}")
    if failures:
        sys.exit("\n".join(failures))
    print(f"已核对暂存快照中 {len(documents)} 份 Markdown 的 {checked} 条相对链接。")


if __name__ == "__main__":
    main(Path(sys.argv[1]))
