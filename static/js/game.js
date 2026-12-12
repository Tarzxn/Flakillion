/* Game logic: Daily (same 7 for everyone) and Unlimited (endless rounds of 7).
 * Everything is saved in localStorage; there are no accounts. */
(function () {
  const $ = id => document.getElementById(id);
  const CFG = document.body.dataset;
  const NAME = CFG.name, TAGLINE = CFG.tagline;
  const PER_ROUND = +CFG.perRound || 7;
  const SECONDS = +CFG.seconds || 30;
  const LIVES = 3;

  // Tiers, from rubbish to legendary. Index matters: it drives the effects.
  const TIERS = [
    { name: "Common",    color: "#94a3b8", sq: "⬜", blurb: "everyone says that" },
    { name: "Uncommon",  color: "#34d399", sq: "🟩", blurb: "a bit off the beaten track" },
    { name: "Rare",      color: "#22d3ee", sq: "🟦", blurb: "nice find" },
    { name: "Very Rare", color: "#60a5fa", sq: "🔵", blurb: "few people go there" },
    { name: "Long Roll", color: "#a78bfa", sq: "🟪", blurb: "properly deep" },
    { name: "Avalanche", color: "#fb923c", sq: "🟧", blurb: "almost nobody says this" },
    { name: "Snowflake", color: "#fcd34d", sq: "❄️", blurb: "one in a snowflake" },
  ];
  const TIER = Object.fromEntries(TIERS.map((t, i) => [t.name, { ...t, i }]));
  const MISS_SQ = "⬛";

  const SIZES = [
    [0, "a single flake"], [1, "a pocket snowball"], [50, "football-sized"], [150, "snowman-sized"],
    [300, "a rolling boulder"], [450, "house-sized"], [600, "an avalanche"], [750, "one in a snowflake"],
  ];
  const sizeFor = s => SIZES.filter(([m]) => s >= m).pop()[1];

  // ---------------------------------------------------------------- storage
  const store = {
    get(k, d) { try { const v = JSON.parse(localStorage.getItem(k)); return v ?? d; } catch { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
  };
  const ymd = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

  // ---------------------------------------------------------------- state
  const mode = location.pathname.startsWith("/unlimited") ? "unlimited" : "daily";
  let daily = null;     // {date, number, prompts}
  let state = null;     // saved round
  let prompt = null;
  let lives = LIVES;
  let busy = false;
  let timerH = null, lastTick = null;

  const prompts = () => (mode === "daily" ? daily.prompts : state.prompts);
  const score = () => state.results.reduce((s, r) => s + r.points, 0);
  const key = () => (mode === "daily" ? `fk-daily-${daily.date}` : "fk-unlimited-v2");
  const save = () => store.set(key(), state);
  const stats = () => store.get("fk-stats", { played: 0, streak: 0, maxStreak: 0, lastDate: null, best: 0, bestUnlimited: 0, rounds: 0, flakes: [], recorded: [] });

  // ---------------------------------------------------------------- helpers
  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  async function api(path, opts) {
    const r = await fetch(path, opts);
    if (!r.ok) throw new Error(r.status);
    return r.json();
  }
  function toast(msg) {
    const t = $("toast"); t.textContent = msg; t.classList.add("show");
    clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.remove("show"), 2200);
  }
  function fmtBig(n) {
    if (n >= 1e9) return (n / 1e9).toFixed(n >= 1e10 ? 0 : 1) + " billion";
    if (n >= 1e6) return (n / 1e6).toFixed(n >= 1e7 ? 0 : 1) + " million";
    return Math.round(n).toLocaleString();
  }
  function badge(tierName, extra) {
    const t = TIER[tierName];
    const b = el("span", "tier-badge" + (t.i === 6 ? " legend" : "") + (extra ? " " + extra : ""), t.name);
    b.style.setProperty("--c", t.color);
    return b;
  }
  function chip(a) {
    const c = el("span", "chip" + (a.legendary ? " legend" : ""), a.name);
    c.style.setProperty("--c", TIER[a.tier].color);
    c.title = a.tier;
    return c;
  }
  function vibrate(p) { try { navigator.vibrate && navigator.vibrate(p); } catch {} }

  // ---------------------------------------------------------------- layout
  function setMenu(on) { document.body.classList.toggle("menu", on); updateFloor(); }
  function updateFloor() {
    requestAnimationFrame(() => {
      const card = [$("prompt-card"), $("result-card")].find(c => !c.classList.contains("hidden"));
      if (card && !document.body.classList.contains("menu")) {
        window.Scene.setFloor(card.getBoundingClientRect().top - 18);
      } else {
        window.Scene.setFloor(window.innerHeight * 0.68);
      }
    });
  }
  function showCard(id) {
    for (const c of ["prompt-card", "result-card"]) $(c).classList.toggle("hidden", c !== id);
    updateFloor();
  }
  function updateHud(animate) {
    const target = score();
    $("hud-size").textContent = sizeFor(target);
    const node = $("hud-score");
    if (!animate) { node.textContent = target; return; }
    const from = +node.textContent || 0, t0 = performance.now();
    const step = now => {
      const t = Math.min(1, (now - t0) / 1300);
      node.textContent = Math.round(from + (target - from) * (1 - Math.pow(1 - t, 3)));
      if (t < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }
  function renderPips() {
    const p = $("pips"); p.innerHTML = "";
    for (let i = 0; i < PER_ROUND; i++) {
      const d = el("i"), r = state.results[i];
      if (r) { d.className = "done"; d.style.setProperty("--c", r.tier ? TIER[r.tier].color : "#3a4256"); }
      else if (i === state.results.length) d.className = "now";
      p.append(d);
    }
  }
  function renderLives() {
    const l = $("lives"); l.innerHTML = "";
    for (let i = 0; i < LIVES; i++) l.append(el("span", i >= lives ? "lost" : ""));
  }

  // ---------------------------------------------------------------- title screen
  function showTitle() {
    setMenu(true);
    $("title-screen").classList.remove("hidden");
    $("summary").classList.add("hidden");
    showCard(null);
    const started = state.results.length > 0;
    $("btn-start").textContent = started ? "Continue" : mode === "daily" ? "Play today" : "Start a round";
    const st = stats();
    $("title-sub").textContent = mode === "daily"
      ? `Daily #${daily.number}${st.streak ? ` · 🔥 ${st.streak}-day streak` : ""}`
      : `Unlimited · round ${(state.round || 0) + 1}${st.bestUnlimited ? ` · best ${st.bestUnlimited} pts` : ""}`;
  }
  function startPlaying() {
    window.Sfx.unlock(); window.Sfx.click();
    $("title-screen").classList.add("hidden");
    setMenu(false);
    nextPrompt();
  }

  // ---------------------------------------------------------------- prompt + timer
  function nextPrompt() {
    if (state.results.length >= PER_ROUND) return showSummary();
    prompt = prompts()[state.results.length];
    lives = state.lives ?? LIVES;
    if (!state.startedAt) { state.startedAt = Date.now(); state.lives = LIVES; lives = LIVES; save(); }
    const n = state.results.length + 1;
    $("prompt-num").textContent = mode === "daily" ? `Daily #${daily.number} · ${n} of ${PER_ROUND}` : `Unlimited · ${n} of ${PER_ROUND}`;
    $("prompt-emoji").textContent = prompt.emoji;
    $("prompt-text").textContent = prompt.text;
    $("prompt-count").textContent = prompt.kind === "puzzle"
      ? `any real word · ${prompt.count.toLocaleString()} fit`
      : `${prompt.count.toLocaleString()} answers hiding`;
    $("feedback").textContent = "";
    $("guess").value = "";
    $("prompt-card").classList.remove("urgent");
    renderLives(); renderPips();
    showCard("prompt-card");
    // re-trigger entrance animation
    const pc = $("prompt-card"); pc.style.animation = "none"; void pc.offsetWidth; pc.style.animation = "";
    setTimeout(() => $("guess").focus({ preventScroll: true }), 60);
    startTimer();
  }

  function remaining() { return Math.max(0, SECONDS - (Date.now() - state.startedAt) / 1000); }
  function startTimer() {
    stopTimer();
    lastTick = null;
    const tick = () => {
      const left = remaining();
      const frac = left / SECONDS;
      $("timer-fill").style.transform = `scaleX(${frac})`;
      $("timer-ring").style.strokeDashoffset = String(97.4 * (1 - frac));
      const secs = Math.ceil(left);
      $("timer-num").textContent = secs;
      const urgent = left <= 5;
      $("prompt-card").classList.toggle("urgent", urgent);
      if (urgent && secs !== lastTick && secs > 0) { window.Sfx.tick(true); lastTick = secs; }
      if (left <= 0) { stopTimer(); if (!busy) finish(null, "time"); else finish.pendingTimeout = true; }
    };
    tick();
    timerH = setInterval(tick, 100);
  }
  function stopTimer() { clearInterval(timerH); timerH = null; }

  async function submitGuess(e) {
    e.preventDefault();
    if (busy || !prompt) return;
    const guess = $("guess").value.trim();
    if (!guess) return;
    window.Sfx.unlock();
    busy = true; $("btn-roll").disabled = true;
    try {
      const res = await api("/api/guess", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt_id: prompt.id, guess }),
      });
      if (res.ok) {
        busy = false;
        return finish(res.answer, "ok", guess, res.autocorrected);
      }
      lives--; state.lives = lives; save();
      renderLives(); window.Sfx.wrong(); vibrate(80);
      const g = $("guess"); g.classList.remove("shake"); void g.offsetWidth; g.classList.add("shake");
      window.Scene.shake();
      if (lives <= 0) { busy = false; return finish(null, "lives", guess); }
      $("feedback").textContent = `“${guess}” isn't on the list. ${lives} ${lives === 1 ? "try" : "tries"} left.`;
      g.select();
    } catch {
      $("feedback").textContent = "Couldn't reach the slopes. Check your connection.";
    } finally {
      busy = false; $("btn-roll").disabled = false;
      if (finish.pendingTimeout) { finish.pendingTimeout = false; finish(null, "time"); }
    }
  }

  // ---------------------------------------------------------------- answer → roll
  async function finish(answer, reason, guess = "", autocorrected = false) {
    if (!prompt || state.results.length >= PER_ROUND || prompts()[state.results.length] !== prompt) return;
    stopTimer();
    const p = prompt;
    prompt = null;
    const result = answer
      ? { prompt_id: p.id, prompt: p.text, guess, answer: answer.name, tier: answer.tier, points: answer.points, legendary: answer.legendary }
      : { prompt_id: p.id, prompt: p.text, guess, answer: null, tier: null, points: 0, legendary: false, reason };
    state.results.push(result);
    state.startedAt = null; state.lives = LIVES;
    save();
    if (answer && answer.legendary) {
      const st = stats();
      if (!st.flakes.includes(answer.name)) { st.flakes.push(answer.name); store.set("fk-stats", st); }
    }
    renderPips();
    const revealP = api(`/api/reveal/${p.id}`).catch(() => null);

    const t = answer ? TIER[answer.tier] : null;
    const card = $("result-card");
    card.classList.toggle("dud", !answer || t.i === 0);
    card.style.setProperty("--c", t ? t.color : "#3a4256");
    $("result-label").textContent = answer ? "You rolled" : reason === "time" ? "Out of time" : reason === "skip" ? "You gave up" : "Out of tries";
    $("result-answer").textContent = answer ? answer.name : "Melted";
    const tb = $("result-tier");
    tb.className = "tier-badge" + (!answer ? " melted" : t.i === 6 ? " legend" : "");
    tb.textContent = answer ? t.name : "0 pts";
    tb.style.setProperty("--c", t ? t.color : "transparent");

    const stat = $("result-stat"); stat.innerHTML = "";
    if (answer) {
      const line = el("div");
      if (answer.legendary) line.innerHTML = `<b>One in a snowflake.</b> You found a hand-picked legendary answer.`;
      else if (answer.pct < 0.05) line.innerHTML = `One of the <b>most obvious</b> answers there is` +
        (answer.oneIn ? ` (about 1 in ${fmtBig(answer.oneIn)} words)` : "") + ".";
      else line.innerHTML = `Rarer than <b>${answer.rarerThan.toLocaleString()}</b> of ${answer.of.toLocaleString()} answers` +
        (answer.oneIn ? ` · about 1 in ${fmtBig(answer.oneIn)} words` : "") + ".";
      if (autocorrected && guess.toLowerCase() !== answer.name.toLowerCase()) line.append(el("span", "small", ` (read “${guess}” as ${answer.name})`));
      stat.append(line);
      const m = el("div", "meter"); m.append(el("i")); m.style.setProperty("--c", t.color); stat.append(m);
      requestAnimationFrame(() => requestAnimationFrame(() => m.style.setProperty("--fill", Math.max(2, answer.pct * 100) + "%")));
      const pl = el("div", "pts-line");
      pl.append(el("span", null, t.blurb)); const b = el("b", null, `+${answer.points}`); pl.append(b);
      stat.append(pl);
    } else {
      stat.textContent = reason === "time" ? "The timer melted your snowball. Here's what was out there:" : "No snow stuck this time. Here's what was out there:";
    }
    const last = state.results.length >= PER_ROUND;
    $("btn-next").textContent = last ? "See your snowball →" : "Next prompt →";
    $("reveal").innerHTML = "";
    showCard("result-card");
    setTimeout(() => $("btn-next").focus({ preventScroll: true }), 50);

    // roll, with effects that scale with rarity
    updateHud(true);
    popTier(answer, reason);
    if (answer) {
      window.Sfx.roll(answer.points, t.i <= 0 ? 700 : 1600);
      window.Sfx.tier(t.i, answer.legendary);
      if (t.i >= 4) vibrate(t.i >= 5 ? [30, 40, 60] : 40);
    } else {
      window.Sfx.melt(); window.Scene.fizzle(); vibrate([60, 40, 60]);
    }
    const rollP = window.Scene.roll(answer ? answer.points : 0, t ? t.color : "#94a3b8", t ? t.i : -1, answer && answer.legendary, score());

    const rev = await revealP;
    if (rev) {
      const box = $("reveal");
      if (rev.featured) {
        const f = el("div", "featured");
        f.append(el("h4", null, "The one to find"));
        const row = el("div", "chips"); row.append(chip(rev.featured)); f.append(row); box.append(f);
      }
      const add = (title, list) => {
        if (!list.length) return;
        const w = el("div"); w.append(el("h4", null, title));
        const row = el("div", "chips"); list.forEach(a => row.append(chip(a))); w.append(row); box.append(w);
      };
      add("Deeper finds", rev.rarest);
      add("What most people say", rev.obvious);
      updateFloor();
    }
    await rollP;
  }

  function popTier(answer, reason) {
    const p = $("pop"); p.innerHTML = "";
    if (!answer) {
      const tt = el("div", "pop-tier", reason === "time" ? "TIME!" : "MELTED");
      tt.style.setProperty("--c", "#ff8a98"); tt.style.fontSize = "clamp(34px,7vw,56px)";
      p.append(tt);
    } else {
      const t = TIER[answer.tier];
      const tt = el("div", "pop-tier", t.name.toUpperCase());
      tt.style.setProperty("--c", t.color);
      // rubbish answers get a small grey 'meh'; rare ones get louder
      tt.style.fontSize = `clamp(${26 + t.i * 5}px, ${5 + t.i * 1.1}vw, ${40 + t.i * 9}px)`;
      if (t.i === 0) tt.classList.add("meh");
      p.append(tt, el("div", "pop-pts", `+${answer.points}`));
      if (t.i === 0) p.append(el("div", "pop-sub", "meh. everyone says that"));
      if (t.i === 6) p.append(el("div", "pop-sub", "✦ one in a snowflake ✦"));
    }
    p.classList.remove("show"); void p.offsetWidth; p.classList.add("show");
  }

  function skip() {
    if (busy || !prompt) return;
    finish(null, "skip");
  }

  // ---------------------------------------------------------------- summary
  function grid() { return state.results.map(r => (r.tier ? TIER[r.tier].sq : MISS_SQ)).join(""); }
  function shareText() {
    const head = mode === "daily" ? `${NAME} #${daily.number}` : `${NAME} ∞`;
    return `${head} · ${score()} pts\n${grid()}\n${sizeFor(score())}\n${location.origin}${mode === "daily" ? "" : "/unlimited"}`;
  }

  function showSummary() {
    stopTimer();
    record();
    setMenu(true);
    showCard(null);
    const st = stats();
    $("summary-title").textContent = mode === "daily" ? `${NAME} #${daily.number}` : `Unlimited · round ${state.round || 1}`;
    $("summary-score").textContent = 0;
    $("summary-size").textContent = `Your snowball: ${sizeFor(score())}`;
    const g = $("summary-grid"); g.innerHTML = "";
    state.results.forEach((r, i) => {
      const tile = el("i", r.tier ? "" : "miss", r.tier ? (r.legendary ? "❄" : "") : "✕");
      if (r.tier) tile.style.setProperty("--c", TIER[r.tier].color);
      tile.style.animationDelay = `${0.15 + i * 0.09}s`;
      tile.title = r.tier || "melted";
      g.append(tile);
    });
    const list = $("summary-list"); list.innerHTML = "";
    for (const r of state.results) {
      const li = el("li"), q = el("span", "q", r.prompt);
      q.prepend(el("b", null, r.answer || (r.reason === "time" ? "out of time" : "melted")));
      li.append(q);
      const t = el("span", "t", r.tier ? `${r.tier} · ${r.points}` : "0");
      if (r.tier) t.style.setProperty("--c", TIER[r.tier].color);
      li.append(t); list.append(li);
    }
    $("summary-best").textContent = mode === "daily"
      ? `🔥 streak ${st.streak} · best day ${st.best} pts`
      : `best round ${st.bestUnlimited} pts · ${st.rounds} rounds played`;
    $("btn-again").textContent = mode === "daily" ? "Unlimited ∞" : "Roll again ↻";
    $("countdown").classList.toggle("hidden", mode !== "daily");
    $("summary").classList.remove("hidden");
    // count the score up
    const target = score(), t0 = performance.now();
    const step = now => { const k = Math.min(1, (now - t0) / 1400); $("summary-score").textContent = Math.round(target * (1 - Math.pow(1 - k, 3))); if (k < 1) requestAnimationFrame(step); };
    requestAnimationFrame(step);
    if (mode === "daily") tickCountdown();
  }

  function record() {
    const st = stats();
    if (mode === "daily") {
      if (st.recorded.includes(daily.date)) return;
      st.recorded = [...st.recorded.slice(-60), daily.date];
      st.played++;
      const y = new Date(daily.date + "T12:00:00"); y.setDate(y.getDate() - 1);
      st.streak = st.lastDate === ymd(y) ? st.streak + 1 : 1;
      st.maxStreak = Math.max(st.maxStreak, st.streak);
      st.lastDate = daily.date;
      st.best = Math.max(st.best, score());
    } else {
      if (state.recorded) return;
      state.recorded = true; save();
      st.rounds = (st.rounds || 0) + 1;
      st.bestUnlimited = Math.max(st.bestUnlimited || 0, score());
    }
    store.set("fk-stats", st);
  }

  function tickCountdown() {
    const now = new Date(), mid = new Date(now); mid.setHours(24, 0, 0, 0);
    const s = Math.max(0, Math.floor((mid - now) / 1000));
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
    $("countdown").textContent = `New prompts in ${h}h ${String(m).padStart(2, "0")}m ${String(sec).padStart(2, "0")}s`;
    if (s === 0) location.reload();
    clearTimeout(tickCountdown.h); tickCountdown.h = setTimeout(tickCountdown, 1000);
  }

  async function share() {
    const text = shareText();
    try {
      if (navigator.share && matchMedia("(pointer: coarse)").matches) { await navigator.share({ text }); return; }
      await navigator.clipboard.writeText(text);
      toast("Copied! Paste it anywhere ❄");
    } catch { toast("Couldn't copy. Try again?"); }
  }

  async function again() {
    if (mode === "daily") { location.href = "/unlimited"; return; }
    await newUnlimitedRound();
    $("summary").classList.add("hidden");
    window.Scene.reset(); updateHud(false);
    startPlaying();
  }

  async function newUnlimitedRound() {
    const recent = (state && state.recent) || [];
    const round = await api(`/api/round?exclude=${encodeURIComponent(recent.slice(-40).join(","))}`);
    state = {
      round: ((state && state.round) || 0) + 1,
      prompts: round.prompts, results: [], startedAt: null, lives: LIVES,
      recent: [...recent, ...round.prompts.map(p => p.id)].slice(-60),
    };
    save();
  }

  // ---------------------------------------------------------------- dialogs
  function openStats() {
    const st = stats();
    const g = $("stats-grid"); g.innerHTML = "";
    for (const [v, l] of [[st.played, "days"], [st.streak, "streak"], [st.best, "best day"], [st.bestUnlimited || 0, "best ∞"]]) {
      const d = el("div"); d.append(el("b", null, v), el("span", null, l)); g.append(d);
    }
    const f = $("stats-flakes"); f.innerHTML = "";
    if (!st.flakes.length) f.append(el("span", "empty", "None yet. Think weirder."));
    for (const n of st.flakes) f.append(chip({ name: n, tier: "Snowflake", legendary: true }));
    $("dlg-stats").showModal();
  }
  function buildLegend() {
    const box = $("tier-legend");
    for (const t of TIERS) box.append(badge(t.name), el("span", null, t.blurb));
  }
  function syncSoundBtn() {
    const b = $("btn-sound");
    b.classList.toggle("off", window.Sfx.muted);
    b.setAttribute("aria-label", window.Sfx.muted ? "Sound off" : "Sound on");
  }

  // ---------------------------------------------------------------- boot
  async function boot() {
    document.querySelectorAll(".modes a").forEach(a => a.classList.toggle("active", a.dataset.mode === mode));
    window.Scene.init($("scene"));
    buildLegend(); syncSoundBtn();

    $("guess-form").addEventListener("submit", submitGuess);
    $("btn-skip").addEventListener("click", skip);
    $("btn-next").addEventListener("click", () => { window.Sfx.click(); nextPrompt(); });
    $("btn-start").addEventListener("click", startPlaying);
    $("btn-share").addEventListener("click", share);
    $("btn-again").addEventListener("click", again);
    $("btn-help").addEventListener("click", () => $("dlg-help").showModal());
    $("btn-stats").addEventListener("click", openStats);
    $("btn-sound").addEventListener("click", () => { window.Sfx.toggle(); syncSoundBtn(); window.Sfx.click(); });
    document.querySelectorAll("dialog [data-close]").forEach(b => b.addEventListener("click", () => b.closest("dialog").close()));
    document.querySelectorAll("dialog").forEach(d => d.addEventListener("click", e => { if (e.target === d) d.close(); }));
    window.addEventListener("resize", updateFloor);
    new ResizeObserver(updateFloor).observe($("sheet"));

    try {
      if (mode === "daily") {
        daily = await api(`/api/daily?date=${ymd(new Date())}`);
        state = store.get(key(), null) || { results: [], startedAt: null, lives: LIVES };
      } else {
        state = store.get(key(), null);
        if (!state || !state.prompts) { state = null; await newUnlimitedRound(); }
      }
    } catch {
      $("title-sub").textContent = "The slopes are closed right now. Refresh to try again.";
      $("btn-start").disabled = true;
      return;
    }
    window.Scene.restore(state.results.map(r => ({ points: r.points, color: r.tier ? TIER[r.tier].color : "#fff", legendary: r.legendary })));
    updateHud(false); renderPips();

    if (state.results.length >= PER_ROUND) return showSummary();
    if (state.startedAt) {          // they reloaded mid-prompt: the clock kept running
      $("title-screen").classList.add("hidden"); setMenu(false);
      return nextPrompt();
    }
    showTitle();
    if (!store.get("fk-seen-help", false)) { store.set("fk-seen-help", true); setTimeout(() => $("dlg-help").showModal(), 500); }
  }

  boot();
})();
