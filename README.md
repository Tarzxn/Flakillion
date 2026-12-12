# ❄ Flakillion

*one in a snowflake.*

A daily word game. You get 7 prompts with 30 seconds each, like *name an animal*, *say hello in another language*, or *a word with two Zs*. The **rarer** your answer, the further your snowball rolls and the bigger it grows. Say "dog" and it fizzles. Say "okapi" and you get an explosion of gold snowflakes.

- **Daily**: the same 7 prompts for everyone, new at your local midnight, with a shareable result grid
- **∞ Unlimited**: rounds of 7 random prompts. Each round starts a fresh snowball.
- **85 prompts**: 61 categories (movies, dog breeds, cheeses, collective nouns, programming languages…) plus 24 word puzzles checked against a **118,000-word dictionary**
- About 33,000 accepted answers, with forgiving autocorrect for categories (nicknames and alternative spellings count)
- A 30-second timer, three tries per prompt, sound effects (mute button in the top bar), and streaks saved in the browser. No accounts and no database.

## Tiers

| | Tier | How rare | Points |
|---|---|---|---|
| ⬜ | Common | everyone says that | 5–29 |
| 🟩 | Uncommon | top 75% | 29–52 |
| 🟦 | Rare | top 50% | 52–71 |
| 🔵 | Very Rare | top 30% | 71–86 |
| 🟪 | Long Roll | top 15% | 86–95 |
| 🟧 | Avalanche | top 5% | 95–100 |
| ❄️ | Snowflake | hand-picked legendary answers | 120 |

The effects grow with each tier: grey fizzle → coloured glow trail → ring burst → screen shake and confetti → gold flash.

## Run it locally

```bash
python -m venv .venv
source .venv/bin/activate          # Windows: .venv\Scripts\activate
pip install -r requirements.txt
python app.py                      # http://localhost:5000
pytest                             # optional: run the tests (pip install pytest)
```

## GitHub → Render

1. Create an empty GitHub repo and push this folder:
   ```bash
   git init && git add . && git commit -m "Flakillion"
   git branch -M main
   git remote add origin https://github.com/<you>/<repo>.git
   git push -u origin main
   ```
2. On Render choose **New → Blueprint** and pick the repo. `render.yaml` sets everything up.
   (Manual setup also works: **New → Web Service**, Python, build command `pip install -r requirements.txt`, start command `gunicorn app:app`.)
3. Every push to `main` redeploys automatically, and GitHub Actions runs the tests (`.github/workflows/ci.yml`).

On the free plan, the first visit after a quiet spell takes about 30 seconds while it wakes up.

## Rename or retune

Everything is at the top of `app.py`:

```python
GAME_NAME = "Flakillion"          # or set the GAME_NAME env var on Render
TAGLINE = "one in a snowflake."
PROMPTS_PER_DAY = 7
SECONDS_PER_PROMPT = 30
```

## Add prompts

Edit `data/prompts_source.json`.

**Categories** list every accepted answer. Put the obvious ones first, and write alternative spellings after `|`:

```json
{ "id": "fruit", "text": "Name a fruit", "emoji": "🍓", "scoring": "freq",
  "legendary": ["salak"], "answers": ["apple", "banana", "salak|snake fruit"] }
```

- `"freq"` scores answers by how often they appear in real English writing (the `wordfreq` library), blended with their position in your list.
- `"order"` means your list is already sorted from most common to rarest. Good for movies, people and phrases.

**Word puzzles** accept any dictionary word that matches a regular expression:

```json
{ "id": "two-z", "text": "A word with two Zs", "emoji": "💤", "rule": "z.*z", "legendary": ["zigzag"] }
```

Then rebuild and commit:

```bash
pip install -r requirements-dev.txt
python scripts/build_rarity.py     # writes data/prompts.json and data/dictionary.txt
```

The dictionary comes from the standard Debian/Ubuntu word lists (`sudo apt install wbritish-large wamerican-large`). Only lowercase entries are kept, so names and places don't count. The built `data/dictionary.txt` is committed, so you only need the word lists to change it.

## Files

```
app.py                     Flask server + API (/api/daily, /api/round, /api/guess, /api/reveal/<id>)
data/prompts_source.json   the prompts you edit
data/prompts.json          built: every answer with its rarity
data/dictionary.txt        built: 118k words with frequency scores
scripts/build_rarity.py    builds the two files above
templates/index.html       the page
static/js/scene.js         full-screen canvas: snowfield, snowball, effects
static/js/game.js          game flow, timer, saving, sharing
static/js/sound.js         synthesised sound effects
static/css/style.css       styles
tests/                     pytest checks (run by GitHub Actions)
render.yaml                Render config
```
