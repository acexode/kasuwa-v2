"""Copy-similarity scan: Kasuwa branch vs the Twenty reference clone.

Usage:  python -I scripts/licence-scan.py <kasuwa-repo-or-worktree> [base-ref=dev] [--twenty ../twenty]

Hashes windows of WINDOW consecutive "significant" normalised lines from every
Twenty .ts/.tsx/.js/.sql/.css file, then reports any file changed on the branch
(vs base-ref) that shares windows with Twenty. Hits against files carrying the
Enterprise licence header are flagged separately. A hit is a lead for manual
review, not proof: short boilerplate can collide.
"""
from __future__ import annotations

import hashlib
import os
import pickle
import re
import subprocess
import sys
from collections import defaultdict

WINDOW = 6
MIN_LEN = 16
EXTS = (".ts", ".tsx", ".js", ".mjs", ".sql", ".css")
TRIVIAL = re.compile(r"^(import |export \* from|export \{|\} from |[\)\]\}\{;,\s]*$|//|/\*|\*)")
WS = re.compile(r"\s+")


def significant_lines(text: str) -> list[str]:
    out = []
    for raw in text.splitlines():
        line = WS.sub(" ", raw.strip())
        if len(line) < MIN_LEN or TRIVIAL.match(line):
            continue
        out.append(line)
    return out


def window_hashes(lines: list[str]):
    for i in range(len(lines) - WINDOW + 1):
        chunk = "\n".join(lines[i : i + WINDOW])
        yield hashlib.blake2b(chunk.encode(), digest_size=8).digest(), i


def git(repo: str, *args: str) -> str:
    return subprocess.run(["git", "-C", repo, *args], capture_output=True, text=True, check=True).stdout


def build_index(twenty: str, cache_dir: str):
    head = git(twenty, "rev-parse", "HEAD").strip()
    cache = os.path.join(cache_dir, f"twenty-index-{head[:12]}-w{WINDOW}.pkl")
    if os.path.exists(cache):
        with open(cache, "rb") as f:
            return pickle.load(f)
    files = [p for p in git(twenty, "ls-files").splitlines() if p.endswith(EXTS) and "/generated" not in p]
    index: dict[bytes, int] = {}
    enterprise: set[int] = set()
    for fid, rel in enumerate(files):
        try:
            with open(os.path.join(twenty, rel), encoding="utf-8", errors="ignore") as f:
                text = f.read()
        except OSError:
            continue
        if "@license Enterprise" in text[:200]:
            enterprise.add(fid)
        for h, _ in window_hashes(significant_lines(text)):
            index.setdefault(h, fid)
    data = (files, index, enterprise)
    os.makedirs(cache_dir, exist_ok=True)
    with open(cache, "wb") as f:
        pickle.dump(data, f)
    return data


def main() -> int:
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    repo = args[0] if args else "."
    base = args[1] if len(args) > 1 else "dev"
    twenty = sys.argv[sys.argv.index("--twenty") + 1] if "--twenty" in sys.argv else os.path.join(os.path.dirname(os.path.abspath(repo)), "twenty")
    if not os.path.isdir(twenty):
        twenty = r"c:\dev\ideas\twenty"
    cache_dir = os.environ.get("LICENCE_SCAN_CACHE", os.path.join(os.path.expanduser("~"), ".cache", "kasuwa-licence-scan"))
    files, index, enterprise = build_index(twenty, cache_dir)

    changed = git(repo, "diff", "--name-only", "--diff-filter=AM", f"{base}...HEAD").splitlines()
    changed = [c for c in changed if c.endswith(EXTS) and "node_modules" not in c and "package-lock" not in c]
    total_windows = total_hits = 0
    findings = []
    for rel in changed:
        path = os.path.join(repo, rel)
        if not os.path.exists(path):
            continue
        with open(path, encoding="utf-8", errors="ignore") as f:
            lines = significant_lines(f.read())
        hits = defaultdict(list)
        n = 0
        for h, i in window_hashes(lines):
            n += 1
            fid = index.get(h)
            if fid is not None:
                hits[fid].append(i)
        total_windows += n
        hit_count = sum(len(v) for v in hits.values())
        total_hits += hit_count
        if hits:
            findings.append((rel, n, hit_count, hits, lines))

    print(f"Scanned {len(changed)} changed files ({total_windows} windows) on {base}...HEAD in {repo}")
    if not findings:
        print("RESULT: CLEAN - no shared 6-line windows with Twenty")
        return 0
    findings.sort(key=lambda f: -f[2])
    ent_flag = False
    for rel, n, hit_count, hits, lines in findings:
        print(f"\n{rel}: {hit_count}/{n} windows shared")
        for fid, idxs in sorted(hits.items(), key=lambda kv: -len(kv[1]))[:3]:
            tag = "  [ENTERPRISE]" if fid in enterprise else ""
            ent_flag |= bool(tag)
            print(f"  <- {files[fid]} ({len(idxs)} windows){tag}")
            first = idxs[0]
            for l in lines[first : first + WINDOW]:
                print(f"       | {l[:140]}")
    pct = 100.0 * total_hits / max(total_windows, 1)
    print(f"\nRESULT: {len(findings)} files with shared windows; {total_hits}/{total_windows} windows ({pct:.2f}%)")
    if ent_flag:
        print("RESULT: ENTERPRISE MATCHES PRESENT - must be rewritten")
    return 1


if __name__ == "__main__":
    sys.exit(main())
