"""Flakillion: a daily rare-word snowball game. One in a snowflake.

Run locally:   python app.py            (http://localhost:5000)
On Render:     gunicorn app:app         (see render.yaml)
"""
import datetime as dt
import json
import os
import pathlib
import random
import unicodedata

from flask import Flask, abort, jsonify, render_template, request

ROOT = pathlib.Path(__file__).resolve().parent
# ---- change these to rename / retune the game -------------------------------
GAME_NAME = os.environ.get("GAME_NAME", "Flakillion")
TAGLINE = "one in a snowflake."
LAUNCH_DATE = dt.date(2026, 12, 12)   # puzzle #1
PROMPTS_PER_DAY = 7                   # daily puzzle and each Unlimited round
SECONDS_PER_PROMPT = 30               # time limit for each prompt
# -----------------------------------------------------------------------------
MAX_GUESS_LEN = 60

app = Flask(__name__)
app.json.ensure_ascii = False


# ---------------------------------------------------------------- data

def norm(s: str) -> str:
    """Lowercase, strip accents/punctuation and a leading article."""
    s = unicodedata.normalize("NFKD", (s or "").lower().strip())
    s = "".join(c for c in s if not unicodedata.combining(c))
    s = s.replace("&", " and ")
    s = "".join(c if c.isalnum() else " " for c in s)
    words = s.split()
    if len(words) > 1 and words[0] in ("the", "a", "an"):
        words = words[1:]
    return " ".join(words)


def load_prompts():
    data = json.loads((ROOT / "data" / "prompts.json").read_text(encoding="utf-8"))
    prompts = {}
    for p in data["prompts"]:
        index = {}  # normalised spelling -> answer
        for a in p["answers"]:
            for spelling in [a["name"], *a["aliases"]]:
                index.setdefault(norm(spelling), a)
                # also accept without spaces/hyphens: 'icecream' for 'ice cream'
                index.setdefault(norm(spelling).replace(" ", ""), a)
        p["index"] = index
        prompts[p["id"]] = p
    return prompts


PROMPTS = load_prompts()
PROMPT_IDS = sorted(PROMPTS)


# ---------------------------------------------------------------- matching

def levenshtein(a: str, b: str, limit: int) -> int:
    """Edit distance, giving up early once it must exceed `limit`."""
    if abs(len(a) - len(b)) > limit:
        return limit + 1
    prev = list(range(len(b) + 1))
    for i, ca in enumerate(a, 1):
        cur = [i]
        best = i
        for j, cb in enumerate(b, 1):
            v = min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (ca != cb))
            cur.append(v)
            best = min(best, v)
        if best > limit:
            return limit + 1
        prev = cur
    return prev[-1]


def allowed_typos(word: str) -> int:
    n = len(word.replace(" ", ""))
    if n < 4:
        return 0
    if n < 8:
        return 1
    return 2


def match(prompt, guess: str):
    """Return (answer, matched_spelling, was_autocorrected) or (None, None, False)."""
    g = norm(guess)
    if not g:
        return None, None, False
    idx = prompt["index"]
    for key in (g, g.replace(" ", "")):
        if key in idx:
            return idx[key], key, False
    # Forgiving autocorrect: nearest spelling (names *and* aliases) within the typo budget.
    # Word puzzles need a real word spelt right; categories forgive typos.
    limit = 0 if prompt.get("kind") == "puzzle" else allowed_typos(g)
    if limit == 0:
        return None, None, False
    best, best_key, best_d = None, None, limit + 1
    for key, ans in idx.items():
        d = levenshtein(g, key, limit)
        if d < best_d:
            best, best_key, best_d = ans, key, d
            if d == 1:
                break
    if best_d <= limit:
        return best, best_key, True
    return None, None, False


def public_answer(prompt, a):
    one_in = None
    if prompt["scoring"] == "freq" and a.get("zipf"):
        # Zipf = log10(occurrences per billion words) -> "1 in N words"
        one_in = int(round(10 ** (9 - a["zipf"])))
    n = len(prompt["answers"])
    return {
        "name": a["name"],
        "tier": a["tier"],
        "rarerThan": round(a["pct"] * (n - 1)),
        "of": n,
        "points": a["points"],
        "legendary": a["legendary"],
        "pct": a["pct"],
        "oneIn": one_in,
        "scoring": prompt["scoring"],
    }


