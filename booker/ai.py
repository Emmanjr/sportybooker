"""AI research for a pick: what the news says about a match, and why a settled pick won or lost.

Ported from the E Correct project (functions/lib/ai.js, jev.js, hf.js), same design and the same rule:
everything here is CONTEXT, shown next to a pick. None of it moves a model probability, an edge or a
filter, because none of it has been measured against results yet. What booker adds is the measurement:
every news-risk flag is stored against the pick in the history database, and `booker performance` grades
flagged picks against unflagged ones. If flags turn out to predict losses, that is the evidence needed to
let them into the model; until then they stay informational.

Four services, each optional and each free-tier friendly. Keys come from the environment or a `.env` file
in the working directory (never committed; see .env.example):

    TAVILY_API_KEY       web search for team news                 https://tavily.com
    GROQ_API_KEY         writes the research summary (LLM)        https://console.groq.com/keys
    HUGGINGFACE_API_KEY  drops irrelevant search results          https://huggingface.co/settings/tokens
    TYPESAFE_API_KEY     Jev: bounded risk flag / outcome reason  https://typesafe.ai

Tavily is the only hard requirement for research; without Groq you get the sources but no summary,
without Hugging Face the results are unfiltered, without Jev there is no risk flag. Nothing here raises:
any failure degrades to less information, never to a broken page.
"""

from __future__ import annotations

import hashlib
import json
import math
import os
import re
import time
from datetime import date, datetime, timezone
from pathlib import Path
from typing import Any

import requests
from . import store

KEYS = ("TAVILY_API_KEY", "GROQ_API_KEY", "HUGGINGFACE_API_KEY", "TYPESAFE_API_KEY")

GROQ_URL = "https://api.groq.com/openai/v1/chat/completions"
# Groq's free-tier model ids change over time; override with GROQ_MODEL if this one is retired.
GROQ_MODEL = "openai/gpt-oss-120b"
TAVILY_URL = "https://api.tavily.com/search"
HF_URL = "https://router.huggingface.co/hf-inference/models/sentence-transformers/all-MiniLM-L6-v2/pipeline/feature-extraction"
JEV_URL = "https://api.typesafe.ai/v1/systemone"

# Ranks search results by the KIND of page (injury news), not by team names, which every result already
# contains. E Correct measured this: ranking on "Arsenal vs Chelsea team news" put a 2019 match report
# above real injury news; ranking on content type separated them cleanly.
RELEVANCE_QUERY = "injury report team news player ruled out doubtful suspension fitness update lineup"
RELEVANCE_FLOOR = 0.12
# How long to wait on the free relevance model. Short enough not to hold a request up, long enough to
# survive a cold start, which routinely takes more than a second and a half.
RELEVANCE_TIMEOUT = 4.0
KEEP_RESULTS = 4

CACHE_TTL_S = 3 * 3600          # news doesn't move fast enough to need shorter
DAILY_LIMIT = 30                # uncached research runs per day: Tavily's free tier is 1,000 searches/month
NEWS_WINDOW_H = 120             # further out than this there is no team news, only betting-tips filler
JEV_FLAG_THRESHOLD = 0.5        # plain midpoint, not tuned: there is no settled data to tune it on yet
OUTCOME_REASONS = ("expected", "disrupted", "unclear")


# ------------------------------------------------------------------------------------------- config

def _load_dotenv(path: Path = Path(".env")) -> None:
    """Minimal .env reader (KEY=value lines). Real environment variables win."""
    try:
        text = path.read_text()
    except OSError:
        return
    for line in text.splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        v = v.strip()
        v = "" if v.startswith("#") else re.split(r"\s+#", v, maxsplit=1)[0]  # inline comments
        k, v = k.strip(), v.strip().strip('"').strip("'")
        if k and v and k not in os.environ:
            os.environ[k] = v


def key(name: str) -> str | None:
    _load_dotenv()
    return os.environ.get(name) or None


