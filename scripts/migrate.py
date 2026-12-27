#!/usr/bin/env python3
"""一次性迁移：旧 notes-sites 两站笔记 -> 本博客 content/posts/。
两站第 001 篇用 /tmp/blog-remote/ 下的远程最新版覆盖。"""
import json, shutil
from pathlib import Path
HOME = Path.home(); ROOT = Path(__file__).resolve().parent.parent
SITES = [("langgraph", "LangGraph"), ("langchain", "LangChain")]
def yaml_str(s): return '"' + str(s).replace("\\", "\\\\").replace('"', '\\"') + '"'
for slug, name in SITES:
    src = HOME / "workspace/notes-sites/sites" / slug
    items = json.loads((src / "index.json").read_text(encoding="utf-8"))["items"]
    for item in items:
        n = item["index"]; pslug = f"{n:03d}"
        remote = Path(f"/tmp/blog-remote/{slug}-001.md")
        md = remote.read_text(encoding="utf-8") if n == 1 and remote.exists() \
            else (src / item["file"]).read_text(encoding="utf-8")
        date = (item.get("created_at") or "2026-12-27")[:10]
        fm = ("---\n"
              f"title: {yaml_str(item['title'])}\ncategory: {slug}\n"
              f"tags: [{name}]\ndate: {date}\nstatus: published\norder: {n}\n---\n\n")
        (ROOT / "content/posts" / slug / f"{pslug}.md").write_text(fm + md.lstrip("\n"), encoding="utf-8")
    print(slug, len(items))
