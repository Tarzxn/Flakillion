"""Build data/prompts.json from data/prompts_source.json.

Works out how rare every answer is, so the web app doesn't need to at runtime.

  'freq'  prompts: rarity mostly comes from how often the word appears in real
                   English text (the `wordfreq` library, Zipf scale: ~7 = "the",
                   ~1 = very rare), blended with its position in the source list.
  'order' prompts: the source list is already sorted from most common to rarest.

Each answer gets a percentile *within its prompt* (0 = most obvious, 1 = rarest),
which sets its points and its tier. Answers in a prompt's "legendary" list always
get the top tier: Snowflake ("one in a snowflake").

Run after editing the source file:
    pip install -r requirements-dev.txt
    python scripts/build_rarity.py
"""
import json
import pathlib
import re
import sys
import unicodedata

ROOT = pathlib.Path(__file__).resolve().parent.parent
SRC = ROOT / "data" / "prompts_source.json"
OUT = ROOT / "data" / "prompts.json"
DICT_OUT = ROOT / "data" / "dictionary.txt"
WORDLISTS = ["/usr/share/dict/british-english-large", "/usr/share/dict/american-english-large",
             "/usr/share/dict/british-english", "/usr/share/dict/american-english", "/usr/share/dict/words"]

# (min percentile, tier name). Checked top-down.
TIERS = [
    (0.95, "Avalanche"),
    (0.85, "Long Roll"),
    (0.70, "Very Rare"),
    (0.50, "Rare"),
    (0.25, "Uncommon"),
    (0.00, "Common"),
]
LEGENDARY_TIER = "Snowflake"
LEGENDARY_POINTS = 120
FREQ_WEIGHT = 0.65   # rest comes from position in the source list


def norm(s: str) -> str:
    """Lowercase, strip accents and punctuation so 'Olá!' == 'ola'."""
    s = unicodedata.normalize("NFKD", s.lower().strip())
    s = "".join(c for c in s if not unicodedata.combining(c))
    s = s.replace("&", " and ")
    s = "".join(c if c.isalnum() else " " for c in s)
    return " ".join(s.split())


def phrase_zipf(zipf_frequency, name: str) -> float:
    """wordfreq scores a phrase like 'sea star' almost as common as its words,
    so knock off 1 Zipf point per extra word: phrases are rarer than their parts."""
    words = norm(name).split()
    z = zipf_frequency(" ".join(words), "en")
    return max(0.0, z - 1.0 * (len(words) - 1))


def tier_for(pct: float) -> str:
    for cutoff, name in TIERS:
        if pct >= cutoff:
            return name
    return TIERS[-1][1]


def percentiles(values, higher_is_rarer):
    """Rank-based percentile with ties averaged. Returns list in input order."""
    n = len(values)
    if n == 1:
        return [1.0]
    order = sorted(range(n), key=lambda i: values[i], reverse=not higher_is_rarer)
    pct = [0.0] * n
    i = 0
    while i < n:
        j = i
        while j + 1 < n and values[order[j + 1]] == values[order[i]]:
            j += 1
        avg_rank = (i + j) / 2
        for k in range(i, j + 1):
            pct[order[k]] = avg_rank / (n - 1)
        i = j + 1
    return pct


def load_dictionary(zipf_frequency):
    """All lowercase a-z words (3+ letters) from the system word lists.
    Capitalised entries (names, places) are skipped. Cached to data/dictionary.txt
    so the build also works on machines without the word lists."""
    words = set()
    for f in WORDLISTS:
        path = pathlib.Path(f)
        if path.exists():
            for w in path.read_text(encoding="utf-8", errors="ignore").split():
                if re.fullmatch(r"[a-z]{3,}", w):
                    words.add(w)
    if words:
        rows = sorted((w, round(zipf_frequency(w, "en"), 2)) for w in words)
        DICT_OUT.write_text("\n".join(f"{w}\t{z}" for w, z in rows), encoding="utf-8")
    elif DICT_OUT.exists():
        rows = [(w, float(z)) for w, z in (l.split("\t") for l in DICT_OUT.read_text(encoding="utf-8").splitlines())]
    else:
        sys.exit("No word list found. On Debian/Ubuntu: sudo apt install wbritish-large wamerican-large")
    print(f"  dictionary: {len(rows)} words")
    return rows