def status() -> dict:
    """Which services are configured (never the keys themselves)."""
    have = {k: bool(key(k)) for k in KEYS}
    return {
        "research": have["TAVILY_API_KEY"],
        "summary": have["GROQ_API_KEY"],
        "relevance": have["HUGGINGFACE_API_KEY"],
        "riskFlag": have["TYPESAFE_API_KEY"],
        "missing": [k for k, ok in have.items() if not ok],
        "usedToday": _quota_used(),
        "dailyLimit": DAILY_LIMIT,
    }


def _cache_dir() -> Path:
    d = Path(os.environ.get("BOOKER_CACHE") or ".booker_cache") / "ai"
    d.mkdir(parents=True, exist_ok=True)
    return d


# ------------------------------------------------------------------------------------------- services

def tavily_search(query: str, max_results: int = 5, session: Any = requests) -> list[dict]:
    k = key("TAVILY_API_KEY")
    if not k:
        return []
    r = session.post(TAVILY_URL, json={"api_key": k, "query": query, "max_results": max_results,
                                        "search_depth": "basic"}, timeout=12)
    r.raise_for_status()
    return [{"title": x.get("title") or "", "url": x.get("url") or "", "content": x.get("content") or ""}
            for x in (r.json().get("results") or []) if x.get("url")]


def _cosine(a: list[float], b: list[float]) -> float:
    dot = sum(x * y for x, y in zip(a, b))
    na, nb = math.sqrt(sum(x * x for x in a)), math.sqrt(sum(y * y for y in b))
    return dot / (na * nb) if na and nb else 0.0


def rank_by_relevance(items: list[dict], keep: int = KEEP_RESULTS, floor: float = RELEVANCE_FLOOR,
                      session: Any = requests) -> list[dict]:
    """Keep the results worth an LLM's time. Any failure returns the list unranked (capped at `keep`)."""
    k = key("HUGGINGFACE_API_KEY")
    if not items or len(items) <= keep or not k:
        return items[:keep] if not k else items
    texts = [RELEVANCE_QUERY] + [f"{i['title']}. {i['content']}"[:500] for i in items]
    try:
        # The free router cold-starts well past a second and a half, and a timeout here silently skips
        # relevance ranking altogether, which is the opposite of cheap.
        r = session.post(HF_URL, headers={"Authorization": f"Bearer {k}"}, json={"inputs": texts},
                         timeout=RELEVANCE_TIMEOUT)
        vecs = r.json() if r.ok else None
        if not (isinstance(vecs, list) and len(vecs) == len(texts) and isinstance(vecs[0], list)
                and vecs[0] and isinstance(vecs[0][0], (int, float))):
            return items[:keep]
    except (requests.RequestException, ValueError):
        return items[:keep]
    q, rest = vecs[0], vecs[1:]
    scored = sorted(((_cosine(q, v), it) for v, it in zip(rest, items)), key=lambda s: -s[0])
    # The floor matters more than the order: weeks before a match every result is filler, and it is
    # better to hand the model nothing (and let it say so) than noise it feels obliged to summarise.
    return [it for s, it in scored if s >= floor][:keep]


def _jev(state: Any, question: str, qtype: str, instructions: str, criteria: dict | None,
         session: Any = requests) -> dict | None:
    k = key("TYPESAFE_API_KEY")
    if not k:
        return None
    q = {"type": qtype, "instructions": instructions}
    if criteria:
        q["criteria"] = criteria
    try:
        r = session.post(JEV_URL, headers={"Authorization": f"Bearer {k}"},
                         json={"model": "jev-latest", "state": state, "questions": {question: q}}, timeout=8)
        if not r.ok:
            return None
        return (r.json().get("answers") or {}).get(question)
    except (requests.RequestException, ValueError):
        return None


