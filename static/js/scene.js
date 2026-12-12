/* Full-screen scene: a snowball rolling across a flat, moonlit snowfield.
 *
 *   Scene.init(canvas)
 *   Scene.setFloor(px)                 screen y where the snow surface sits
 *   Scene.roll(points, color, tier, legendary, totalScore) -> Promise (resolves when it stops)
 *     tier 0 = Common ... 6 = Snowflake; effects get bigger the rarer the answer
 *   Scene.restore(results)             jump to a saved size, no animation
 *   Scene.reset()
 */
(function () {
  const TAU = Math.PI * 2;
  const rand = (a, b) => a + Math.random() * (b - a);
  const lerp = (a, b, t) => a + (b - a) * t;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const ease = t => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
  const hash = n => { const s = Math.sin(n * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); };

  const BASE_R = 12;
  const radiusFor = score => BASE_R + 5.4 * Math.sqrt(Math.max(0, score));

  const S = {
    cvs: null, ctx: null, W: 0, H: 0, dpr: 1,
    floor: 0, floorTarget: 0,
    ball: { x: 0, r: BASE_R, angle: 0, squash: 0 },
    cam: { x: 0, s: 1 },
    track: [], specks: [], puffs: [], sparkles: [], confetti: [], rings: [], flakes: [], stars: [],
    flash: 0, flashColor: "255,236,170", grey: 0, shake: 0, glow: [], rolling: null, last: 0, t: 0,
    reduced: matchMedia("(prefers-reduced-motion: reduce)").matches,
  };

  // ------------------------------------------------------------------ setup
  function resize() {
    S.dpr = Math.min(window.devicePixelRatio || 1, 2);
    S.W = window.innerWidth; S.H = window.innerHeight;
    S.cvs.width = Math.round(S.W * S.dpr); S.cvs.height = Math.round(S.H * S.dpr);
    S.cvs.style.width = S.W + "px"; S.cvs.style.height = S.H + "px";
    S.stars = Array.from({ length: Math.round(S.W * S.H / 9000) }, (_, i) => ({
      x: hash(i) * S.W, y: hash(i + 99) * S.H * 0.6, r: 0.4 + hash(i + 7) * 1.2, p: hash(i + 3) * TAU,
    }));
    const want = Math.round(S.W * S.H / 9000);
    while (S.flakes.length < want) S.flakes.push(newFlake(true));
    S.flakes.length = want;
    if (!S.floorTarget) S.floorTarget = S.H * 0.6;
    if (!S.floor) S.floor = S.floorTarget;
  }
  function newFlake(anywhere) {
    const z = Math.random();
    return { x: rand(-20, S.W + 20), y: anywhere ? rand(-20, S.H) : -10, z, r: 0.6 + z * 2.2, vy: 12 + z * 38, sway: rand(0, TAU), sw: rand(0.4, 1.4) };
  }

  // keep the ball comfortably sized: ~13% of height, and never taller than the space above the floor
  const targetScale = r => Math.min(1.0, (S.H * 0.14) / r, Math.max(60, S.floor - 130) / (2.1 * r));

  function addSpeck(color, legendary) {
    S.specks.push({ a: rand(0, TAU), d: Math.sqrt(rand(0.05, 0.7)), color, legendary, size: legendary ? 0.17 : rand(0.06, 0.1) });
  }
  function rollDistance(points, r) {
    const viewW = S.W / targetScale(r);
    return viewW * (0.2 + Math.min(points, 120) / 300);
  }

  // ------------------------------------------------------------------ API
  const Scene = {
    radiusFor,
    init(canvas) {
      S.cvs = canvas; S.ctx = canvas.getContext("2d");
      resize(); window.addEventListener("resize", resize);
      Scene.reset();
      requestAnimationFrame(frame);
    },
    setFloor(px) { S.floorTarget = clamp(px, S.H * 0.3, S.H * 0.85); },
    reset() {
      S.ball = { x: 0, r: BASE_R, angle: 0, squash: 0 };
      S.track = [{ x: 0, r: BASE_R }];
      S.specks = []; S.puffs = []; S.sparkles = []; S.confetti = []; S.rings = [];
      S.rolling = null; S.cam.s = targetScale(BASE_R); S.cam.x = 0;
    },
    restore(results) {
      Scene.reset();
      let score = 0;
      for (const r of results) {
        score += r.points;
        const nr = radiusFor(score);
        S.ball.x += rollDistance(r.points, nr); S.ball.r = nr;
        S.track.push({ x: S.ball.x, r: nr });
        if (r.points > 0) addSpeck(r.color, r.legendary);
      }
      S.ball.angle = S.ball.x / S.ball.r;
      S.cam.s = targetScale(S.ball.r); S.cam.x = S.ball.x;
    },
    roll(points, color, tier, legendary, totalScore) {
      if (S.rolling) { S.rolling.resolve(); }
      return new Promise(resolve => {
        const r0 = S.ball.r, r1 = radiusFor(totalScore);
        const x0 = S.ball.x, x1 = x0 + rollDistance(points, r1) * (points === 0 ? 0.15 : 1);
        const dur = S.reduced ? 300 : (tier <= 0 ? 900 : 1400 + Math.min(1200, points * 10));
        S.rolling = { t0: performance.now(), dur, x0, x1, r0, r1, resolve, legendary, color, points, tier, stuck: false, fx: false };
      });
    },
    shake() { S.ball.squash = 1; },
    /** a sad, grey fizzle: for melted answers and wrong guesses */
    fizzle() { S.ball.squash = 1; S.grey = 0.6; slush(10); },
  };

  // ------------------------------------------------------------------ update
  function update(now, dt) {
    S.t += dt;
    S.floor = lerp(S.floor, S.floorTarget, 1 - Math.pow(0.002, dt));
    const b = S.ball, prevX = b.x, R = S.rolling;
    if (R) {
      const t = Math.min(1, (now - R.t0) / R.dur), e = ease(t);
      b.x = lerp(R.x0, R.x1, e);
      b.r = lerp(R.r0, R.r1, Math.min(1, e * 1.15));
      if (!R.fx && t > 0.08) { R.fx = true; impact(R); }
      if (!R.stuck && t > 0.3 && R.points > 0) { addSpeck(R.color, R.legendary); R.stuck = true; }
      if (R.legendary && Math.random() < 0.7) for (let i = 0; i < 2; i++) S.sparkles.push(sparkle(b));
      if (R.tier >= 3) S.glow.push({ x: b.x, r: b.r, color: R.color, life: 1 });
      if (t >= 1) { S.rolling = null; R.resolve(); }
    } else {
      b.x += dt * b.r * 0.3;   // idle creep keeps it alive
    }
    b.squash = Math.max(0, b.squash - dt * 3);
    const dx = b.x - prevX;
    b.angle += dx / b.r;
    const last = S.track[S.track.length - 1];
    if (b.x - last.x > b.r * 0.3) S.track.push({ x: b.x, r: b.r });
    if (S.track.length > 800) S.track.splice(0, 300);

    // snow kicked up behind the ball
    const speed = dx / Math.max(dt, 1e-3) / b.r;
    const n = S.reduced ? 0 : Math.min(7, speed * 0.7);
    for (let i = 0; i < n; i++) {
      if (Math.random() > n - i) break;
      S.puffs.push({ x: b.x - b.r * rand(0.2, 0.7), y: -rand(0, b.r * 0.15), vx: -rand(0.3, 1.4) * b.r, vy: -rand(0.6, 2.4) * b.r, r: rand(0.05, 0.16) * b.r, life: 1 });
    }
    for (const p of S.puffs) { p.x += p.vx * dt; p.y += p.vy * dt; p.vy += b.r * 5.5 * dt; if (p.y > 0) { p.y = 0; p.vy *= -0.2; p.vx *= 0.6; } p.life -= dt * 1.5; }
    S.puffs = S.puffs.filter(p => p.life > 0);
    for (const s of S.sparkles) { s.x += s.vx * dt; s.y += s.vy * dt; s.vy += s.g * dt; s.life -= dt * 0.9; }
    S.sparkles = S.sparkles.filter(s => s.life > 0);
    for (const c of S.confetti) { c.x += c.vx * dt; c.y += c.vy * dt; c.vy += 260 * dt; c.vx *= 0.99; c.rot += c.vr * dt; c.life -= dt * 0.45; }
    S.confetti = S.confetti.filter(c => c.life > 0 && c.y < S.H + 20);
    for (const r of S.rings) r.life -= dt * 1.2;
    S.rings = S.rings.filter(r => r.life > 0);
    S.flash = Math.max(0, S.flash - dt * 2.2);
    S.grey = Math.max(0, S.grey - dt * 0.8);
    S.shake = Math.max(0, S.shake - dt * 1.6);
    for (const g of S.glow) g.life -= dt * 0.5;
    S.glow = S.glow.filter(g => g.life > 0);

    const k = 1 - Math.pow(0.0015, dt);
    S.cam.s = lerp(S.cam.s, targetScale(b.r), k);
    S.cam.x = lerp(S.cam.x, b.x, k * 1.6);

    for (const f of S.flakes) {
      f.y += f.vy * dt; f.sway += dt * f.sw;
      f.x += Math.sin(f.sway) * 10 * dt - dx * S.cam.s * (0.1 + f.z * 0.4);
      if (f.y > S.H + 10 || f.x < -40 || f.x > S.W + 40) Object.assign(f, newFlake(false));
    }
  }
  function sparkle(b) {
    const a = rand(0, TAU);
    return { x: b.x + Math.cos(a) * b.r, y: -b.r + Math.sin(a) * b.r, vx: Math.cos(a) * rand(0.4, 1.6) * b.r, vy: Math.sin(a) * rand(0.4, 1.6) * b.r - b.r, g: b.r * 2.2, life: 1, size: rand(0.06, 0.14) * b.r };
  }
  // how loud each tier feels: Common fizzles, rare answers explode
  function impact(R) {
    if (S.reduced) return;
    const t = R.tier;
    if (t <= 0) { S.grey = 0.55; slush(14); S.ball.squash = 1; return; }
    if (t >= 3) { S.rings.push({ life: 1, color: hexRgb(R.color) }); }
    if (t >= 4) { S.shake = t === 4 ? 0.35 : t === 5 ? 0.7 : 1; burstConfetti(R.color, t === 4 ? 24 : t === 5 ? 46 : 70, R.legendary); }
    if (t >= 5) { S.flash = 0.8; S.flashColor = hexRgb(R.color); S.rings.push({ life: 1.2, color: hexRgb(R.color) }); }
    if (R.legendary) { S.flash = 1; S.flashColor = "255,236,170"; }
  }
  function slush(n) {
    const b = S.ball;
    for (let i = 0; i < n; i++) {
      S.puffs.push({ x: b.x + rand(-b.r, b.r), y: -rand(0, b.r * 0.3), vx: rand(-1, 1) * b.r, vy: -rand(0.3, 1.2) * b.r, r: rand(0.08, 0.2) * b.r, life: 1, grey: true });
    }
  }
  const hexRgb = h => { const n = parseInt(h.slice(1), 16); return `${n >> 16},${(n >> 8) & 255},${n & 255}`; };
  function burstConfetti(color, count, legendary) {
    const [cx, cy] = toScreen(S.ball.x, -S.ball.r);
    for (let i = 0; i < count; i++) {
      const a = rand(-Math.PI, 0), v = rand(220, 620);
      S.confetti.push({ x: cx, y: cy, vx: Math.cos(a) * v, vy: Math.sin(a) * v, r: rand(5, 11), rot: rand(0, TAU), vr: rand(-4, 4), life: 1, color: legendary ? (Math.random() < 0.6 ? "#ffd76a" : "#ffffff") : (Math.random() < 0.7 ? color : "#ffffff") });
    }
  }

  // ------------------------------------------------------------------ draw
  const X0 = () => S.W * (S.W < 700 ? 0.42 : 0.38);          // ball's screen x
  const toScreen = (x, y) => [(x - S.cam.x) * S.cam.s + X0(), S.floor + y * S.cam.s];

  function draw(now) {
    const c = S.ctx, W = S.W, H = S.H, F = S.floor;
    const sh = S.shake * S.shake * 14;
    c.setTransform(S.dpr, 0, 0, S.dpr, rand(-sh, sh) * S.dpr, rand(-sh, sh) * S.dpr);

    // sky
    const sky = c.createLinearGradient(0, 0, 0, F);
    sky.addColorStop(0, "#050c22"); sky.addColorStop(0.6, "#11265a"); sky.addColorStop(1, "#2d5394");
    c.fillStyle = sky; c.fillRect(0, 0, W, F + 2);
    for (const s of S.stars) {
      if (s.y > F - 40) continue;
      c.globalAlpha = 0.3 + 0.7 * (0.5 + 0.5 * Math.sin(now / 900 + s.p));
      c.fillStyle = "#fff"; c.fillRect(s.x, s.y, s.r, s.r);
    }
    c.globalAlpha = 1;
    aurora(now, F);

    // moon
    const mx = W * 0.8, my = Math.min(F * 0.28, 160), mr = clamp(Math.min(W, H) * 0.055, 22, 48);
    const glow = c.createRadialGradient(mx, my, mr * 0.6, mx, my, mr * 5);
    glow.addColorStop(0, "rgba(215,232,255,.32)"); glow.addColorStop(1, "rgba(215,232,255,0)");
    c.fillStyle = glow; c.fillRect(0, 0, W, F);
    c.fillStyle = "#f2f6ff"; c.beginPath(); c.arc(mx, my, mr, 0, TAU); c.fill();
    c.fillStyle = "rgba(160,182,222,.3)";
    for (const [dx, dy, rr] of [[-0.3, -0.15, 0.22], [0.32, 0.28, 0.13], [0.1, -0.45, 0.09], [-0.15, 0.4, 0.1]]) {
      c.beginPath(); c.arc(mx + dx * mr, my + dy * mr, rr * mr, 0, TAU); c.fill();
    }

    // distant mountains and forest (parallax)
    const horizon = F - Math.max(28, H * 0.06);
    ridge(0.03, horizon, H * 0.26, "#1b3768", 1.7, 0.9);
    ridge(0.07, horizon, H * 0.17, "#244a83", 3.3, 1);
    forest(0.18, horizon, "#173a5a");

    // the snowfield between horizon and floor
    const field = c.createLinearGradient(0, horizon, 0, F);
    field.addColorStop(0, "#8fb5e2"); field.addColorStop(1, "#cfe3f8");
    c.fillStyle = field; c.fillRect(0, horizon, W, F - horizon + 1);

    // world trees standing on the far edge of the near snow
    const s = S.cam.s, left = S.cam.x - X0() / s - 200, right = S.cam.x + (W - X0()) / s + 200;
    const spacing = 230;
    for (let i = Math.floor(left / spacing); i <= Math.ceil(right / spacing); i++) {
      const h = hash(i);
      if (h < 0.4) continue;
      tree(i * spacing + hash(i + 5) * spacing * 0.7, 45 + hash(i + 9) * 85, h);
    }

    // near snow (the plane the ball rolls on)
    const near = c.createLinearGradient(0, F, 0, H);
    near.addColorStop(0, "#f4f9ff"); near.addColorStop(0.35, "#dcecfb"); near.addColorStop(1, "#a9c8ea");
    c.fillStyle = near; c.fillRect(0, F, W, H - F);
    // glitter in the snow, moves with the world
    for (let i = 0; i < 60; i++) {
      const wx = hash(i + 300) * 1600, depth = hash(i + 500);
      const sx = ((wx - S.cam.x * s * (0.6 + depth)) % 1600 + 1600) % 1600 * (W / 1600);
      const sy = F + 6 + depth * (H - F - 10);
      c.globalAlpha = 0.5 + 0.5 * Math.sin(now / 300 + i * 1.7);
      c.fillStyle = "#ffffff"; c.fillRect(sx, sy, 1.6, 1.6);
    }
    c.globalAlpha = 1;
    // soft rim where far field meets near snow
    c.fillStyle = "rgba(120,160,210,.18)"; c.fillRect(0, F - 1, W, 3);

    // track groove (tapers because the ball grew)
    if (S.track.length) {
      c.fillStyle = "rgba(115,155,205,.28)";
      c.beginPath();
      const pts = [...S.track.filter(p => p.x > left && p.x < S.ball.x), { x: S.ball.x, r: S.ball.r }];
      const first = S.track.find(p => p.x > left) ? Math.max(left, S.track[0].x) : S.ball.x;
      c.moveTo(...toScreen(first, 0));
      for (const p of pts) c.lineTo(...toScreen(p.x, 0));
      for (let i = pts.length - 1; i >= 0; i--) c.lineTo(...toScreen(pts[i].x, pts[i].r * 0.32));
      c.lineTo(...toScreen(first, (pts[0] ? pts[0].r : 0) * 0.32));
      c.closePath(); c.fill();
    }

    if (S.glow.length) {
      c.save(); c.globalCompositeOperation = "lighter";
      for (const g of S.glow) {
        const [gx, gy] = toScreen(g.x, -g.r * 0.15);
        const rr = g.r * s * 0.6;
        const grd = c.createRadialGradient(gx, gy, 0, gx, gy, rr);
        grd.addColorStop(0, g.color + "aa"); grd.addColorStop(1, g.color + "00");
        c.globalAlpha = g.life * 0.6; c.fillStyle = grd;
        c.beginPath(); c.arc(gx, gy, rr, 0, TAU); c.fill();
      }
      c.restore(); c.globalAlpha = 1;
    }

    drawBall(now);

    for (const p of S.puffs) {
      const [sx, sy] = toScreen(p.x, p.y);
      c.globalAlpha = Math.max(0, p.life) * 0.9; c.fillStyle = p.grey ? "#8e9aab" : "#fff";
      c.beginPath(); c.arc(sx, sy, p.r * s, 0, TAU); c.fill();
    }
    for (const sp of S.sparkles) {
      const [sx, sy] = toScreen(sp.x, sp.y);
      c.globalAlpha = Math.max(0, sp.life);
      star4(sx, sy, sp.size * s * (0.6 + 0.4 * Math.sin(now / 60 + sp.x)), "#ffe9a3");
    }
    c.globalAlpha = 1;
    for (const r of S.rings) {
      const [sx, sy] = toScreen(S.ball.x, -S.ball.r);
      c.strokeStyle = `rgba(${r.color || "255,220,120"},${Math.min(1, r.life) * 0.8})`; c.lineWidth = 5 * Math.min(1, r.life) + 1;
      c.beginPath(); c.arc(sx, sy, S.ball.r * s * (1 + (1 - r.life) * 3), 0, TAU); c.stroke();
    }

    // falling snow
    for (const f of S.flakes) {
      c.globalAlpha = 0.45 + f.z * 0.5; c.fillStyle = "#fff";
      c.beginPath(); c.arc(f.x, f.y, f.r, 0, TAU); c.fill();
    }
    c.globalAlpha = 1;
    for (const cf of S.confetti) {
      c.globalAlpha = Math.min(1, cf.life * 1.5);
      snowflake(cf.x, cf.y, cf.r, cf.rot, cf.color);
    }
    c.globalAlpha = 1;

    if (S.flash > 0) { c.fillStyle = `rgba(${S.flashColor},${S.flash * 0.3})`; c.fillRect(-20, -20, W + 40, H + 40); }
    if (S.grey > 0) { c.fillStyle = `rgba(70,78,92,${S.grey * 0.45})`; c.fillRect(-20, -20, W + 40, H + 40); }
    const v = c.createRadialGradient(W / 2, H * 0.45, Math.min(W, H) * 0.4, W / 2, H / 2, Math.max(W, H) * 0.85);
    v.addColorStop(0, "rgba(0,0,0,0)"); v.addColorStop(1, "rgba(2,6,22,.45)");
    c.fillStyle = v; c.fillRect(0, 0, W, H);
  }

  function aurora(now, F) {
    if (S.reduced) return;
    const c = S.ctx, W = S.W, t = now / 1000;
    c.save(); c.globalCompositeOperation = "lighter";
    const bands = [["rgba(80,255,190,", 0.22, 0], ["rgba(120,160,255,", 0.16, 2.1], ["rgba(200,120,255,", 0.1, 4.2]];
    for (const [col, a, ph] of bands) {
      const baseY = F * (0.18 + ph * 0.03);
      for (let x = 0; x < W; x += 6) {
        const y = baseY + Math.sin(x / 210 + t * 0.35 + ph) * 26 + Math.sin(x / 90 - t * 0.6 + ph) * 10;
        const h = 60 + 40 * Math.sin(x / 160 + t * 0.5 + ph);
        const g = c.createLinearGradient(0, y - h, 0, y + 10);
        g.addColorStop(0, col + "0)"); g.addColorStop(0.7, col + (a * (0.6 + 0.4 * Math.sin(x / 70 + t + ph))) + ")"); g.addColorStop(1, col + "0)");
        c.fillStyle = g; c.fillRect(x, y - h, 6, h + 10);
      }
    }
    c.restore();
  }

  function ridge(par, baseY, amp, color, seed, sharp) {
    const c = S.ctx, W = S.W;
    const off = S.cam.x * S.cam.s * par;
    c.fillStyle = color; c.beginPath(); c.moveTo(-10, baseY + 2);
    for (let sx = -10; sx <= W + 10; sx += 6) {
      const x = sx + off;
      const y = baseY - amp * sharp * (0.5 * Math.abs(Math.sin(x / 300 + seed)) + 0.32 * Math.abs(Math.sin(x / 131 + seed * 2)) + 0.12 * Math.sin(x / 47));
      c.lineTo(sx, y);
    }
    c.lineTo(W + 10, baseY + 2); c.closePath(); c.fill();
  }

  function forest(par, baseY, color) {
    const c = S.ctx, W = S.W, off = S.cam.x * S.cam.s * par;
    c.fillStyle = color;
    const sp = 14;
    const start = Math.floor(off / sp) - 1;
    for (let i = start; i < start + W / sp + 3; i++) {
      const h = hash(i * 3.1);
      if (h < 0.25) continue;
      const x = i * sp - off, th = 10 + h * 22;
      c.beginPath(); c.moveTo(x - th * 0.32, baseY + 1); c.lineTo(x, baseY - th); c.lineTo(x + th * 0.32, baseY + 1); c.fill();
    }
  }

  function tree(x, h, seed) {
    const c = S.ctx, [bx, by] = toScreen(x, 0), s = S.cam.s;
    const th = h * s, tw = h * 0.42 * s;
    if (th < 2 || bx < -tw * 2 || bx > S.W + tw * 2) return;
    c.fillStyle = "rgba(60,100,150,.18)"; c.beginPath(); c.ellipse(bx + tw * 0.3, by, tw * 1.2, th * 0.06, 0, 0, TAU); c.fill();
    c.fillStyle = "#4a3a32"; c.fillRect(bx - tw * 0.08, by - th * 0.2, tw * 0.16, th * 0.2);
    for (let t = 0; t < 3; t++) {
      const y0 = by - th * 0.16 - t * th * 0.26, w = tw * (1 - t * 0.22);
      c.fillStyle = t % 2 ? "#1f5b58" : "#194a4a";
      c.beginPath(); c.moveTo(bx - w, y0); c.lineTo(bx, y0 - th * 0.42); c.lineTo(bx + w, y0); c.closePath(); c.fill();
      c.fillStyle = "rgba(245,250,255,.94)";
      c.beginPath(); c.moveTo(bx - w * 0.5, y0 - th * 0.2); c.lineTo(bx, y0 - th * 0.42); c.lineTo(bx + w * 0.5, y0 - th * 0.2);
      c.quadraticCurveTo(bx, y0 - th * (0.16 + seed * 0.06), bx - w * 0.5, y0 - th * 0.2); c.fill();
    }
  }

  function star4(x, y, r, color) {
    const c = S.ctx;
    c.fillStyle = color; c.beginPath();
    c.moveTo(x, y - r); c.quadraticCurveTo(x, y, x + r, y); c.quadraticCurveTo(x, y, x, y + r);
    c.quadraticCurveTo(x, y, x - r, y); c.quadraticCurveTo(x, y, x, y - r); c.fill();
  }

  function snowflake(x, y, r, rot, color) {
    const c = S.ctx;
    c.save(); c.translate(x, y); c.rotate(rot);
    c.strokeStyle = color; c.lineWidth = Math.max(1.2, r * 0.18); c.lineCap = "round";
    for (let i = 0; i < 6; i++) {
      c.rotate(TAU / 6);
      c.beginPath(); c.moveTo(0, 0); c.lineTo(0, -r);
      c.moveTo(0, -r * 0.55); c.lineTo(-r * 0.25, -r * 0.78); c.moveTo(0, -r * 0.55); c.lineTo(r * 0.25, -r * 0.78);
      c.stroke();
    }
    c.restore();
  }

  function drawBall(now) {
    const c = S.ctx, b = S.ball, s = S.cam.s;
    const [cx, cyRaw] = toScreen(b.x, -b.r);
    const R = b.r * s;
    const sq = Math.sin(b.squash * Math.PI) * 0.08;
    const cy = cyRaw + R * sq;

    c.fillStyle = "rgba(50,90,150,.28)";
    c.beginPath(); c.ellipse(cx - R * 0.1, S.floor + 1, R * 1.1, R * 0.16, 0, 0, TAU); c.fill();

    c.save(); c.translate(cx, cy); c.scale(1 + sq, 1 - sq);
    const pts = 60;
    c.beginPath();
    for (let i = 0; i <= pts; i++) {
      const a = (i / pts) * TAU;
      const lump = 1 + 0.032 * Math.sin(a * 5 - b.angle * 5) + 0.022 * Math.sin(a * 9 - b.angle * 9 + 1.7) + 0.013 * Math.sin(a * 17 - b.angle * 17);
      const x = Math.cos(a) * R * lump, y = Math.sin(a) * R * lump;
      i ? c.lineTo(x, y) : c.moveTo(x, y);
    }
    c.closePath();
    const g = c.createRadialGradient(-R * 0.35, -R * 0.42, R * 0.08, 0, 0, R * 1.05);
    g.addColorStop(0, "#ffffff"); g.addColorStop(0.55, "#eaf4ff"); g.addColorStop(1, "#9cc2ea");
    c.fillStyle = g; c.fill();
    c.save(); c.clip();
    for (let i = 0; i < 16; i++) {
      const a = hash(i) * TAU + b.angle, d = Math.sqrt(hash(i + 20)) * 0.88;
      c.fillStyle = `rgba(150,185,225,${0.1 + hash(i + 40) * 0.12})`;
      c.beginPath(); c.arc(Math.cos(a) * d * R, Math.sin(a) * d * R, R * (0.07 + hash(i + 60) * 0.1), 0, TAU); c.fill();
    }
    for (const sp of S.specks) {
      const a = sp.a + b.angle, x = Math.cos(a) * sp.d * R, y = Math.sin(a) * sp.d * R;
      const rr = Math.max(1.5, sp.size * R);
      if (sp.legendary) {
        c.shadowColor = "#ffd76a"; c.shadowBlur = 14;
        snowflake(x, y, rr * 1.4, a, "#ffe28a");
        c.shadowBlur = 0;
      } else {
        c.fillStyle = sp.color; c.globalAlpha = 0.95;
        c.beginPath(); c.arc(x, y, rr, 0, TAU); c.fill(); c.globalAlpha = 1;
      }
    }
    c.strokeStyle = "rgba(140,180,225,.32)"; c.lineWidth = Math.max(1, R * 0.03);
    for (let i = 0; i < 4; i++) { const a = b.angle + i * (TAU / 4); c.beginPath(); c.arc(0, 0, R * (0.35 + i * 0.12), a, a + 0.9); c.stroke(); }
    const shade = c.createRadialGradient(-R * 0.3, -R * 0.35, R * 0.2, 0, 0, R * 1.1);
    shade.addColorStop(0, "rgba(255,255,255,0)"); shade.addColorStop(1, "rgba(60,100,165,.38)");
    c.fillStyle = shade; c.fillRect(-R * 1.2, -R * 1.2, R * 2.4, R * 2.4);
    c.restore();
    c.strokeStyle = "rgba(255,255,255,.65)"; c.lineWidth = Math.max(1, R * 0.03); c.stroke();
    c.restore();
  }

  function frame(now) {
    const dt = Math.min(0.05, (now - (S.last || now)) / 1000);
    S.last = now;
    if (S.W > 0) { update(now, dt); draw(now); }
    requestAnimationFrame(frame);
  }

  window.Scene = Scene;
})();