def build_puzzle(p, rows, zipf_frequency):
    if p["rule"] == "palindrome":
        match = lambda w: w == w[::-1]
    else:
        rx = re.compile(p["rule"])
        match = lambda w: rx.search(w) is not None
    found = [(w, z) for w, z in rows if match(w)]
    legendary = {norm(x) for x in p.get("legendary", [])}
    # legendary words missing from the word list are still accepted if they fit the rule
    have = {w for w, _ in found}
    found += [(w, round(zipf_frequency(w, "en"), 2)) for w in legendary if w not in have and match(w)]
    # most common first, like the hand-made lists
    found.sort(key=lambda wz: -wz[1])
    missing = legendary - {w for w, _ in found}
    if missing:
        print(f"  ! {p['id']}: legendary not in dictionary: {sorted(missing)}")
    answers = [{"name": w, "aliases": [], "zipf": z} for w, z in found]
    # The dictionary is full of very obscure words, so ranking within it would
    # make even good finds look common. Score puzzles on absolute rarity instead:
    # Zipf 5.2+ (everyday words) -> 0, Zipf 1.0 or less (almost never written) -> 1.
    pct = [min(1.0, max(0.0, (5.2 - z) / 4.2)) for _, z in found]
    return answers, pct, legendary


def score(answers, pct, legendary):
    for rank, (a, q) in enumerate(zip(answers, pct)):
        a["rank"] = rank
        a["pct"] = round(q, 4)
        if norm(a["name"]) in legendary:
            a["legendary"], a["tier"], a["points"] = True, LEGENDARY_TIER, LEGENDARY_POINTS
        else:
            a["legendary"], a["tier"], a["points"] = False, tier_for(q), int(round(5 + 95 * q))


def main():
    try:
        from wordfreq import zipf_frequency
    except ImportError:
        sys.exit("wordfreq missing: pip install -r requirements-dev.txt")

    src = json.loads(SRC.read_text(encoding="utf-8"))
    out = []
    for p in src["prompts"]:
        seen = set()
        answers = []
        for raw in p["answers"]:
            names = [x.strip() for x in raw.split("|") if x.strip()]
            key = norm(names[0])
            if key in seen:
                continue  # duplicate in the source list
            seen.add(key)
            answers.append({"name": names[0], "aliases": names[1:]})

        legendary = {norm(x) for x in p.get("legendary", [])}
        missing = legendary - {norm(a["name"]) for a in answers}
        if missing:
            print(f"  ! {p['id']}: legendary not in answers: {sorted(missing)}")

        if p.get("scoring") == "order":
            pct = percentiles(list(range(len(answers))), higher_is_rarer=True)
            for a in answers:
                a["zipf"] = None
        else:
            zipfs = []
            for a in answers:
                # Use the most common spelling, so 'aluminium' isn't 'rarer' than 'aluminum'.
                z = max(phrase_zipf(zipf_frequency, n) for n in [a["name"], *a["aliases"]])
                a["zipf"] = round(z, 2)
                zipfs.append(z)
            freq_pct = percentiles(zipfs, higher_is_rarer=False)
            # Word frequency alone gets fooled by words with other meanings
            # ('box' the tree, 'jet' the gemstone). The source lists are written
            # roughly obvious-first, so blend in list position to soften that.
            pos_pct = percentiles(list(range(len(answers))), higher_is_rarer=True)
            blended = [FREQ_WEIGHT * f + (1 - FREQ_WEIGHT) * o for f, o in zip(freq_pct, pos_pct)]
            pct = percentiles(blended, higher_is_rarer=True)

        score(answers, pct, legendary)

        out.append({
            "id": p["id"],
            "text": p["text"],
            "emoji": p.get("emoji", "❄️"),
            "scoring": p.get("scoring", "freq"),
            "answers": answers,
        })
        print(f"  {p['id']:<12} {len(answers):>4} answers")

    rows = load_dictionary(zipf_frequency)
    for p in src.get("puzzles", []):
        answers, pct, legendary = build_puzzle(p, rows, zipf_frequency)
        score(answers, pct, legendary)
        out.append({"id": p["id"], "text": p["text"], "emoji": p.get("emoji", "🔤"),
                    "scoring": "freq", "kind": "puzzle", "answers": answers})
        print(f"  {p['id']:<12} {len(answers):>4} words (puzzle)")

    OUT.write_text(json.dumps({"prompts": out}, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"Wrote {OUT.relative_to(ROOT)} ({len(out)} prompts)")


if __name__ == "__main__":
    main()