def jev_risk_flag(evidence: list[dict], session: Any = requests) -> dict | None:
    """Does the evidence name a specific disruption (injury, suspension...)? None when it can't say."""
    if not evidence:
        return None
    a = _jev([{k: e[k] for k in ("title", "url", "content")} for e in evidence], "elevated_risk", "noul",
             "Does this evidence describe a genuine, specific risk factor for either side in this match: an "
             "injury, suspension, disciplinary issue, or other unusual disruption? Do not flag normal pre-match "
             "uncertainty or routine team-news speculation.",
             {"true": "a specific, named disruption is described (injury, suspension, red card risk, etc.)",
              "false": "no specific disruption, or only routine/speculative coverage"}, session)
    p = (a or {}).get("noul")
    if not isinstance(p, (int, float)):
        return None
    return {"flagged": p > JEV_FLAG_THRESHOLD, "probability": round(float(p), 3)}


def groq_json(prompt: str, session: Any = requests, attempts: int = 3) -> dict | None:
    k = key("GROQ_API_KEY")
    if not k:
        return None
    body = {"model": os.environ.get("GROQ_MODEL") or GROQ_MODEL, "temperature": 0.2,
            "response_format": {"type": "json_object"},
            "messages": [{"role": "system", "content": "You reply with a single JSON object and nothing else."},
                         {"role": "user", "content": prompt}]}
    for _ in range(attempts):  # the model occasionally returns malformed JSON; a retry almost always clears it
        try:
            r = session.post(GROQ_URL, headers={"Authorization": f"Bearer {k}"}, json=body, timeout=30)
            if r.status_code in (401, 403, 404):
                return None  # bad key or retired model: retrying won't help
            r.raise_for_status()
            out = json.loads(r.json()["choices"][0]["message"]["content"])
            if isinstance(out, dict):
                return out
        except (requests.RequestException, ValueError, KeyError, IndexError, TypeError):
            continue
    return None


# ------------------------------------------------------------------------------------------- quota / cache

def _quota_file() -> Path:
    return _cache_dir() / "quota.json"


def _quota_used() -> int:
    try:
        q = json.loads(store.read_text(_quota_file()))
        return int(q.get("count", 0)) if q.get("day") == date.today().isoformat() else 0
    except (OSError, ValueError):
        return 0


def _consume_quota() -> bool:
    used = _quota_used()
    if used >= DAILY_LIMIT:
        return False
    try:
        store.write_text(_quota_file(), json.dumps({"day": date.today().isoformat(), "count": used + 1}))
    except Exception:  # noqa: BLE001
        pass
    return True


def _cache_get(name: str) -> dict | None:
    text = store.read_fresh(_cache_dir() / f"{name}.json", CACHE_TTL_S)
    try:
        return json.loads(text) if text is not None else None
    except ValueError:
        return None


def _cache_put(name: str, value: dict) -> None:
    try:
        store.write_text(_cache_dir() / f"{name}.json", json.dumps(value))
    except Exception:  # noqa: BLE001
        pass


def _cache_name(prefix: str, *parts: Any) -> str:
    raw = "|".join(str(p) for p in parts)
    return f"{prefix}-{hashlib.sha1(raw.encode()).hexdigest()[:20]}"


def _search_pair(q1: str, q2: str, session: Any) -> tuple[list[dict], bool]:
    """Two searches (one per side, same wall-clock cost as one), merged and de-duplicated by URL."""
    results, failures = [], 0
    for q in (q1, q2):
        try:
            results += tavily_search(q, session=session)
        except (requests.RequestException, ValueError):
            failures += 1
    seen: set[str] = set()
    merged = [r for r in results if not (r["url"] in seen or seen.add(r["url"]))]
    return merged, failures == 2


_YEAR = re.compile(r"(?<!\d)(20\d\d)(?!\d)")


def drop_stale(items: list[dict], kickoff: str | None) -> list[dict]:
    """Drop results whose title or URL only mentions years before the match: last season's preview of the
    same fixture otherwise gets summarised as this week's team news. Free and local, so it runs even when the
    Hugging Face filter is unavailable. Results with no year in them are kept."""
    try:
        year = int((kickoff or "")[:4])
    except ValueError:
        year = date.today().year
    def fresh(it: dict) -> bool:
        years = [int(y) for y in _YEAR.findall(f"{it.get('title', '')} {it.get('url', '')}")]
        return not years or max(years) >= year
    return [it for it in items if fresh(it)]


