/* Tiny synthesised sound effects (no audio files needed). */
(function () {
  let ctx = null, master = null;
  let muted = localStorage.getItem("fk-muted") === "1";

  function ensure() {
    if (ctx) { if (ctx.state === "suspended") ctx.resume(); return ctx; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
    master = ctx.createGain(); master.gain.value = 0.5; master.connect(ctx.destination);
    return ctx;
  }

  function tone(freq, start, dur, type = "sine", vol = 0.3) {
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type; o.frequency.value = freq;
    g.gain.setValueAtTime(0, start);
    g.gain.linearRampToValueAtTime(vol, start + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, start + dur);
    o.connect(g).connect(master); o.start(start); o.stop(start + dur + 0.05);
  }

  function noise(start, dur, freq, vol) {
    const len = Math.ceil(ctx.sampleRate * dur), buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (0.6 + 0.4 * Math.sin(i / 900));
    const src = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
    src.buffer = buf; f.type = "lowpass"; f.frequency.value = freq;
    g.gain.setValueAtTime(0, start); g.gain.linearRampToValueAtTime(vol, start + 0.08);
    g.gain.linearRampToValueAtTime(0, start + dur);
    src.connect(f).connect(g).connect(master); src.start(start);
  }

  const NOTES = [523.25, 587.33, 659.25, 783.99, 880, 1046.5, 1174.66, 1318.5];

  const Sfx = {
    get muted() { return muted; },
    toggle() { muted = !muted; localStorage.setItem("fk-muted", muted ? "1" : "0"); if (!muted) ensure(); return muted; },
    unlock() { if (!muted) ensure(); },
    roll(points, ms) {
      if (muted || !ensure()) return;
      noise(ctx.currentTime, ms / 1000, 500 + points * 6, 0.22);
    },
    tier(index, legendary) {
      if (muted || !ensure()) return;
      const t = ctx.currentTime + 0.15;
      if (legendary) {
        [0, 2, 4, 5, 7].forEach((n, i) => tone(NOTES[n], t + i * 0.09, 0.7, "triangle", 0.22));
        tone(NOTES[7] * 2, t + 0.5, 1.2, "sine", 0.12);
        return;
      }
      tone(NOTES[index], t, 0.45, "triangle", 0.25);
      tone(NOTES[Math.min(7, index + 2)], t + 0.08, 0.5, "sine", 0.15);
    },
    wrong() {
      if (muted || !ensure()) return;
      tone(180, ctx.currentTime, 0.18, "square", 0.08); tone(140, ctx.currentTime + 0.09, 0.2, "square", 0.08);
    },
    melt() {
      if (muted || !ensure()) return;
      const t = ctx.currentTime;
      [392, 330, 262].forEach((f, i) => tone(f, t + i * 0.12, 0.35, "sine", 0.18));
    },
    tick(urgent) {
      if (muted || !ensure()) return;
      tone(urgent ? 1400 : 1000, ctx.currentTime, 0.05, "square", 0.05);
    },
    click() {
      if (muted || !ensure()) return;
      tone(700, ctx.currentTime, 0.06, "triangle", 0.1);
    },
  };
  window.Sfx = Sfx;
})();
