/* Machar Laser – a mosquito laser-shooting game. Plain JS + Canvas 2D. */
(() => {
  'use strict';

  // ------------------------------------------------------------------ utils
  const TAU = Math.PI * 2;
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const rand = (a, b) => a + Math.random() * (b - a);
  const $ = (id) => document.getElementById(id);
  const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : v; } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(k, v); return true; } catch (e) { return false; } },
  };
  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function makeCanvas(w, h) {
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.ceil(w)); c.height = Math.max(1, Math.ceil(h));
    return c;
  }
  function distToSegment(px, py, x1, y1, x2, y2) {
    const dx = x2 - x1, dy = y2 - y1, l2 = dx * dx + dy * dy;
    let t = l2 ? ((px - x1) * dx + (py - y1) * dy) / l2 : 0;
    t = clamp(t, 0, 1);
    return Math.hypot(x1 + dx * t - px, y1 + dy * t - py);
  }
  function loadImage(src) {
    return new Promise((res) => {
      const img = new Image();
      img.decoding = 'async';
      img.onload = () => res(img);
      img.onerror = () => res(null);
      img.src = src;
    });
  }

  // ------------------------------------------------------------------ DOM
  const canvas = $('game');
  const ctx = canvas.getContext('2d', { alpha: false });
  const ui = {
    menu: $('menu'), pause: $('pause'), over: $('gameover'), crop: $('crop'),
    pauseBtn: $('pauseBtn'), playBtn: $('playBtn'), resumeBtn: $('resumeBtn'), againBtn: $('againBtn'),
    muteBtn: $('muteBtn'), menuBest: $('menuBest'), finalScore: $('finalScore'), finalBest: $('finalBest'),
    newBestMsg: $('newBestMsg'), charRow: $('charRow'), fileInput: $('fileInput'),
    cropCanvas: $('cropCanvas'), cropZoom: $('cropZoom'), cropSave: $('cropSave'), cropCancel: $('cropCancel'),
    safeProbe: $('safeProbe'),
  };

  // ------------------------------------------------------------------ audio
  const A = {
    ctx: null, master: null, muted: store.get('ml_muted', '0') === '1',
    buf: { buzz: [] }, buzz: null, voice: null, unlocked: false,

    init() {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      try {
        this.ctx = new AC({ latencyHint: 'interactive' });
        this.master = this.ctx.createGain();
        this.master.gain.value = this.muted ? 0 : 1;
        this.master.connect(this.ctx.destination);
      } catch (e) { this.ctx = null; }
    },
    running() { return !!this.ctx && this.ctx.state === 'running'; },
    unlock() {
      if (!this.ctx) return;
      if (this.ctx.state !== 'running' && !G.paused) this.ctx.resume().catch(() => {});
      if (!this.unlocked) {
        this.unlocked = true;
        const s = this.ctx.createBufferSource();
        s.buffer = this.ctx.createBuffer(1, 1, 22050);
        s.connect(this.ctx.destination);
        s.start(0);
      }
    },
    async load(url) {
      if (!this.ctx) return null;
      try {
        const r = await fetch(url);
        if (!r.ok) throw new Error('HTTP ' + r.status);
        const ab = await r.arrayBuffer();
        return await new Promise((res, rej) => this.ctx.decodeAudioData(ab, res, rej));
      } catch (e) {
        console.warn('[machar] could not load sound', url, e && e.message);
        return null;
      }
    },
    play(buffer, vol = 1) {
      if (!this.ctx || !buffer) return null;
      const s = this.ctx.createBufferSource();
      s.buffer = buffer;
      const g = this.ctx.createGain();
      g.gain.value = vol;
      s.connect(g); g.connect(this.master);
      s.start();
      return { s, g };
    },
    startBuzz(buffer, loop) {
      this.stopBuzz(0);
      if (!this.ctx || !buffer) return;
      const c = this.ctx;
      const s = c.createBufferSource();
      s.buffer = buffer;
      s.loop = !!loop;
      const g = c.createGain();
      g.gain.value = 0.0001;
      let p = null;
      if (c.createStereoPanner) { p = c.createStereoPanner(); s.connect(g); g.connect(p); p.connect(this.master); }
      else { s.connect(g); g.connect(this.master); }
      s.start();
      const h = { s, g, p };
      s.onended = () => { if (this.buzz === h) this.buzz = null; };
      this.buzz = h;
    },
    updateBuzz(pan, vol) {
      const b = this.buzz;
      if (!b) return;
      const t = this.ctx.currentTime;
      if (b.p) b.p.pan.setTargetAtTime(pan, t, 0.03);
      b.g.gain.setTargetAtTime(vol, t, 0.05);
    },
    stopBuzz(fade = 0.04) {
      const b = this.buzz;
      if (!b) return;
      this.buzz = null;
      const t = this.ctx.currentTime;
      try {
        b.g.gain.cancelScheduledValues(t);
        b.g.gain.setValueAtTime(b.g.gain.value, t);
        b.g.gain.linearRampToValueAtTime(0, t + fade);
        b.s.stop(t + fade + 0.005);
      } catch (e) { /* already stopped */ }
    },
    playVoice(buffer) {
      this.stopVoice();
      this.voice = this.play(buffer, 1);
      return buffer ? buffer.duration : 1.0;
    },
    stopVoice() {
      if (this.voice) { try { this.voice.s.stop(); } catch (e) { /* ignore */ } this.voice = null; }
    },
    stopAll() { this.stopBuzz(0.02); this.stopVoice(); },
    setMuted(m) {
      this.muted = m;
      store.set('ml_muted', m ? '1' : '0');
      if (this.master) this.master.gain.setTargetAtTime(m ? 0 : 1, this.ctx.currentTime, 0.02);
    },
    suspend() { if (this.ctx && this.ctx.state === 'running') this.ctx.suspend().catch(() => {}); },
    resume() { if (this.ctx && this.ctx.state !== 'running') this.ctx.resume().catch(() => {}); },
  };

  // ------------------------------------------------------------------ characters
  const CUSTOM_KEY = 'ml_custom_face';
  const chars = (window.MACHAR_CHARACTERS || []).map((c) => ({
    id: String(c.id),
    name: c.name || String(c.id),
    faceSrc: c.faceImage || `assets/characters/${c.id}/face.png`,
    voiceSrc: c.voiceClip || `assets/characters/${c.id}/voice.mp3`,
    img: null, voice: null,
  }));
  const custom = { id: 'custom', name: 'You', faceSrc: store.get(CUSTOM_KEY, null), voiceSrc: null, img: null, voice: null };
  let defaultVoice = null;
  let selectedId = store.get('ml_char', chars.length ? chars[0].id : 'custom');

  function allChars() { return custom.faceSrc ? chars.concat([custom]) : chars; }
  function currentChar() {
    return allChars().find((c) => c.id === selectedId) || chars[0] || custom;
  }
  function charVoice(c) { return c.voice || defaultVoice; }

  // ------------------------------------------------------------------ state
  const G = {
    mode: 'menu',          // menu | play | over
    paused: false,
    dirty: true,           // redraw while paused
    time: 0,
    score: 0, best: parseInt(store.get('ml_best', '0'), 10) || 0, beatBest: false,
    lives: 3, kills: 0,
    spawnTimer: -1, overTimer: -1,
    px: 0, py: 0, aim: -Math.PI / 4, touchId: null, snapAim: true,
    cooldown: 0,
    beamT: -1, bx1: 0, by1: 0, bx2: 0, by2: 0, bnx: 0, bny: 0,
    shake: 0, wince: 0, scoreBounce: 0, heartPop: 0,
    scoreText: '0', bestText: 'BEST 0',
  };
  const COOLDOWN = 0.25, BEAM_HOLD = 0.09, BEAM_FADE = 0.15, SHAKE_T = 0.12, WINCE_T = 0.45;

  const M = {
    alive: false, state: 'fly', x: 0, y: 0, vx: 0, vy: 0, tx: 0, ty: 0,
    retarget: 0, hover: 0, dive: 0, diveCd: 0, leaveT: 0,
    facing: 1, tilt: 0, nt: 0, p1: 0, p2: 0, p3: 0, p4: 0,
    speedMul: 1, erratic: 1, buzzT: 0, buzzDur: 8, buzzStart: 0, clockSynced: false,
  };

  // particles / stains / popups (pooled)
  const parts = [], stains = [], pops = [];
  for (let i = 0; i < 96; i++) parts.push({ on: false, x: 0, y: 0, vx: 0, vy: 0, life: 0, max: 0, size: 0, red: false });
  for (let i = 0; i < 12; i++) stains.push({ on: false, x: 0, y: 0, r: 0, t: 0 });
  for (let i = 0; i < 8; i++) pops.push({ on: false, x: 0, y: 0, t: 0 });

  // ------------------------------------------------------------------ layout
  const L = {
    W: 1, H: 1, dpr: 1, s: 1, k: 1,
    bedX: 0, bedY: 0, bedCX: 0, bedCY: 0,
    headX: 0, headY: 0, faceR: 20, eyeX: 0, eyeY: 0,
    hitR: 18, mSize: 22, safeT: 0, safeR: 0, safeB: 0, safeL: 0,
    breathAnchor: 0, breathSpan: 1,
  };
  const BED = { W: 420, H: 230, PAD: 24, HEAD_X: 90, HEAD_Y: 108, HEAD_R: 17, ANCHOR_Y: 186, CHEST_Y: 116 };
  const FACE_TILT = -0.16;
  const BODY_STYLE = window.MACHAR_BODY === 'blanket' ? 'blanket' : 'stick';

  /*
   * LASER ORIGIN – where the beam and the dashed aim line start.
   * Pick one by name in characters.js (window.MACHAR_LASER_ORIGIN), or pass { x, y }.
   *   face: true  -> dx/dy are offsets from the face centre, in face-radius units
   *                  (dy -0.17 = eye level, +0.45 = mouth); they follow the face tilt.
   *   otherwise   -> x/y are points on the bed drawing's own 420 x 230 grid
   *                  (head ~ 90,108 · shoulder 128,132 · hip 244,135 · feet ~ 390,120),
   *                  so they scale with the screen and rise and fall with the breathing.
   */
  const LASER_ORIGINS = {
    eyes:  { face: true, dx: 0, dy: -0.17 },
    mouth: { face: true, dx: 0, dy: 0.45 },
    chest: { x: 160, y: 130 },
    hands: { x: 182, y: 129 },
    tummy: { x: 212, y: 132 },
    feet:  { x: 394, y: 117 },
  };
  function laserOriginSpec() {
    const o = window.MACHAR_LASER_ORIGIN;
    if (o && typeof o === 'object') return o.face ? o : { x: +o.x || 0, y: +o.y || 0 };
    return LASER_ORIGINS[o] || LASER_ORIGINS.eyes;
  }
  const coarse = window.matchMedia ? window.matchMedia('(pointer: coarse)').matches : false;

  let bgCache = null, bedCache = null, blanketCache = null, faceCache = null;
  let glowSprite = null;
  let needsResize = true;

  function readSafeArea() {
    const cs = getComputedStyle(ui.safeProbe);
    L.safeT = parseFloat(cs.paddingTop) || 0;
    L.safeR = parseFloat(cs.paddingRight) || 0;
    L.safeB = parseFloat(cs.paddingBottom) || 0;
    L.safeL = parseFloat(cs.paddingLeft) || 0;
  }

  function resize() {
    needsResize = false;
    const vv = window.visualViewport;
    const W = Math.max(1, Math.round(window.innerWidth));
    const H = Math.max(1, Math.round(window.innerHeight));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const oldW = L.W, oldH = L.H;
    L.W = W; L.H = H; L.dpr = dpr;
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    readSafeArea();
    void vv;

    L.s = clamp(Math.min(W, H) / 600, 0.9, 1.6);
    L.mSize = 22 * L.s;
    L.hitR = 18 * L.s * (coarse ? 1.3 : 1);

    const bedW = Math.min(W * 0.86, H * 0.78, 560);
    L.k = bedW / BED.W;
    const wide = W > H * 1.15;
    L.bedCX = wide ? Math.max(W * 0.27, bedW / 2 + 20 + L.safeL) : W / 2;
    L.bedCY = H * 0.70;
    L.bedX = L.bedCX - (BED.W / 2) * L.k;
    L.bedY = L.bedCY - (BED.H / 2) * L.k;
    L.headX = L.bedX + BED.HEAD_X * L.k;
    L.headY = L.bedY + BED.HEAD_Y * L.k;
    L.faceR = BED.HEAD_R * 1.3 * L.k;
    L.breathAnchor = L.bedY + BED.ANCHOR_Y * L.k;
    L.breathSpan = (BED.ANCHOR_Y - BED.CHEST_Y) * L.k;
    // laser origin (L.eyeX / L.eyeY), see LASER_ORIGINS above
    const o = laserOriginSpec();
    if (o.face) {
      const ox = L.faceR * (o.dx || 0), oy = L.faceR * (o.dy || 0);
      L.originX = L.headX + Math.cos(FACE_TILT) * ox - Math.sin(FACE_TILT) * oy;
      L.originY = L.headY + Math.sin(FACE_TILT) * ox + Math.cos(FACE_TILT) * oy;
      L.originBreathes = false;
    } else {
      L.originX = L.bedX + o.x * L.k;
      L.originY = L.bedY + o.y * L.k;
      L.originBreathes = true;
    }
    L.eyeX = L.originX; L.eyeY = L.originY;

    // keep things proportionally in place
    if (oldW > 1 && oldH > 1) {
      const sx = W / oldW, sy = H / oldH;
      M.x *= sx; M.y *= sy; M.tx *= sx; M.ty *= sy;
      G.px *= sx; G.py *= sy;
    } else {
      G.px = W * 0.62; G.py = H * 0.28;
    }

    buildBackground();
    buildBed();
    buildFace();
    buildGlow();
    G.dirty = true;
  }

  // ------------------------------------------------------------------ pre-rendering
  function buildBackground() {
    const { W, H, dpr } = L;
    bgCache = makeCanvas(W * dpr, H * dpr);
    const c = bgCache.getContext('2d');
    c.fillStyle = '#ECECEA';
    c.fillRect(0, 0, bgCache.width, bgCache.height);
    const cx = bgCache.width / 2, cy = bgCache.height * 0.45;
    const r = Math.hypot(bgCache.width, bgCache.height) * 0.62;
    const g = c.createRadialGradient(cx, cy, 0, cx, cy, r);
    g.addColorStop(0, 'rgba(255,255,255,0.55)');
    g.addColorStop(0.45, 'rgba(255,255,255,0.12)');
    g.addColorStop(0.75, 'rgba(0,0,0,0)');
    g.addColorStop(1, 'rgba(0,0,0,0.07)');
    c.fillStyle = g;
    c.fillRect(0, 0, bgCache.width, bgCache.height);
  }

  // hand-drawn polyline: subdivides each edge and jitters the control points
  function sketch(c, pts, closed, rng, amp) {
    const n = pts.length / 2;
    const segs = closed ? n : n - 1;
    const j = () => (rng() - 0.5) * 2 * amp;
    c.beginPath();
    c.moveTo(pts[0] + j() * 0.4, pts[1] + j() * 0.4);
    for (let i = 0; i < segs; i++) {
      const x0 = pts[2 * i], y0 = pts[2 * i + 1];
      const k = (i + 1) % n;
      const x1 = pts[2 * k], y1 = pts[2 * k + 1];
      const m = Math.max(1, Math.round(Math.hypot(x1 - x0, y1 - y0) / 22));
      for (let t = 1; t <= m; t++) {
        const u = t / m, h = (t - 0.5) / m;
        c.quadraticCurveTo(x0 + (x1 - x0) * h + j(), y0 + (y1 - y0) * h + j(),
          x0 + (x1 - x0) * u + j() * 0.4, y0 + (y1 - y0) * u + j() * 0.4);
      }
    }
    if (closed) c.closePath();
  }
  function shape(c, pts, fill, rng, lw, amp = 0.9) {
    sketch(c, pts, true, rng, amp);
    if (fill) { c.fillStyle = fill; c.fill(); }
    c.strokeStyle = '#111'; c.lineWidth = lw; c.stroke();
    // faint second pass for a doodled look
    c.save(); c.globalAlpha = 0.3; c.lineWidth = lw * 0.45;
    sketch(c, pts, true, rng, amp * 1.4); c.stroke();
    c.restore();
  }
  function line(c, pts, rng, lw, amp = 0.6, color = '#111') {
    sketch(c, pts, false, rng, amp);
    c.strokeStyle = color; c.lineWidth = lw; c.stroke();
  }
  function ellipsePts(cx, cy, rx, ry, n, a0 = 0, a1 = TAU) {
    const p = [];
    for (let i = 0; i < n; i++) {
      const a = a0 + (a1 - a0) * (i / (a1 === TAU ? n : n - 1));
      p.push(cx + Math.cos(a) * rx, cy + Math.sin(a) * ry);
    }
    return p;
  }

  function bedLayerCanvas() {
    const { k, dpr } = L;
    const cv = makeCanvas((BED.W + BED.PAD * 2) * k * dpr, (BED.H + BED.PAD * 2) * k * dpr);
    const c = cv.getContext('2d');
    c.setTransform(k * dpr, 0, 0, k * dpr, BED.PAD * k * dpr, BED.PAD * k * dpr);
    c.lineJoin = 'round'; c.lineCap = 'round';
    return { cv, c };
  }

  function buildBed() {
    const lw = 2.6 / L.k;          // ~2.6px on screen regardless of scale
    const thin = 1.6 / L.k;
    // ---- base layer: headboard, mattress, legs, pillow, neck
    {
      const { cv, c } = bedLayerCanvas();
      const rng = mulberry32(1337);
      // legs
      shape(c, [58, 186, 70, 186, 70, 210, 58, 210], '#2e2e2e', rng, lw);
      shape(c, [388, 186, 400, 186, 400, 210, 388, 210], '#2e2e2e', rng, lw);
      shape(c, [408, 164, 418, 158, 418, 180, 408, 186], '#262626', rng, lw);
      // mattress: right end, front side, top
      shape(c, [404, 150, 418, 128, 418, 166, 404, 188], '#a2a2a2', rng, lw);
      shape(c, [50, 150, 404, 150, 404, 188, 50, 188], '#b9b9b9', rng, lw);
      shape(c, [50, 150, 64, 128, 418, 128, 404, 150], '#d2d2d0', rng, lw);
      // mattress stitching
      c.setLineDash([5, 6]);
      line(c, [58, 169, 396, 169], rng, thin * 0.8, 0.5, '#8a8a8a');
      c.setLineDash([]);
      // headboard: side, top, front
      shape(c, [48, 44, 62, 30, 62, 190, 48, 206], '#383838', rng, lw);
      shape(c, [12, 44, 26, 30, 62, 30, 48, 44], '#6a6a6a', rng, lw);
      shape(c, [12, 44, 48, 44, 48, 206, 12, 206], '#4b4b4b', rng, lw);
      line(c, [20, 70, 40, 70], rng, thin, 0.5, '#2a2a2a');
      line(c, [20, 80, 40, 80], rng, thin, 0.5, '#2a2a2a');
      // pillow
      shape(c, ellipsePts(96, 128, 36, 14, 26), '#f6f6f4', rng, lw, 0.7);
      line(c, [74, 126, 84, 131], rng, thin, 0.4, '#9a9a9a');
      // neck (head is drawn live on top of this)
      line(c, [104, 120, 128, 132], rng, lw, 0.4);
      bedCache = cv;
    }
    // ---- body layer (breathes): full stick figure, or the blanket version
    if (BODY_STYLE !== 'blanket') {
      const { cv, c } = bedLayerCanvas();
      const rng = mulberry32(777);
      const body = 3 / L.k;          // stick lines a touch bolder than the bed
      // soft contact shadow on the mattress
      c.save(); c.globalAlpha = 0.1; c.fillStyle = '#000';
      c.beginPath(); c.ellipse(255, 141, 150, 6, 0, 0, TAU); c.fill(); c.restore();
      // torso: shoulder -> chest -> tummy -> hip
      line(c, [128, 132, 165, 130, 212, 132, 244, 135], rng, body, 0.3);
      // back leg (knee slightly raised), foot pointing up
      line(c, [244, 135, 314, 126, 382, 131], rng, body, 0.3);
      line(c, [382, 131, 389, 113], rng, body, 0.2);
      // front leg
      line(c, [246, 137, 318, 140, 390, 140], rng, body, 0.3);
      line(c, [390, 140, 398, 122], rng, body, 0.2);
      // arms: elbows out, hands resting on the chest
      line(c, [131, 133, 150, 148, 176, 131], rng, body, 0.3);
      line(c, [135, 130, 158, 118, 186, 129], rng, body, 0.3);
      c.fillStyle = '#111';
      c.beginPath(); c.arc(177, 131, 3.6, 0, TAU); c.fill();
      c.beginPath(); c.arc(187, 129, 3.6, 0, TAU); c.fill();
      blanketCache = cv;
    } else {
      const { cv, c } = bedLayerCanvas();
      const rng = mulberry32(4242);
      // feet poking out at the end
      line(c, [384, 128, 400, 126, 404, 106], rng, lw, 0.4);
      line(c, [388, 132, 410, 130, 416, 112], rng, lw, 0.4);
      line(c, [404, 106, 399, 108], rng, thin, 0.2);
      line(c, [416, 112, 411, 114], rng, thin, 0.2);
      // blanket outline: top edge with chest/belly/leg bumps, then drape over the front
      const top = [124, 138, 132, 126, 146, 118, 166, 114, 190, 116, 214, 120, 238, 121, 262, 124,
        290, 126, 320, 126, 350, 125, 378, 123, 392, 126, 396, 136];
      const drape = [400, 160, 398, 184, 380, 181, 360, 186, 336, 181, 310, 186, 284, 182, 258, 187,
        232, 182, 206, 186, 180, 181, 154, 186, 132, 182, 122, 168, 120, 150];
      shape(c, top.concat(drape), '#9b9b9b', rng, lw, 0.8);
      // top-surface shading strip
      c.save(); c.globalAlpha = 0.18;
      sketch(c, [126, 150, 396, 150, 398, 156, 124, 156], true, rng, 0.6);
      c.fillStyle = '#000'; c.fill(); c.restore();
      line(c, [124, 150, 398, 150], rng, thin, 0.6, '#4a4a4a');
      // fold lines
      const fold = '#6c6c6c';
      line(c, [196, 132, 218, 140, 240, 136], rng, thin, 0.5, fold);
      line(c, [276, 136, 300, 144, 326, 138], rng, thin, 0.5, fold);
      line(c, [214, 160, 230, 176], rng, thin, 0.5, fold);
      line(c, [292, 158, 300, 178], rng, thin, 0.5, fold);
      line(c, [352, 158, 366, 174], rng, thin, 0.5, fold);
      line(c, [160, 160, 168, 174], rng, thin, 0.5, fold);
      // arms on top, hands resting on the chest
      line(c, [126, 132, 146, 146, 168, 130], rng, lw, 0.4);
      line(c, [132, 128, 158, 140, 178, 126], rng, lw, 0.4);
      c.fillStyle = '#111';
      c.beginPath(); c.arc(169, 129, 3.4, 0, TAU); c.fill();
      c.beginPath(); c.arc(179, 125, 3.4, 0, TAU); c.fill();
      blanketCache = cv;
    }
  }

  function drawFallbackFace(c, size, name) {
    c.fillStyle = '#f2c79b';
    c.fillRect(0, 0, size, size);
    c.fillStyle = '#1E2433';
    c.font = `800 ${size * 0.45}px 'Baloo 2', sans-serif`;
    c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillText((name || '?').charAt(0).toUpperCase(), size / 2, size / 2 + size * 0.04);
  }

  // does the image have transparent edges (a cut-out / masked PNG)?
  function isCutout(img) {
    if (img._cutout !== undefined) return img._cutout;
    let cut = false;
    try {
      const n = 24, c = makeCanvas(n, n).getContext('2d', { willReadFrequently: true });
      c.drawImage(img, 0, 0, n, n);
      const d = c.getImageData(0, 0, n, n).data;
      const a = (x, y) => d[(y * n + x) * 4 + 3];
      cut = a(0, 0) < 200 || a(n - 1, 0) < 200 || a(0, n - 1) < 200 || a(n - 1, n - 1) < 200;
    } catch (e) { cut = false; }
    img._cutout = cut;
    return cut;
  }

  let faceTint = null;   // red silhouette of the face, flashed on a wince

  function buildFace() {
    const ch = currentChar();
    const r = L.faceR, lw = 2.5, dpr = L.dpr;
    const img = ch && ch.img && ch.img.naturalWidth ? ch.img : null;
    const cut = img && isCutout(img);
    let fw, fh;
    if (cut) {
      // sticker style: keep the cut-out shape, add a hand-drawn black outline
      const sc = Math.min((r * 2.2) / img.naturalHeight, (r * 3.2) / img.naturalWidth);
      const w = img.naturalWidth * sc, h = img.naturalHeight * sc, o = 2;
      fw = w + o * 2 + 2; fh = h + o * 2 + 2;
      faceCache = makeCanvas(fw * dpr, fh * dpr);
      const c = faceCache.getContext('2d');
      c.scale(dpr, dpr);
      const sil = makeCanvas(w * dpr, h * dpr), sc2 = sil.getContext('2d');
      sc2.drawImage(img, 0, 0, sil.width, sil.height);
      sc2.globalCompositeOperation = 'source-in';
      sc2.fillStyle = '#111';
      sc2.fillRect(0, 0, sil.width, sil.height);
      const x0 = (fw - w) / 2, y0 = (fh - h) / 2;
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * TAU;
        c.drawImage(sil, x0 + Math.cos(a) * o, y0 + Math.sin(a) * o, w, h);
      }
      c.drawImage(img, x0, y0, w, h);
    } else {
      fw = fh = (r + lw) * 2;
      faceCache = makeCanvas(fw * dpr, fh * dpr);
      const c = faceCache.getContext('2d');
      c.scale(dpr, dpr);
      c.save();
      c.beginPath(); c.arc(fw / 2, fh / 2, r, 0, TAU); c.clip();
      if (img) {
        const sc = Math.max((r * 2) / img.naturalWidth, (r * 2) / img.naturalHeight);
        const w = img.naturalWidth * sc, h = img.naturalHeight * sc;
        c.drawImage(img, fw / 2 - w / 2, fh / 2 - h / 2, w, h);
      } else {
        c.translate(fw / 2 - r, fh / 2 - r);
        drawFallbackFace(c, r * 2, ch && ch.name);
      }
      c.restore();
      c.beginPath(); c.arc(fw / 2, fh / 2, r, 0, TAU);
      c.strokeStyle = '#111'; c.lineWidth = lw; c.stroke();
    }
    faceCache.cssW = fw; faceCache.cssH = fh;
    faceTint = makeCanvas(faceCache.width, faceCache.height);
    const t = faceTint.getContext('2d');
    t.drawImage(faceCache, 0, 0);
    t.globalCompositeOperation = 'source-in';
    t.fillStyle = '#ff2a2a';
    t.fillRect(0, 0, faceTint.width, faceTint.height);
    G.dirty = true;
  }

  function buildGlow() {
    const n = 64;
    glowSprite = makeCanvas(n, n);
    const c = glowSprite.getContext('2d');
    const g = c.createRadialGradient(n / 2, n / 2, 0, n / 2, n / 2, n / 2);
    g.addColorStop(0, 'rgba(255,255,230,1)');
    g.addColorStop(0.25, 'rgba(255,235,90,0.9)');
    g.addColorStop(0.6, 'rgba(255,170,40,0.35)');
    g.addColorStop(1, 'rgba(255,140,0,0)');
    c.fillStyle = g;
    c.fillRect(0, 0, n, n);
  }

  // ------------------------------------------------------------------ gameplay
  function difficulty() {
    const level = Math.min(Math.floor(G.kills / 5), 8);
    return { speed: Math.pow(1.08, level), erratic: 1 + 0.1 * level };
  }

  function pickTarget(high) {
    const { W, H } = L;
    M.tx = rand(W * 0.07, W * 0.93);
    const top = L.safeT + H * 0.1;
    M.ty = high ? rand(top, H * 0.32) : rand(top, H * 0.6);
  }

  function spawnMosquito() {
    const { W, H } = L;
    const d = difficulty();
    M.speedMul = d.speed; M.erratic = d.erratic;
    const r = Math.random();
    if (r < 0.4) { M.x = -30; M.y = rand(H * 0.12, H * 0.5); }
    else if (r < 0.8) { M.x = W + 30; M.y = rand(H * 0.12, H * 0.5); }
    else { M.x = rand(W * 0.15, W * 0.85); M.y = -30; }
    M.vx = (W / 2 - M.x) * 0.3; M.vy = (H * 0.35 - M.y) * 0.3;
    M.facing = M.vx >= 0 ? 1 : -1; M.tilt = 0;
    pickTarget(false);
    M.state = 'enter'; M.alive = true;
    M.retarget = rand(0.6, 1.2); M.hover = 0; M.dive = 0; M.diveCd = rand(2.5, 4.5); M.leaveT = 0;
    M.nt = 0; M.p1 = rand(0, TAU); M.p2 = rand(0, TAU); M.p3 = rand(0, TAU); M.p4 = rand(0, TAU);

    const bufs = A.buf.buzz;
    const buf = bufs.length ? bufs[(Math.random() * bufs.length) | 0] : null;
    // visit = whole plays of the clip, aiming for ~6–10 s (a long clip plays once)
    let reps = 1;
    if (buf) {
      const d = buf.duration;
      const r0 = Math.max(1, Math.ceil(6 / d)), r1 = Math.max(r0, Math.floor(10 / d));
      reps = r0 + ((Math.random() * (r1 - r0 + 1)) | 0);
    }
    M.buzzDur = buf ? buf.duration * reps : rand(6, 10);
    M.buzzT = 0; M.clockSynced = false;
    A.startBuzz(buf, reps > 1);
    if (A.running()) { M.buzzStart = A.ctx.currentTime; M.clockSynced = true; }
  }

  function escape() {
    // the buzz clip has ended: the mosquito got its bite and flies off
    A.stopBuzz(0.02);
    M.state = 'leave';
    M.leaveT = 0;
    M.hover = 0; M.dive = 0;
    M.tx = M.x < L.W / 2 ? -120 : L.W + 120;
    M.ty = M.y - L.H * 0.25;
    G.lives = Math.max(0, G.lives - 1);
    G.wince = WINCE_T;
    G.heartPop = 0.35;
    A.play(A.buf.ouch, 0.9);
    if (G.lives <= 0) G.overTimer = 1.1;
  }

  function kill() {
    M.alive = false;
    A.stopBuzz(0.04);
    const dur = A.playVoice(charVoice(currentChar()));
    G.spawnTimer = dur + 0.5;
    G.score++; G.kills++;
    G.scoreText = String(G.score);
    G.scoreBounce = 0.2;
    if (G.score > G.best) {
      G.best = G.score; G.beatBest = true;
      G.bestText = 'BEST ' + G.best;
      store.set('ml_best', String(G.best));
    }
    burst(M.x, M.y);
    const p = pops.find((o) => !o.on) || pops[0];
    p.on = true; p.x = M.x; p.y = M.y - 8 * L.s; p.t = 0;
  }

  function burst(x, y) {
    const n = 10 + ((Math.random() * 7) | 0);
    for (let i = 0; i < n; i++) {
      const p = parts.find((o) => !o.on);
      if (!p) break;
      const a = rand(0, TAU), sp = rand(60, 230) * L.s;
      p.on = true; p.x = x; p.y = y;
      p.vx = Math.cos(a) * sp; p.vy = Math.sin(a) * sp - 40 * L.s;
      p.red = i < 3 + (Math.random() * 2 | 0);
      p.size = (p.red ? rand(1.6, 2.6) : rand(1.2, 2.6)) * L.s;
      p.max = p.life = rand(0.45, 0.65);
    }
    const ns = 1 + (Math.random() < 0.5 ? 1 : 0);
    for (let i = 0; i < ns; i++) {
      const s = stains.find((o) => !o.on) || stains[0];
      s.on = true; s.t = 0;
      s.x = x + rand(-22, 22) * L.s; s.y = y + rand(4, 26) * L.s;
      s.r = rand(1.3, 2.4) * L.s;
    }
  }

  function fire() {
    if (G.mode !== 'play' || G.paused || G.cooldown > 0 || G.lives <= 0) return;
    G.cooldown = COOLDOWN;
    // snap the aim exactly onto the pointer for the shot
    const a = Math.atan2(G.py - L.eyeY, G.px - L.eyeX);
    G.aim = a;
    const dx = Math.cos(a), dy = Math.sin(a);
    const len = rayLength(L.eyeX, L.eyeY, dx, dy) + 20;
    G.bx1 = L.eyeX; G.by1 = L.eyeY;
    G.bx2 = L.eyeX + dx * len; G.by2 = L.eyeY + dy * len;
    G.bnx = -dy; G.bny = dx;
    G.beamT = 0;
    G.shake = SHAKE_T;
    A.play(A.buf.pew, 0.55);

    if (M.alive && M.state !== 'leave' &&
        M.x > -8 && M.x < L.W + 8 && M.y > -8 && M.y < L.H + 8 &&
        distToSegment(M.x, M.y, G.bx1, G.by1, G.bx2, G.by2) < L.hitR) {
      kill();
    }
  }

  function rayLength(x, y, dx, dy) {
    let t = 1e6;
    if (dx > 1e-6) t = Math.min(t, (L.W - x) / dx); else if (dx < -1e-6) t = Math.min(t, -x / dx);
    if (dy > 1e-6) t = Math.min(t, (L.H - y) / dy); else if (dy < -1e-6) t = Math.min(t, -y / dy);
    return Math.max(0, t);
  }

  // ------------------------------------------------------------------ update
  function update(dt) {
    G.time += dt;
    const play = G.mode === 'play';
    G.breath = Math.sin(G.time * TAU / 3) * 1.5;   // 3s breathing cycle, ±1.5px
    if (L.originBreathes) {                        // keep a body-mounted laser glued to the body
      L.eyeY = L.breathAnchor + (L.originY - L.breathAnchor) * (1 + G.breath / L.breathSpan);
    }

    if (play) {
      // aim smoothing (frame-rate independent lerp of ~0.35 per 60fps frame)
      const target = Math.atan2(G.py - L.eyeY, G.px - L.eyeX);
      if (G.snapAim) { G.aim = target; G.snapAim = false; }
      else {
        let d = target - G.aim;
        d -= Math.round(d / TAU) * TAU;
        G.aim += d * (1 - Math.pow(0.65, dt * 60));
      }
    }

    if (G.cooldown > 0) G.cooldown = Math.max(0, G.cooldown - dt);
    if (G.beamT >= 0) { G.beamT += dt; if (G.beamT > BEAM_HOLD + BEAM_FADE) G.beamT = -1; }
    if (G.shake > 0) G.shake = Math.max(0, G.shake - dt);
    if (G.wince > 0) G.wince = Math.max(0, G.wince - dt);
    if (G.scoreBounce > 0) G.scoreBounce = Math.max(0, G.scoreBounce - dt);
    if (G.heartPop > 0) G.heartPop = Math.max(0, G.heartPop - dt);

    if (play) {
      if (!M.alive && G.spawnTimer > 0 && G.lives > 0) {
        G.spawnTimer -= dt;
        if (G.spawnTimer <= 0) { G.spawnTimer = -1; spawnMosquito(); }
      }
      if (G.overTimer > 0) {
        G.overTimer -= dt;
        if (G.overTimer <= 0) { G.overTimer = -1; showGameOver(); }
      }
    }
    if (M.alive) updateMosquito(dt);

    for (let i = 0; i < parts.length; i++) {
      const p = parts[i];
      if (!p.on) continue;
      p.life -= dt;
      if (p.life <= 0) { p.on = false; continue; }
      const drag = Math.exp(-3.2 * dt);
      p.vx *= drag; p.vy = p.vy * drag + 620 * L.s * dt;
      p.x += p.vx * dt; p.y += p.vy * dt;
    }
    for (let i = 0; i < stains.length; i++) {
      const s = stains[i];
      if (s.on) { s.t += dt; if (s.t > 2.6) s.on = false; }
    }
    for (let i = 0; i < pops.length; i++) {
      const p = pops[i];
      if (p.on) { p.t += dt; if (p.t > 0.7) p.on = false; }
    }
  }

  function updateMosquito(dt) {
    const m = M, { W, H } = L;

    // visit clock: follows the buzz audio's own clock when audio is running
    if (m.state !== 'leave') {
      if (A.running() && A.buzz) {
        if (!m.clockSynced) { m.buzzStart = A.ctx.currentTime - m.buzzT; m.clockSynced = true; }
        m.buzzT = A.ctx.currentTime - m.buzzStart;
      } else {
        m.clockSynced = false;
        m.buzzT += dt;
      }
      if (m.buzzT >= m.buzzDur) escape();
    }

    // --- brain
    if (m.state === 'leave') {
      m.leaveT += dt;
      if (m.x < -50 || m.x > W + 50 || m.y < -50 || m.leaveT > 3) {
        m.alive = false;
        if (G.lives > 0) G.spawnTimer = 0.8;
        return;
      }
    } else {
      if (m.state === 'enter' && m.x > 10 && m.x < W - 10 && m.y > 10) m.state = 'fly';
      m.diveCd -= dt;
      m.retarget -= dt;
      if (m.dive > 0) {
        m.dive -= dt;
        m.tx = L.headX + Math.sin(m.nt * 2.3) * L.faceR * 1.2;
        m.ty = L.headY - L.faceR * 1.5;
        if (Math.hypot(m.x - m.tx, m.y - m.ty) < L.faceR * 1.1 || m.dive <= 0) {
          m.dive = 0;
          m.diveCd = rand(3, 6);
          pickTarget(true);           // pull away upwards
          m.retarget = rand(0.7, 1.2);
        }
      } else if (m.retarget <= 0) {
        if (m.state === 'fly' && m.diveCd <= 0 && Math.random() < 0.55) {
          m.dive = 1.6;
        } else {
          pickTarget(false);
          if (m.state === 'fly' && Math.random() < 0.22) m.hover = rand(0.3, 0.8);
        }
        m.retarget = rand(0.4, 1.2) / Math.sqrt(m.erratic);
      }
    }

    // --- steering
    const base = 250 * L.s * m.speedMul;
    const maxSpd = base * (m.state === 'leave' ? 1.7 : m.dive > 0 ? 1.15 : 1);
    const dx = m.tx - m.x, dy = m.ty - m.y;
    const d = Math.hypot(dx, dy) || 1;
    let desired = maxSpd * Math.min(1, d / (90 * L.s));
    if (m.hover > 0) { m.hover -= dt; desired = 0; }
    const dvx = (dx / d) * desired - m.vx, dvy = (dy / d) * desired - m.vy;
    const acc = (m.hover > 0 ? 1400 : 900) * L.s * m.speedMul * dt;
    const dl = Math.hypot(dvx, dvy);
    const f = dl > acc ? acc / dl : 1;
    m.vx += dvx * f; m.vy += dvy * f;

    // organic jitter: layered sines (cheap smooth noise)
    m.nt += dt;
    const j = 650 * L.s * m.erratic * dt;
    m.vx += (Math.sin(m.nt * 7.1 + m.p1) + 0.6 * Math.sin(m.nt * 13.7 + m.p2) + 0.3 * Math.sin(m.nt * 23.3 + m.p3)) * j;
    m.vy += (Math.sin(m.nt * 8.3 + m.p3) + 0.6 * Math.sin(m.nt * 11.9 + m.p4) + 0.3 * Math.sin(m.nt * 19.1 + m.p1)) * j;

    const sp = Math.hypot(m.vx, m.vy), cap = maxSpd * 1.25;
    if (sp > cap) { m.vx *= cap / sp; m.vy *= cap / sp; }
    m.x += m.vx * dt; m.y += m.vy * dt;

    if (m.state !== 'leave') {   // soft walls
      if (m.state === 'fly') {
        if (m.x < 8) m.vx += 600 * L.s * dt; else if (m.x > W - 8) m.vx -= 600 * L.s * dt;
        if (m.y < L.safeT + 8) m.vy += 600 * L.s * dt; else if (m.y > H * 0.82) m.vy -= 600 * L.s * dt;
      }
    }

    if (m.vx > 18) m.facing = 1; else if (m.vx < -18) m.facing = -1;
    const tiltT = clamp(Math.atan2(m.vy, Math.abs(m.vx) + 40) * 0.8, -0.7, 0.7);
    m.tilt += (tiltT - m.tilt) * (1 - Math.exp(-dt * 10));

    // spatial audio: pan from x, louder when close to the sleeper's face
    if (A.buzz) {
      const pan = clamp((m.x / W) * 2 - 1, -1, 1);
      const near = 1 - clamp(Math.hypot(m.x - L.headX, m.y - L.headY) / (Math.max(W, H) * 0.8), 0, 1);
      A.updateBuzz(pan, 0.3 + 0.7 * near);
    }
  }

  // ------------------------------------------------------------------ render
  const DASH = [6, 5], NO_DASH = [];

  function render() {
    const { W, H, dpr } = L;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    ctx.drawImage(bgCache, 0, 0);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    let sx = 0, sy = 0;
    if (G.shake > 0) {
      const a = 2 * (G.shake / SHAKE_T);
      sx = (Math.random() - 0.5) * 2 * a; sy = (Math.random() - 0.5) * 2 * a;
      ctx.translate(sx, sy);
    }

    // stains on the background
    for (let i = 0; i < stains.length; i++) {
      const s = stains[i];
      if (!s.on) continue;
      ctx.globalAlpha = s.t < 2 ? 0.85 : 0.85 * (1 - (s.t - 2) / 0.6);
      ctx.fillStyle = '#C8282F';
      ctx.beginPath(); ctx.arc(s.x, s.y, s.r, 0, TAU); ctx.fill();
    }
    ctx.globalAlpha = 1;

    // bed + sleeper
    const pad = BED.PAD * L.k;
    const bw = (BED.W + BED.PAD * 2) * L.k, bh = (BED.H + BED.PAD * 2) * L.k;
    ctx.drawImage(bedCache, L.bedX - pad, L.bedY - pad, bw, bh);
    drawFace();
    const breath = G.breath || 0;
    ctx.save();
    ctx.translate(0, L.breathAnchor);
    ctx.scale(1, 1 + breath / L.breathSpan);
    ctx.translate(0, -L.breathAnchor);
    ctx.drawImage(blanketCache, L.bedX - pad, L.bedY - pad, bw, bh);
    ctx.restore();

    if (G.mode === 'play' && G.lives > 0) drawAim();
    if (M.alive) drawMosquito();
    if (G.beamT >= 0) drawBeam();
    drawParticles();

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (G.mode !== 'menu') drawHUD();
    void W; void H;
  }

  function drawFace() {
    const fw = faceCache.cssW, fh = faceCache.cssH;
    let ox = 0, rot = FACE_TILT;
    if (G.wince > 0) {
      const w = G.wince / WINCE_T;
      ox = Math.sin(G.time * 75) * 4 * L.s * w;
      rot += Math.sin(G.time * 60) * 0.08 * w;
    }
    ctx.save();
    ctx.translate(L.headX + ox, L.headY);
    ctx.rotate(rot);
    ctx.drawImage(faceCache, -fw / 2, -fh / 2, fw, fh);
    if (G.wince > 0) {   // a little red "ouch" flush
      ctx.globalAlpha = 0.3 * (G.wince / WINCE_T);
      ctx.drawImage(faceTint, -fw / 2, -fh / 2, fw, fh);
    }
    ctx.restore();
  }

  function drawAim() {
    const ex = L.eyeX, ey = L.eyeY;
    const dx = Math.cos(G.aim), dy = Math.sin(G.aim);
    const len = rayLength(ex, ey, dx, dy) + 4;
    ctx.save();
    ctx.strokeStyle = '#111';
    ctx.lineWidth = 1.5;
    ctx.lineCap = 'butt';
    ctx.setLineDash(DASH);
    ctx.lineDashOffset = -G.time * 30;
    ctx.beginPath();
    ctx.moveTo(ex, ey);
    ctx.lineTo(ex + dx * len, ey + dy * len);
    ctx.stroke();
    ctx.setLineDash(NO_DASH);
    // reticle on the line at the pointer distance
    const pd = Math.min(Math.hypot(G.px - ex, G.py - ey), len);
    const rx = ex + dx * pd, ry = ey + dy * pd;
    ctx.beginPath(); ctx.arc(rx, ry, 7, 0, TAU); ctx.stroke();
    if (G.cooldown > 0) {
      const f = G.cooldown / COOLDOWN;
      ctx.globalAlpha = 0.35 * f;
      ctx.lineWidth = 1.2;
      ctx.beginPath(); ctx.arc(rx, ry, 7 + 12 * f, 0, TAU); ctx.stroke();
    }
    ctx.restore();
  }

  function drawBeam() {
    const t = G.beamT;
    const a = t < BEAM_HOLD ? 1 : 1 - (t - BEAM_HOLD) / BEAM_FADE;
    if (a <= 0) return;
    const ox = G.bnx * 2, oy = G.bny * 2;   // two beams 4px apart
    ctx.save();
    ctx.lineCap = 'round';
    // soft outer glow (normal blending: additive would wash out on the light background)
    ctx.globalAlpha = 0.4 * a;
    ctx.strokeStyle = '#FF9A6B';
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.moveTo(G.bx1 + ox, G.by1 + oy); ctx.lineTo(G.bx2 + ox, G.by2 + oy);
    ctx.moveTo(G.bx1 - ox, G.by1 - oy); ctx.lineTo(G.bx2 - ox, G.by2 - oy);
    ctx.stroke();
    // additive hot glow + core
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = 0.25 * a;
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = a;
    ctx.strokeStyle = '#FF5A3C';
    ctx.lineWidth = 2;
    ctx.stroke();
    // flash on the eyes
    ctx.globalCompositeOperation = 'lighter';
    const fr = (14 + 10 * a) * Math.max(1, L.s * 0.9);
    ctx.globalAlpha = a;
    ctx.drawImage(glowSprite, G.bx1 - fr, G.by1 - fr, fr * 2, fr * 2);
    ctx.restore();
  }

  function drawMosquito() {
    const m = M;
    const s = L.mSize / 22;
    const bob = Math.sin(G.time * 9 + m.p1) * 1.4 * L.s;
    const up = ((G.time / 0.035) | 0) % 2 === 0;
    ctx.save();
    ctx.translate(m.x, m.y + bob);
    ctx.scale(m.facing * s, s);
    ctx.rotate(m.tilt);
    ctx.lineCap = 'round';

    // far wing
    ctx.fillStyle = 'rgba(165,174,184,0.38)';
    ctx.strokeStyle = 'rgba(60,60,60,0.45)';
    ctx.lineWidth = 0.5;
    ctx.beginPath();
    if (up) ctx.ellipse(-1, -6.5, 6.5, 2, -1.15, 0, TAU);
    else ctx.ellipse(-5.5, -1.6, 7, 1.8, -0.05, 0, TAU);
    ctx.fill(); ctx.stroke();

    // legs
    const sw = Math.sin(G.time * 5 + m.p2) * 0.8;
    ctx.strokeStyle = '#2a2a2a';
    ctx.lineWidth = 0.7;
    ctx.beginPath();
    ctx.moveTo(0, 1.4); ctx.lineTo(-3, 6); ctx.lineTo(-7 + sw, 11);
    ctx.moveTo(1.5, 1.6); ctx.lineTo(1.5, 7); ctx.lineTo(0 + sw, 12);
    ctx.moveTo(3, 1.4); ctx.lineTo(6.5, 5.5); ctx.lineTo(8.5 + sw, 10.5);
    ctx.stroke();

    // abdomen (blood-filled)
    ctx.fillStyle = '#E0303A';
    ctx.strokeStyle = '#1d1d1d';
    ctx.lineWidth = 0.8;
    ctx.beginPath(); ctx.ellipse(-6.5, 0.8, 6.3, 2.7, -0.14, 0, TAU); ctx.fill(); ctx.stroke();
    ctx.strokeStyle = 'rgba(80,0,0,0.55)';
    ctx.lineWidth = 0.5;
    ctx.beginPath();
    ctx.moveTo(-4, -1.4); ctx.lineTo(-3.6, 3);
    ctx.moveTo(-7, -1.3); ctx.lineTo(-6.6, 3.3);
    ctx.moveTo(-10, -0.8); ctx.lineTo(-9.6, 2.9);
    ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,0.45)';
    ctx.beginPath(); ctx.ellipse(-7, -0.6, 2.6, 0.7, -0.14, 0, TAU); ctx.fill();

    // thorax + head
    ctx.fillStyle = '#2b2b2b';
    ctx.beginPath(); ctx.ellipse(1.4, -0.3, 3.1, 2.5, 0, 0, TAU); ctx.fill();
    ctx.fillStyle = '#1a1a1a';
    ctx.beginPath(); ctx.arc(5.2, -0.4, 1.7, 0, TAU); ctx.fill();
    // proboscis + antennae
    ctx.strokeStyle = '#1a1a1a';
    ctx.lineWidth = 0.7;
    ctx.beginPath();
    ctx.moveTo(6.6, 0); ctx.lineTo(13.5, 1.8);
    ctx.moveTo(5.8, -1.6); ctx.lineTo(8.5, -4);
    ctx.moveTo(5.2, -1.8); ctx.lineTo(6.6, -4.6);
    ctx.stroke();

    // near wing
    ctx.fillStyle = 'rgba(175,184,194,0.5)';
    ctx.strokeStyle = 'rgba(50,50,50,0.55)';
    ctx.lineWidth = 0.55;
    ctx.beginPath();
    if (up) ctx.ellipse(-2.2, -7, 7, 2.2, -0.95, 0, TAU);
    else ctx.ellipse(-6.5, -2.2, 7.5, 2, 0.08, 0, TAU);
    ctx.fill(); ctx.stroke();
    ctx.restore();
  }

  function drawParticles() {
    for (let i = 0; i < parts.length; i++) {
      const p = parts[i];
      if (!p.on) continue;
      ctx.globalAlpha = clamp(p.life / p.max, 0, 1);
      if (p.red) {
        ctx.fillStyle = '#E0303A';
        ctx.beginPath(); ctx.arc(p.x, p.y, p.size, 0, TAU); ctx.fill();
      } else {
        ctx.fillStyle = '#3a3a3a';
        ctx.fillRect(p.x - p.size / 2, p.y - p.size / 2, p.size, p.size);
      }
    }
    ctx.globalAlpha = 1;
    ctx.font = "800 20px 'Baloo 2', sans-serif";
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let i = 0; i < pops.length; i++) {
      const p = pops[i];
      if (!p.on) continue;
      const f = p.t / 0.7;
      ctx.globalAlpha = 1 - f * f;
      ctx.fillStyle = '#8d8d8d';
      ctx.fillText('+1', p.x, p.y - 30 * (1 - (1 - f) * (1 - f)));
    }
    ctx.globalAlpha = 1;
  }

  function heartPath(x, y, s) {
    ctx.beginPath();
    ctx.moveTo(x, y + s * 0.35);
    ctx.bezierCurveTo(x, y, x - s * 0.5, y, x - s * 0.5, y + s * 0.3);
    ctx.bezierCurveTo(x - s * 0.5, y + s * 0.6, x - s * 0.15, y + s * 0.75, x, y + s * 0.95);
    ctx.bezierCurveTo(x + s * 0.15, y + s * 0.75, x + s * 0.5, y + s * 0.6, x + s * 0.5, y + s * 0.3);
    ctx.bezierCurveTo(x + s * 0.5, y, x, y, x, y + s * 0.35);
    ctx.closePath();
  }

  const hasLetterSpacing = 'letterSpacing' in CanvasRenderingContext2D.prototype;

  function drawHUD() {
    const cx = L.W / 2, top = L.safeT + 12;
    // score with bounce
    const b = G.scoreBounce > 0 ? Math.sin((1 - G.scoreBounce / 0.2) * Math.PI) * 0.25 : 0;
    ctx.save();
    ctx.translate(cx, top + 18);
    ctx.scale(1 + b, 1 + b);
    ctx.font = "800 34px 'Baloo 2', sans-serif";
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#1E2433';
    ctx.fillText(G.scoreText, 0, 2);
    ctx.restore();
    ctx.font = "700 11px 'Baloo 2', sans-serif";
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = G.beatBest ? '#E0482F' : 'rgba(30,36,51,0.6)';
    if (hasLetterSpacing) ctx.letterSpacing = '2.5px';
    ctx.fillText(G.bestText, cx + (hasLetterSpacing ? 1.25 : 0), top + 44);
    if (hasLetterSpacing) ctx.letterSpacing = '0px';

    // lives
    const hs = 17, hx0 = L.safeL + 22, hy = L.safeT + 18;
    ctx.lineWidth = 2;
    ctx.lineJoin = 'round';
    for (let i = 0; i < 3; i++) {
      const x = hx0 + i * 24;
      let sc = 1;
      if (i === G.lives && G.heartPop > 0) sc = 1 + Math.sin((G.heartPop / 0.35) * Math.PI) * 0.45;
      ctx.save();
      ctx.translate(x, hy + hs / 2);
      ctx.scale(sc, sc);
      heartPath(0, -hs / 2, hs);
      if (i < G.lives) { ctx.fillStyle = '#E0303A'; ctx.fill(); }
      else { ctx.fillStyle = 'rgba(30,36,51,0.08)'; ctx.fill(); }
      ctx.strokeStyle = '#1E2433';
      ctx.stroke();
      ctx.restore();
    }
  }

  // ------------------------------------------------------------------ main loop
  const FRAME_MS = 1000 / 60;
  let last = 0, lastRun = 0;
  function frame(now) {
    requestAnimationFrame(frame);
    if (needsResize) resize();
    const elapsed = now - last;
    if (elapsed < FRAME_MS - 2.5) return;           // cap at 60fps on high-refresh screens
    last = elapsed > 100 ? now : now - (elapsed % FRAME_MS);
    const dt = Math.min((now - lastRun) / 1000, 0.05);   // real time since the last simulated frame
    lastRun = now;
    if (G.paused) {
      if (G.dirty) { render(); G.dirty = false; }
      return;
    }
    update(dt);
    render();
  }

  // ------------------------------------------------------------------ screens
  function show(el) { el.classList.remove('hidden'); }
  function hide(el) { el.classList.add('hidden'); }

  function resetRound() {
    A.stopAll();
    M.alive = false;
    for (const p of parts) p.on = false;
    for (const s of stains) s.on = false;
    for (const p of pops) p.on = false;
    G.score = 0; G.lives = 3; G.kills = 0; G.beatBest = false;
    G.scoreText = '0'; G.bestText = 'BEST ' + G.best;
    G.spawnTimer = 0.7; G.overTimer = -1;
    G.cooldown = 0; G.beamT = -1; G.shake = 0; G.wince = 0; G.scoreBounce = 0; G.heartPop = 0;
    G.touchId = null; G.snapAim = true;
  }

  function startGame() {
    A.unlock();
    resetRound();
    G.mode = 'play';
    G.paused = false;
    hide(ui.menu); hide(ui.over); hide(ui.pause);
    show(ui.pauseBtn);
    document.body.classList.add('playing');
  }

  function pauseGame() {
    if (G.mode !== 'play' || G.paused) return;
    G.paused = true;
    G.dirty = true;
    G.touchId = null;
    A.suspend();                       // freezes buzz + voice exactly where they are
    show(ui.pause);
    document.body.classList.remove('playing');
  }

  function resumeGame() {
    if (!G.paused) return;
    G.paused = false;
    A.resume();
    hide(ui.pause);
    document.body.classList.add('playing');
    last = lastRun = performance.now();
  }

  function toMenu() {
    A.stopAll();
    G.paused = false;
    A.resume();
    resetRound();
    G.spawnTimer = -1;
    G.mode = 'menu';
    hide(ui.pause); hide(ui.over); hide(ui.pauseBtn);
    ui.menuBest.textContent = G.best;
    show(ui.menu);
    document.body.classList.remove('playing');
  }

  function showGameOver() {
    G.mode = 'over';
    A.stopBuzz(0.05);
    ui.finalScore.textContent = G.score;
    ui.finalBest.textContent = G.best;
    ui.newBestMsg.classList.toggle('hidden', !(G.beatBest && G.score > 0));
    hide(ui.pauseBtn);
    show(ui.over);
    document.body.classList.remove('playing');
  }

  function updateMuteBtn() { ui.muteBtn.textContent = A.muted ? '🔇 SOUND OFF' : '🔊 SOUND ON'; }

  // ------------------------------------------------------------------ character picker
  function buildCharRow() {
    const row = ui.charRow;
    row.textContent = '';
    for (const c of chars) row.appendChild(makeCard(c.id, c.name, c.img ? c.img.src : c.faceSrc));
    const cc = makeCard('custom', custom.faceSrc ? 'You' : 'Use my photo', custom.faceSrc);
    if (custom.faceSrc) {
      const e = document.createElement('span');
      e.className = 'edit'; e.textContent = '✎'; e.title = 'Change photo';
      e.addEventListener('click', (ev) => { ev.stopPropagation(); ui.fileInput.click(); });
      cc.appendChild(e);
    }
    row.appendChild(cc);
    markSelected();
  }
  function makeCard(id, name, src) {
    const b = document.createElement('button');
    b.className = 'card'; b.dataset.id = id;
    b.setAttribute('role', 'option');
    const ring = document.createElement('span'); ring.className = 'ring';
    if (src) { const img = document.createElement('img'); img.alt = ''; img.src = src; img.draggable = false; ring.appendChild(img); }
    else ring.textContent = '📷';
    const nm = document.createElement('span'); nm.className = 'name'; nm.textContent = name;
    b.appendChild(ring); b.appendChild(nm);
    b.addEventListener('click', () => {
      if (id === 'custom' && !custom.faceSrc) { ui.fileInput.click(); return; }
      selectChar(id);
    });
    return b;
  }
  function markSelected() {
    for (const el of ui.charRow.children) {
      const on = el.dataset.id === selectedId;
      el.classList.toggle('selected', on);
      el.setAttribute('aria-selected', on ? 'true' : 'false');
    }
  }
  function selectChar(id) {
    selectedId = id;
    store.set('ml_char', id);
    markSelected();
    buildFace();
  }

  // ------------------------------------------------------------------ photo crop
  const crop = { img: null, zoom: 1, ox: 0, oy: 0, base: 1, size: 280, ptrs: new Map(), pinchD: 0, pinchZ: 1 };
  const cctx = ui.cropCanvas.getContext('2d');

  function openCrop(img) {
    crop.img = img;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const cssSize = ui.cropCanvas.getBoundingClientRect().width || 280;
    crop.size = cssSize;
    ui.cropCanvas.width = Math.round(cssSize * dpr);
    ui.cropCanvas.height = Math.round(cssSize * dpr);
    cctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const R = crop.size * 0.4;
    crop.base = Math.max((R * 2) / img.naturalWidth, (R * 2) / img.naturalHeight);
    crop.zoom = 1; crop.ox = 0; crop.oy = 0;
    ui.cropZoom.value = '1';
    drawCrop();
  }
  function clampCrop() {
    const R = crop.size * 0.4, sc = crop.base * crop.zoom;
    const hw = (crop.img.naturalWidth * sc) / 2, hh = (crop.img.naturalHeight * sc) / 2;
    crop.ox = clamp(crop.ox, -(hw - R), hw - R);
    crop.oy = clamp(crop.oy, -(hh - R), hh - R);
  }
  function drawCrop() {
    if (!crop.img) return;
    clampCrop();
    const S = crop.size, R = S * 0.4, sc = crop.base * crop.zoom;
    const w = crop.img.naturalWidth * sc, h = crop.img.naturalHeight * sc;
    cctx.fillStyle = '#111';
    cctx.fillRect(0, 0, S, S);
    cctx.drawImage(crop.img, S / 2 + crop.ox - w / 2, S / 2 + crop.oy - h / 2, w, h);
    cctx.fillStyle = 'rgba(10,12,18,0.62)';
    cctx.beginPath();
    cctx.rect(0, 0, S, S);
    cctx.arc(S / 2, S / 2, R, 0, TAU, true);
    cctx.fill();
    cctx.strokeStyle = '#FFD21F';
    cctx.lineWidth = 2.5;
    cctx.beginPath(); cctx.arc(S / 2, S / 2, R, 0, TAU); cctx.stroke();
  }
  function saveCrop() {
    const out = makeCanvas(256, 256);
    const c = out.getContext('2d');
    const S = crop.size, R = S * 0.4, f = 256 / (R * 2), sc = crop.base * crop.zoom * f;
    const w = crop.img.naturalWidth * sc, h = crop.img.naturalHeight * sc;
    c.fillStyle = '#fff'; c.fillRect(0, 0, 256, 256);
    c.drawImage(crop.img, 128 + crop.ox * f - w / 2, 128 + crop.oy * f - h / 2, w, h);
    let url = out.toDataURL('image/jpeg', 0.88);
    if (!store.set(CUSTOM_KEY, url)) {
      url = out.toDataURL('image/jpeg', 0.6);
      if (!store.set(CUSTOM_KEY, url)) console.warn('[machar] could not save photo (storage full)');
    }
    custom.faceSrc = url;
    loadImage(url).then((img) => {
      custom.img = img;
      buildCharRow();
      selectChar('custom');
    });
    closeCrop();
  }
  function closeCrop() { crop.img = null; crop.ptrs.clear(); hide(ui.crop); }

  ui.fileInput.addEventListener('change', () => {
    const file = ui.fileInput.files && ui.fileInput.files[0];
    ui.fileInput.value = '';
    if (!file) return;
    const url = URL.createObjectURL(file);
    loadImage(url).then((img) => {
      URL.revokeObjectURL(url);
      if (!img) { console.warn('[machar] unsupported image'); return; }
      show(ui.crop);
      openCrop(img);
    });
  });
  ui.cropCanvas.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    ui.cropCanvas.setPointerCapture(e.pointerId);
    crop.ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (crop.ptrs.size === 2) {
      const [a, b] = [...crop.ptrs.values()];
      crop.pinchD = Math.hypot(a.x - b.x, a.y - b.y) || 1;
      crop.pinchZ = crop.zoom;
    }
  });
  ui.cropCanvas.addEventListener('pointermove', (e) => {
    const p = crop.ptrs.get(e.pointerId);
    if (!p || !crop.img) return;
    if (crop.ptrs.size === 1) {
      crop.ox += e.clientX - p.x; crop.oy += e.clientY - p.y;
    }
    p.x = e.clientX; p.y = e.clientY;
    if (crop.ptrs.size === 2) {
      const [a, b] = [...crop.ptrs.values()];
      crop.zoom = clamp(crop.pinchZ * (Math.hypot(a.x - b.x, a.y - b.y) / crop.pinchD), 1, 4);
      ui.cropZoom.value = String(crop.zoom);
    }
    drawCrop();
  });
  const cropUp = (e) => { crop.ptrs.delete(e.pointerId); };
  ui.cropCanvas.addEventListener('pointerup', cropUp);
  ui.cropCanvas.addEventListener('pointercancel', cropUp);
  ui.cropCanvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    crop.zoom = clamp(crop.zoom * Math.exp(-e.deltaY * 0.0015), 1, 4);
    ui.cropZoom.value = String(crop.zoom);
    drawCrop();
  }, { passive: false });
  ui.cropZoom.addEventListener('input', () => { crop.zoom = parseFloat(ui.cropZoom.value) || 1; drawCrop(); });
  ui.cropSave.addEventListener('click', saveCrop);
  ui.cropCancel.addEventListener('click', closeCrop);

  // ------------------------------------------------------------------ input
  function setPointer(e) {
    G.px = e.clientX; G.py = e.clientY;
  }
  canvas.addEventListener('pointerdown', (e) => {
    A.unlock();
    if (G.mode !== 'play' || G.paused) return;
    e.preventDefault();
    setPointer(e);
    if (e.pointerType === 'mouse') {
      if (e.button === 0) fire();
    } else {
      G.touchId = e.pointerId;
      G.snapAim = true;
      try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    }
  });
  canvas.addEventListener('pointermove', (e) => {
    if (e.pointerType === 'mouse' || e.pointerId === G.touchId) setPointer(e);
  });
  canvas.addEventListener('pointerup', (e) => {
    if (e.pointerId !== G.touchId) return;
    G.touchId = null;
    setPointer(e);
    fire();                            // release (or quick tap) fires
  });
  canvas.addEventListener('pointercancel', (e) => { if (e.pointerId === G.touchId) G.touchId = null; });
  document.addEventListener('contextmenu', (e) => e.preventDefault());
  document.addEventListener('gesturestart', (e) => e.preventDefault());
  document.addEventListener('dblclick', (e) => e.preventDefault());

  const unlockOnce = () => A.unlock();
  document.addEventListener('pointerdown', unlockOnce, true);
  document.addEventListener('touchend', unlockOnce, true);
  document.addEventListener('keydown', unlockOnce, true);

  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' || e.key === 'p' || e.key === 'P') {
      if (G.mode !== 'play') return;
      e.preventDefault();
      if (G.paused) resumeGame(); else pauseGame();
    }
  });
  document.addEventListener('visibilitychange', () => { if (document.hidden) pauseGame(); });
  window.addEventListener('pagehide', () => pauseGame());

  const onResize = () => { needsResize = true; };
  window.addEventListener('resize', onResize);
  window.addEventListener('orientationchange', onResize);
  if (window.visualViewport) window.visualViewport.addEventListener('resize', onResize);

  ui.playBtn.addEventListener('click', startGame);
  ui.againBtn.addEventListener('click', startGame);
  ui.resumeBtn.addEventListener('click', resumeGame);
  ui.pauseBtn.addEventListener('click', pauseGame);
  ui.muteBtn.addEventListener('click', () => { A.setMuted(!A.muted); updateMuteBtn(); });
  document.querySelectorAll('[data-act="menu"]').forEach((b) => b.addEventListener('click', toMenu));

  // ------------------------------------------------------------------ boot
  async function boot() {
    A.init();
    updateMuteBtn();
    ui.menuBest.textContent = G.best;
    G.bestText = 'BEST ' + G.best;
    buildCharRow();
    requestAnimationFrame(frame);

    const jobs = [];
    const buzzList = window.MACHAR_BUZZ_SOUNDS || ['assets/sounds/mosquito.mp3'];
    jobs.push(...buzzList.map((u) => A.load(u).then((b) => { if (b) A.buf.buzz.push(b); })));
    jobs.push(A.load('assets/sounds/pew.wav').then((b) => { A.buf.pew = b; }));
    jobs.push(A.load('assets/sounds/ouch.wav').then((b) => { A.buf.ouch = b; }));
    jobs.push(A.load(window.MACHAR_DEFAULT_VOICE || 'assets/sounds/default-voice.wav').then((b) => { defaultVoice = b; }));
    for (const c of chars) {
      jobs.push(loadImage(c.faceSrc).then((img) => { c.img = img; if (c.id === selectedId) buildFace(); }));
      jobs.push(A.load(c.voiceSrc).then((b) => { c.voice = b; }));
    }
    if (custom.faceSrc) {
      jobs.push(loadImage(custom.faceSrc).then((img) => {
        custom.img = img;
        if (!img) { custom.faceSrc = null; buildCharRow(); }
        if (selectedId === 'custom') buildFace();
      }));
    }
    if (document.fonts && document.fonts.load) {
      jobs.push(document.fonts.load("800 34px 'Baloo 2'").catch(() => {}));
    }
    const timeout = new Promise((r) => setTimeout(r, 8000));
    await Promise.race([Promise.all(jobs), timeout]);
    if (!allChars().some((c) => c.id === selectedId)) selectChar(chars.length ? chars[0].id : 'custom');
    buildFace();
    ui.playBtn.disabled = false;
    ui.playBtn.textContent = 'PLAY';
  }

  // test / debugging hook
  window.MacharDebug = { G, M, L, A, chars, custom, fire, pauseGame, resumeGame, toMenu };

  boot();
})();
