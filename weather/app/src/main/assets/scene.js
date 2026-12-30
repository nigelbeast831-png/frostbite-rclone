'use strict';
/* Animated weather behind the forecast. Scene.set({...}) picks what is in the sky;
   everything is drawn on one canvas and moves by elapsed time, not by frame. */
const Scene = (() => {
  const canvas = document.querySelector('#fx'), g = canvas.getContext('2d');
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  const rnd = (a, b) => a + Math.random() * (b - a);
  let W = 0, H = 0, raf = 0, last = 0, key = '', cfg = {};
  let clouds = [], fog = [], drops = [], flakes = [], stars = [], splashes = [], meteor = null, bolt = null, nextBolt = 0, nextMeteor = 0;

  // A soft cloud painted once, then moved around as an image.
  function puff(tint, flat) {
    const c = document.createElement('canvas'); c.width = 360; c.height = 180;
    const x = c.getContext('2d');
    for (let i = 0; i < (flat ? 16 : 24); i++) {
      const k = rnd(-1, 1), r = flat ? rnd(34, 60) : (1 - Math.abs(k) * .6) * rnd(38, 66);
      const cx = 180 + k * 112, cy = flat ? rnd(66, 114) : 116 - r * rnd(.1, .7);
      const f = x.createRadialGradient(cx, cy, 0, cx, cy, r);
      f.addColorStop(0, `rgba(${tint},.42)`); f.addColorStop(.55, `rgba(${tint},.2)`); f.addColorStop(1, `rgba(${tint},0)`);
      x.fillStyle = f; x.fillRect(cx - r, cy - r, r * 2, r * 2);
    }
    return c;
  }

  function set(next) {
    const k = JSON.stringify(next);
    if (k === key) return;
    key = k; cfg = next;
    const art = [0, 1, 2].map(() => puff(cfg.tint || '255,255,255')), area = Math.max(1, innerWidth / 420);
    const many = n => Math.round(n * Math.min(area, 2.5));
    clouds = Array.from({ length: many(cfg.clouds || 0) }, (_, i) => ({ img: art[i % 3], x: Math.random(), y: rnd(-.08, .3), s: rnd(.8, 1.7), v: rnd(.6, 1.3), a: rnd(.55, 1) * (cfg.soft || 1) }));
    const mist = cfg.fog ? [0, 1].map(() => puff('222,230,238', true)) : [];
    fog = Array.from({ length: many(cfg.fog || 0) }, (_, i) => ({ img: mist[i % 2], x: Math.random(), y: rnd(.1, 1), s: rnd(2, 3.4), v: rnd(.5, 1.2) * (i % 2 ? 1 : -1), a: rnd(.2, .38) }));
    drops = Array.from({ length: many(cfg.rain || 0) }, () => ({ x: Math.random(), y: Math.random(), z: rnd(.35, 1) }));
    flakes = Array.from({ length: many(cfg.snow || 0) }, () => ({ x: Math.random(), y: Math.random(), z: rnd(.3, 1), p: rnd(0, 6.3) }));
    stars = Array.from({ length: many(cfg.stars || 0) }, () => ({ x: Math.random(), y: Math.random() ** 1.4 * .75, r: rnd(.5, 1.5), p: rnd(0, 6.3), v: rnd(.6, 2) }));
    splashes = []; bolt = meteor = null;
    nextBolt = performance.now() + 1800; nextMeteor = performance.now() + rnd(5000, 12000);
    start();
  }

  function size() {
    const r = Math.min(devicePixelRatio || 1, 2);
    W = innerWidth; H = innerHeight;
    canvas.width = Math.round(W * r); canvas.height = Math.round(H * r);
    g.setTransform(r, 0, 0, r, 0, 0);
  }

  function strike(t) {
    let x = rnd(.15, .85) * W, y = H * .06; const pts = [[x, y]], arms = [];
    while (y < H * .62) {
      x += rnd(-24, 24); y += rnd(14, 34); pts.push([x, y]);
      if (Math.random() < .2) { let a = x, b = y; const arm = [[a, b]], way = Math.random() < .5 ? -1 : 1; for (let i = 0; i < 4; i++) arm.push([a += way * rnd(6, 20), b += rnd(8, 20)]); arms.push(arm); }
    }
    bolt = { t, lines: [pts, ...arms] };
    nextBolt = t + rnd(6000, 13000); // well apart, one soft flash each
  }

  function sprite(o, dt, unit, moving) {
    const w = 360 * o.s * unit, h = 180 * o.s * unit;
    if (moving) o.x += o.v * dt * (6 + Math.abs(cfg.wind || 0) * .5) * ((cfg.wind || 0) < 0 ? -1 : 1) / W;
    const m = w / W;
    if (o.x > 1 + m / 2) o.x = -m / 2; else if (o.x < -m / 2) o.x = 1 + m / 2;
    g.globalAlpha = o.a * (o.k || 1);
    g.drawImage(o.img, o.x * W - w / 2, o.y * H, w, h);
  }

  function draw(t, dt, moving) {
    g.clearRect(0, 0, W, H);
    g.globalAlpha = 1;
    const top = Math.max(0, 1 - scrollY / 260), slant = Math.max(-.45, Math.min(.45, (cfg.wind || 0) / 70)), unit = Math.min(1.25, Math.max(.8, W / 480));

    for (const s of stars) {
      g.globalAlpha = .35 + .6 * (.5 + .5 * Math.sin(t / 1000 * s.v + s.p));
      g.fillStyle = '#fff'; g.beginPath(); g.arc(s.x * W, s.y * H, s.r, 0, 7); g.fill();
    }
    if (stars.length && moving) {
      if (t > nextMeteor) { meteor = { t, x: rnd(.3, .95) * W, y: rnd(.04, .25) * H }; nextMeteor = t + rnd(9000, 22000); }
      if (meteor) {
        const k = (t - meteor.t) / 800;
        if (k > 1) meteor = null;
        else {
          const x = meteor.x - k * 190, y = meteor.y + k * 85, l = g.createLinearGradient(x, y, x + 80, y - 36);
          l.addColorStop(0, '#fff'); l.addColorStop(1, 'rgba(255,255,255,0)');
          g.globalAlpha = Math.sin(k * Math.PI); g.strokeStyle = l; g.lineWidth = 2; g.beginPath(); g.moveTo(x, y); g.lineTo(x + 80, y - 36); g.stroke();
        }
      }
    }

    if (cfg.rays && top > 0) {
      const o = document.querySelector('#orb').getBoundingClientRect(), x = o.x + o.width / 2, y = o.y + o.height / 2, R = Math.max(W, 520) * .85;
      const f = g.createRadialGradient(x, y, 30, x, y, R);
      f.addColorStop(0, 'rgba(255,232,165,.2)'); f.addColorStop(.5, 'rgba(255,232,165,.07)'); f.addColorStop(1, 'rgba(255,232,165,0)');
      g.fillStyle = f;
      for (let i = 0; i < 11; i++) {
        const a = i / 11 * 6.283 + t / 26000, w = .1 + .05 * Math.sin(t / 2600 + i * 2.1);
        g.globalAlpha = top * (.65 + .35 * Math.sin(t / 1900 + i * 1.7));
        g.beginPath(); g.moveTo(x, y); g.arc(x, y, R, a - w, a + w); g.fill();
      }
    }

    if (bolt && moving) {
      const age = t - bolt.t, k = 1 - age / 650;
      if (k <= 0) bolt = null;
      else {
        g.globalAlpha = k * .2; g.fillStyle = '#dbe6ff'; g.fillRect(0, 0, W, H);
        g.lineJoin = 'round';
        for (const [wide, col, a] of [[9, '#a9c0ff', .25], [2.4, '#fff', 1]]) {
          g.globalAlpha = k * a; g.strokeStyle = col;
          bolt.lines.forEach((p, n) => { g.lineWidth = n ? wide * .55 : wide; g.beginPath(); p.forEach(([x, y], i) => i ? g.lineTo(x, y) : g.moveTo(x, y)); g.stroke(); });
        }
      }
    }
    if (cfg.storm && moving && t > nextBolt) strike(t);

    for (const c of clouds) sprite(c, dt, unit, moving);
    for (const f of fog) sprite(f, dt, unit, moving);

    if (drops.length || flakes.length) {
      // Rain and snow land on the top edge of the first card while it is on screen.
      const card = document.querySelector('.card')?.getBoundingClientRect();
      const land = card && card.top > 90 && card.top < H ? card : null;
      g.lineCap = 'round'; g.strokeStyle = '#d6e9fb';
      for (const d of drops) {
        const v = (620 + 620 * d.z) * dt, len = 12 + 20 * d.z, before = d.y * H;
        if (moving) { d.y += v / H; d.x += v * slant / W; }
        const x = d.x * W, y = d.y * H;
        const hit = land && d.z > .6 && before <= land.top && y > land.top && x > land.left + 14 && x < land.right - 14;
        if (hit && splashes.length < 70) splashes.push({ x, y: land.top, t });
        if (hit || y - len > H) { d.y = rnd(-.15, -.02); d.x = rnd(-.25, 1.25); continue; }
        g.globalAlpha = .12 + d.z * .42; g.lineWidth = .6 + d.z * 1.1;
        g.beginPath(); g.moveTo(x, y); g.lineTo(x - len * slant, y - len); g.stroke();
      }
      splashes = splashes.filter(s => t - s.t < 260);
      g.lineWidth = 1.2;
      for (const s of splashes) {
        const k = (t - s.t) / 260, r = 2 + 7 * k, y = s.y - 9 * Math.sin(k * Math.PI);
        g.globalAlpha = (1 - k) * .8; g.fillStyle = '#e4f1fd';
        g.beginPath(); g.arc(s.x - r, y, 1.2, 0, 7); g.arc(s.x + r, y + 1.5, 1.2, 0, 7); g.fill();
      }
      g.fillStyle = '#fff';
      for (const f of flakes) {
        if (moving) { f.y += (26 + 62 * f.z) * dt / H; f.x += (Math.sin(t / 1300 + f.p) * 14 + slant * 90) * f.z * dt / W; }
        if (f.y > 1.02) { f.y = -.03; f.x = rnd(-.1, 1.1); }
        if (f.x > 1.12) f.x = -.1; else if (f.x < -.12) f.x = 1.1;
        g.globalAlpha = .3 + f.z * .6; g.beginPath(); g.arc(f.x * W, f.y * H, .8 + f.z * 2.8, 0, 7); g.fill();
      }
    }
    g.globalAlpha = 1;
  }

  function frame(t) {
    raf = requestAnimationFrame(frame);
    if (!drops.length && !flakes.length && !bolt && !meteor && t - last < 30) return; // slow scenes need half the frames
    const dt = Math.min(.05, (t - last) / 1000); last = t;
    draw(t, dt, true);
  }
  function start() {
    cancelAnimationFrame(raf);
    if (!W) size();
    if (still.matches) { draw(0, 0, false); return; }
    if (!document.hidden) { last = performance.now(); raf = requestAnimationFrame(frame); }
  }
  document.addEventListener('visibilitychange', () => document.hidden ? cancelAnimationFrame(raf) : start());
  still.addEventListener('change', start);
  addEventListener('resize', () => { size(); start(); });
  return { set };
})();
