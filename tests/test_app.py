"""Quick checks that the game server works. Run with:  pytest"""
import datetime as dt

import pytest

import app as game


@pytest.fixture
def client():
    return game.app.test_client()


def test_health(client):
    r = client.get("/healthz")
    assert r.status_code == 200
    assert r.get_json()["prompts"] >= 80


def test_pages_render(client):
    for path in ("/", "/unlimited"):
        r = client.get(path)
        assert r.status_code == 200
        assert game.GAME_NAME.encode() in r.data


def test_daily_has_seven_distinct_prompts(client):
    d = client.get(f"/api/daily?date={game.LAUNCH_DATE.isoformat()}").get_json()
    ids = [p["id"] for p in d["prompts"]]
    assert d["number"] == 1
    assert len(ids) == game.PROMPTS_PER_DAY == len(set(ids))


def test_daily_is_the_same_for_everyone():
    day = game.LAUNCH_DATE + dt.timedelta(days=5)
    assert game.daily_prompt_ids(day) == game.daily_prompt_ids(day)


def test_unlimited_round(client):
    r = client.get("/api/round").get_json()
    assert len(r["prompts"]) == game.PROMPTS_PER_DAY


def guess(client, pid, text):
    return client.post("/api/guess", json={"prompt_id": pid, "guess": text}).get_json()


def test_rare_beats_common(client):
    common, rare = guess(client, "animal", "dog"), guess(client, "animal", "okapi")
    assert common["ok"] and rare["ok"]
    assert common["answer"]["tier"] == "Common"
    assert rare["answer"]["tier"] == "Snowflake"
    assert rare["answer"]["points"] > common["answer"]["points"]


def test_typos_and_aliases(client):
    assert guess(client, "animal", "axolotol")["answer"]["name"] == "axolotl"
    assert guess(client, "country", "USA")["answer"]["name"] == "united states"
    assert guess(client, "hello", "Olá!")["ok"]


def test_wrong_answer(client):
    assert guess(client, "animal", "banana")["ok"] is False


def test_word_puzzles_use_dictionary(client):
    assert guess(client, "q", "quixotic")["ok"]
    assert guess(client, "q", "zebra")["ok"] is False
    assert guess(client, "palindrome", "level")["ok"]


def test_reveal(client):
    r = client.get("/api/reveal/animal").get_json()
    assert r["featured"]["legendary"]
    assert r["obvious"]