def split_fixture(fixture: str) -> tuple[str, str]:
    parts = re.split(r"\s+(?:vs?\.?|v)\s+", fixture, maxsplit=1)
    return (parts[0].strip(), parts[1].strip()) if len(parts) == 2 else (fixture, "")


# ------------------------------------------------------------------------------------------- flows

def cached_news_risk(fixture: str, kickoff: str | None, market: str | None, selection: str | None,
                     sport: str = "football") -> float | None:
    """The news-risk probability from a briefing someone already opened (never spends a search), or None."""
    day = (kickoff or "")[:10]
    try:
        cached = _cache_get(_cache_name("pick", sport, day, fixture, market, selection))
    except Exception:  # noqa: BLE001 - a cache miss or bad file just means "unknown"
        return None
    flag = (cached or {}).get("newsRiskFlag") or {}
    return float(flag["probability"]) if flag.get("flagged") and flag.get("probability") is not None else None


def explain_pick(fixture: str, kickoff: str | None, sport: str = "football", market: str | None = None,
                 selection: str | None = None, session: Any = requests) -> dict:
    """What the news says about a match (and, when given, the pick on it). Cached for 3 hours."""
    home, away = split_fixture(fixture)
    day = (kickoff or "")[:10]
    name = _cache_name("pick", sport, day, fixture, market, selection)
    cached = _cache_get(name)
    if cached:
        return {**cached, "cached": True}
    if not key("TAVILY_API_KEY"):
        return _empty("Add TAVILY_API_KEY to .env to turn on match research.", configured=False)
    if not _consume_quota():
        return _empty(f"Today's limit of {DAILY_LIMIT} research requests is used up. Matches already "
                      "researched today still load; new ones reset tomorrow.")

    note = None
    results: list[dict] = []
    hours = _hours_to(kickoff)
    if hours is None or hours < NEWS_WINDOW_H:
        # One search per side. It used to be the fixture plus the away team only, so the home team never
        # got a search of its own and a home injury was found only if a fixture preview happened to
        # mention it. Both queries keep the opponent for context, so neither loses the match preview.
        results, failed = _search_pair(f"{home} team news injuries lineup vs {away} {sport}",
                                       f"{away} team news injuries lineup vs {home} {sport}", session)
        if failed:
            note = "Search was unavailable for this request."
    else:
        note = "Kick-off is far enough away that team news doesn't exist yet."
    relevant = rank_by_relevance(drop_stale(results, kickoff), session=session)

    risk = jev_risk_flag(relevant, session=session)
    pick_line = (f"Pick being considered: {market}: {selection}. Weigh your findings against that selection."
                 if market and selection else
                 "No specific bet is being considered: give a neutral preview. Don't argue for any selection.")
    sources = "\n\n".join(f"[{i + 1}] {r['title']}\n{r['url']}\n{r['content'][:700]}"
                          for i, r in enumerate(relevant)) or "(no results)"
    out = groq_json(f"""You are a sports betting research assistant. Summarise what the search below actually says about this match.

Sport: {sport}
Match: {home} vs {away}
Kick-off: {kickoff or "unknown"}
{pick_line}
{("Note: " + note) if note else ""}

Use ONLY the search results below. Never invent injuries, news or stats, and never pad with generic commentary.
If the results contain nothing specific and recent about THIS match, set foundRecentNews to false and say so plainly.
List only sources you actually took a fact from, with their real URLs.

Reply as JSON: {{"foundRecentNews": bool, "summary": "2-3 sentences", "factors": [{{"label": str, "detail": str}}] (max 4), "sources": [{{"title": str, "url": str}}] (max 5)}}

SEARCH RESULTS:
{sources}""", session=session) if relevant or note else None

    known_urls = {r["url"] for r in relevant}
    if out:
        result = {
            "foundRecentNews": bool(out.get("foundRecentNews")),
            "summary": str(out.get("summary") or "").strip(),
            "factors": [{"label": str(f.get("label", "")), "detail": str(f.get("detail", ""))}
                        for f in (out.get("factors") or []) if isinstance(f, dict)][:4],
            # Never pass through a URL the search didn't return: a model can invent plausible links.
            "sources": [{"title": str(s.get("title", "")), "url": s["url"]} for s in (out.get("sources") or [])
                        if isinstance(s, dict) and s.get("url") in known_urls][:5],
        }
    else:
        result = {
            "foundRecentNews": False,
            "summary": note or ("No summary: add GROQ_API_KEY to .env for one. The sources found are below."
                                if relevant and not key("GROQ_API_KEY") else
                                "Nothing specific about this match turned up in the search."),
            "factors": [],
            "sources": [{"title": r["title"], "url": r["url"]} for r in relevant][:5],
        }
    result.update(newsRiskFlag=risk, note=note, configured=True, cached=False,
                  at=datetime.now(timezone.utc).isoformat(timespec="seconds"))
    _cache_put(name, result)
    return result


