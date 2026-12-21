"""Cross-check the architecture docs against the code and write assets/data-xcheck.js.

Run from the repository root with booker's requirements installed:

    python docs/architecture/tools/crosscheck.py            # writes the cross-check data
    python docs/architecture/tools/crosscheck.py --review   # also prints the first line of every citation

Checks: every FastAPI route appears in the API table; every route branch in frontend/src/App.tsx appears in the
page map; every CREATE TABLE in the schemas appears in the ERD; every [[path:line]] citation points at an existing
file and a line range inside it.
"""
from __future__ import annotations

import datetime as dt
import json
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
DOCS = ROOT / "docs" / "architecture"
ASSETS = DOCS / "assets"
sys.path.insert(0, str(ROOT))


def data_text() -> str:
    return "\n".join(p.read_text(encoding="utf-8") for p in sorted(ASSETS.glob("data-*.js")) if p.name != "data-xcheck.js")


def check_routes(text: str) -> dict:
    from booker import web  # needs fastapi etc.

    code = set()
    for r in web.app.routes:
        for m in sorted(getattr(r, "methods", None) or ["GET"]):
            if m != "HEAD":
                code.add(f"{m} {r.path}")
    docs = set(f"{m} {p}" for m, p in re.findall(r"\[\s*'(GET|POST|PUT|PATCH|DELETE)',\s*'([^']+)'", text))
    docs = {d.replace("/assets/*", "/assets") for d in docs}
    return {"code": len(code), "docs": len(docs), "missing": sorted(code - docs), "extra": sorted(docs - code)}


def check_pages(text: str) -> dict:
    app = (ROOT / "frontend/src/App.tsx").read_text(encoding="utf-8")
    tokens = set(re.findall(r"section === '(\w+)'", app)) | set(re.findall(r"show\('(\w+)'\)", app))
    tokens |= set(re.findall(r"\{ id: '(\w+)'", app))
    redirects = re.search(r"const REDIRECTS[^{]*\{(.*?)\}", app, re.S).group(1)
    redirect_keys = {k or "" for k in re.findall(r"(\w*)'?:\s*'", redirects.replace("'': ", "EMPTY: "))}
    subs = {
        "accumulators": re.findall(r"tab === '(\w+)'", (ROOT / "frontend/src/pages/Accumulators.tsx").read_text()),
        "record": re.findall(r"tab === '(\w+)'", (ROOT / "frontend/src/pages/Record.tsx").read_text()),
        "leagues": re.findall(r"sub === '(\w+)'", (ROOT / "frontend/src/pages/Teams.tsx").read_text()),
    }
    routes = re.findall(r"\[\s*'(#/[^']*|\(gate\)[^']*)'", text)
    blob = " ".join(routes)
    missing = []
    for t in sorted(tokens):
        if t == "auth":
            ok = "#/auth/" in blob
        else:
            ok = f"#/{t}" in blob
        if not ok:
            missing.append(f"#/{t}")
    for sec, tabs in subs.items():
        for tab in tabs:
            if f"#/{sec}/{tab}" not in blob:
                missing.append(f"#/{sec}/{tab}")
    for k in redirect_keys:
        k = "" if k == "EMPTY" else k
        if k and f"#/{k}" not in blob:
            missing.append(f"redirect #/{k}")
    return {"code": len(tokens) + sum(len(v) for v in subs.values()), "docs": len(routes), "missing": missing}


def check_tables(text: str) -> dict:
    code = set()
    for f in ("booker/history.py", "booker/prices.py", "booker/users.py", "booker/store.py", "booker/account.py"):
        src = (ROOT / f).read_text(encoding="utf-8")
        code |= set(re.findall(r"CREATE TABLE IF NOT EXISTS (\w+)", src))
        if f.endswith("account.py"):
            block = re.search(r"_TABLES = \{(.*?)\n\}", src, re.S).group(1)
            code |= set(re.findall(r'^\s*"(\w+)": "CREATE TABLE', block, re.M))
    docs = set(re.findall(r"\{ name: '(\w+)'", text))
    return {"code": len(code), "docs": len(docs), "missing": sorted(code - docs), "extra": sorted(docs - code)}


def check_cites(text: str, review: bool) -> dict:
    bad, total, seen = [], 0, set()
    for path, a, b in re.findall(r"\[\[([^\]\s:]+)(?::(\d+)(?:-(\d+))?)?\]\]", text):
        total += 1
        key = (path, a, b)
        if key in seen:
            continue
        seen.add(key)
        f = ROOT / path
        if not f.exists():
            bad.append(f"{path} (no such file)")
            continue
        lines = f.read_text(encoding="utf-8").splitlines()
        lo, hi = int(a or 1), int(b or a or 1)
        if lo < 1 or hi > len(lines) or hi < lo:
            bad.append(f"{path}:{a}-{b} (file has {len(lines)} lines)")
            continue
        if review and a:
            print(f"{path}:{a}{'-' + b if b else ''}\t{lines[lo - 1].strip()[:110]}")
    return {"total": total, "unique": len(seen), "bad": bad}


def main() -> int:
    review = "--review" in sys.argv
    text = data_text()
    commit = subprocess.run(["git", "rev-parse", "--short", "HEAD"], cwd=ROOT, capture_output=True, text=True).stdout.strip()
    out = {
        "commit": commit,
        "when": dt.date.today().isoformat(),
        "routes": check_routes(text),
        "pages": check_pages(text),
        "tables": check_tables(text),
        "cites": check_cites(text, review),
        "unplaced": [
            "pg_cron job definition: not in the repository (only the comment at [[booker/web.py:1136]]).",
            "Onboarding is a gate in App.tsx, not a route; listed in the page map as \"(gate) onboarding\" [[frontend/src/App.tsx:289]].",
            "FastAPI's built-in /api/openapi.json, /api/docs, /docs/oauth2-redirect and /redoc have no handler in web.py; listed with the app constructor [[booker/web.py:35]].",
            "/assets/* is a StaticFiles mount, not a handler [[booker/web.py:352]].",
            "GET /api/sports, POST /api/slip and GET /api/scan have no caller in frontend/src.",
        ],
    }
    (ASSETS / "data-xcheck.js").write_text(
        "/* Generated by tools/crosscheck.py. Do not edit by hand. */\nwindow.DOCS = window.DOCS || {};\nDOCS.xcheck = "
        + json.dumps(out, indent=1) + ";\n", encoding="utf-8")
    print(json.dumps({k: v for k, v in out.items() if k != "unplaced"}, indent=1))
    return 0 if not (out["routes"]["missing"] or out["routes"]["extra"] or out["pages"]["missing"]
                     or out["tables"]["missing"] or out["tables"]["extra"] or out["cites"]["bad"]) else 1


if __name__ == "__main__":
    raise SystemExit(main())