def public_prompt(p):
    return {"id": p["id"], "text": p["text"], "emoji": p["emoji"], "count": len(p["answers"]),
            "kind": p.get("kind", "category")}


# ---------------------------------------------------------------- daily puzzle

def puzzle_number(day: dt.date) -> int:
    return (day - LAUNCH_DATE).days + 1


def daily_prompt_ids(day: dt.date):
    """Same 7 prompts for everyone on a given day. Prompts are dealt out of a
    shuffled deck so none repeat until the whole deck has been used."""
    n = puzzle_number(day) - 1
    per_cycle = max(1, len(PROMPT_IDS) // PROMPTS_PER_DAY)
    cycle, slot = divmod(n, per_cycle)
    deck = random.Random(f"flakillion-cycle-{cycle}").sample(PROMPT_IDS, len(PROMPT_IDS))
    return deck[slot * PROMPTS_PER_DAY:(slot + 1) * PROMPTS_PER_DAY]


def requested_day() -> dt.date:
    """Players send their local date so the puzzle flips at *their* midnight.
    Only today ±1 day (UTC) is allowed, so nobody can peek ahead."""
    today = dt.datetime.now(dt.timezone.utc).date()
    try:
        day = dt.date.fromisoformat(request.args.get("date", ""))
    except ValueError:
        return today
    if abs((day - today).days) > 1 or day < LAUNCH_DATE:
        return today if today >= LAUNCH_DATE else LAUNCH_DATE
    return day


# ---------------------------------------------------------------- routes

@app.get("/")
@app.get("/unlimited")
def index():
    return render_template("index.html", game_name=GAME_NAME, tagline=TAGLINE,
                           per_round=PROMPTS_PER_DAY, seconds=SECONDS_PER_PROMPT)


@app.get("/healthz")
def healthz():
    return {"ok": True, "prompts": len(PROMPTS)}


@app.get("/api/daily")
def api_daily():
    day = requested_day()
    return jsonify({
        "date": day.isoformat(),
        "number": puzzle_number(day),
        "prompts": [public_prompt(PROMPTS[i]) for i in daily_prompt_ids(day)],
    })


@app.get("/api/round")
def api_round():
    """A fresh Unlimited round: 7 random prompts, avoiding ones played recently."""
    recent = set(request.args.get("exclude", "").split(","))
    pool = [i for i in PROMPT_IDS if i not in recent]
    if len(pool) < PROMPTS_PER_DAY:
        pool = PROMPT_IDS
    return jsonify({"prompts": [public_prompt(PROMPTS[i]) for i in random.sample(pool, PROMPTS_PER_DAY)]})


@app.post("/api/guess")
def api_guess():
    body = request.get_json(silent=True) or {}
    prompt = PROMPTS.get(body.get("prompt_id"))
    if not prompt:
        abort(404)
    guess = str(body.get("guess", ""))[:MAX_GUESS_LEN]
    ans, _, corrected = match(prompt, guess)
    if not ans:
        return jsonify({"ok": False, "guess": guess})
    return jsonify({"ok": True, "guess": guess, "autocorrected": corrected,
                    "answer": public_answer(prompt, ans)})


@app.get("/api/reveal/<prompt_id>")
def api_reveal(prompt_id):
    """The rarest finds and the obvious picks for a prompt (shown after you answer)."""
    prompt = PROMPTS.get(prompt_id)
    if not prompt:
        abort(404)
    legends = [a for a in prompt["answers"] if a["legendary"]]
    deep = sorted((a for a in prompt["answers"] if not a["legendary"]), key=lambda a: -a["pct"])
    # the featured "one to find" answer, the same for everyone on a given prompt
    featured = legends[0] if legends else (deep[0] if deep else None)
    return jsonify({
        "count": len(prompt["answers"]),
        "featured": public_answer(prompt, featured) if featured else None,
        "rarest": [public_answer(prompt, a) for a in (legends[1:] + deep)[:5]],
        # source lists start with the obvious answers
        "obvious": [public_answer(prompt, a) for a in sorted(prompt["answers"], key=lambda a: a["rank"])[:3]],
    })


if __name__ == "__main__":
    app.run(host="0.0.0.0", port=int(os.environ.get("PORT", 5000)), debug=True)