def explain_outcome(fixture: str, kickoff: str | None, market: str, selection: str, result: str,
                    model_prob: float | None, score: str | None, sport: str = "football",
                    session: Any = requests) -> dict:
    """For a settled pick: was the result expected, or disrupted by something specific? (Jev, no prose.)"""
    empty = {"reason": None, "confidence": None, "sources": []}
    home, away = split_fixture(fixture)
    name = _cache_name("outcome", sport, (kickoff or "")[:10], fixture, market, selection)
    cached = _cache_get(name)
    if cached:
        return {**cached, "cached": True}
    if not key("TAVILY_API_KEY") or not key("TYPESAFE_API_KEY"):
        return {**empty, "note": "Needs TAVILY_API_KEY and TYPESAFE_API_KEY in .env."}
    if not _consume_quota():
        return {**empty, "note": f"Today's limit of {DAILY_LIMIT} research requests is used up."}
    results, _ = _search_pair(f"{home} vs {away} match report result {score or ''}".strip(),
                              f"{home} vs {away} {sport} reaction analysis", session)
    relevant = rank_by_relevance(results, session=session)
    if not relevant:
        _cache_put(name, empty)
        return empty
    a = _jev({"fixture": f"{home} v {away}", "scoreLine": score,
              "pickMade": f"{market} / {selection}" + (f", backed at {round(model_prob * 100)}% model confidence"
                                                       if model_prob is not None else ""),
              "outcome": result,
              "evidence": [{"title": r["title"], "url": r["url"], "content": r["content"][:700]} for r in relevant]},
             "outcome_reason", "choice", "Given the evidence, what best explains this result relative to the pick "
             "that was made?",
             {"expected": "the result is consistent with what the pick/odds implied; nothing unusual needed to explain it",
              "disrupted": "a specific, named disruption (injury, suspension, red card, major team news) is described "
                           "and plausibly explains a surprising result",
              "unclear": "the result was surprising relative to the pick, but the evidence names no specific explanation"},
             session)
    reason = (a or {}).get("choice")
    if reason not in OUTCOME_REASONS:
        out = empty
    else:
        conf = a.get("confidence")
        out = {"reason": reason, "confidence": round(float(conf), 3) if isinstance(conf, (int, float)) else None,
               "sources": [{"title": r["title"], "url": r["url"]} for r in relevant][:5]}
    _cache_put(name, out)
    return out


def _empty(summary: str, configured: bool = True) -> dict:
    return {"foundRecentNews": False, "summary": summary, "factors": [], "sources": [], "newsRiskFlag": None,
            "note": None, "configured": configured, "cached": False}


def _hours_to(kickoff: str | None) -> float | None:
    if not kickoff:
        return None
    try:
        t = datetime.fromisoformat(kickoff.replace("Z", "+00:00"))
    except ValueError:
        return None
    if t.tzinfo is None:
        t = t.replace(tzinfo=timezone.utc)
    return (t - datetime.now(timezone.utc)).total_seconds() / 3600
