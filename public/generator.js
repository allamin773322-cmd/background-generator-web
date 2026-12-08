/**
 * Background Generator — procedural canvas generator (offline, no images).
 * Every design is drawn from a random seed, so the same seed always
 * renders the same design at any size (thumbnail or full export).
 * No external images are used: only canvas gradients, shapes and noise.
 *
 * Size rules (unique random export size per design):
 *   1:1  5000-5500 px, width/height slightly unequal (+/-70px, never equal)
 *   16:9 6000-6500 x 3000-3500
 *   9:16 3000-3500 x 6000-6500
 *   4:5  4400-4880 x 5500-6100
 *   3:2  6000-6500 x 4000-4400
 *   2:3  4000-4400 x 6000-6500
 * A local used-size registry prevents two designs in local history from
 * sharing the same W x H. This is LOCAL uniqueness only — global
 * cross-user uniqueness is only guaranteed after a successful server
 * sync (see sync.js).
 */
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.BGGenerator = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
  'use strict';

  var SIZE_RANGES = {
    '1:1':  { wMin: 5000, wMax: 5500, hMin: 5000, hMax: 5500, nearSquare: true },
    '16:9': { wMin: 6000, wMax: 6500, hMin: 3000, hMax: 3500 },
    '9:16': { wMin: 3000, wMax: 3500, hMin: 6000, hMax: 6500 },
    '4:5':  { wMin: 4400, wMax: 4880, hMin: 5500, hMax: 6100 },
    '3:2':  { wMin: 6000, wMax: 6500, hMin: 4000, hMax: 4400 },
    '2:3':  { wMin: 4000, wMax: 4400, hMin: 6000, hMax: 6500 },
  };

  // ---- seeded random -------------------------------------------------
  function hashString(str) {
    var h = 2166136261;
    for (var i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }

  function mulberry32(seed) {
    var a = seed >>> 0;
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function randomSeed() {
    var chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
    var s = '';
    for (var i = 0; i < 10; i++) s += chars[Math.floor(Math.random() * chars.length)];
    return 'BG-' + Date.now().toString(36) + '-' + s;
  }

  function pick(arr, rng) { return arr[Math.floor(rng() * arr.length)]; }
  function range(rng, min, max) { return min + rng() * (max - min); }
  function rangeInt(rng, min, max) { return Math.floor(min + rng() * (max - min + 1)); }

  // ---- palettes (colour-contrast matched) ----------------------------
  var PALETTES = [
    { name: 'Violet Blue', colors: ['#6d28d9', '#2563eb', '#06b6d4', '#a78bfa'] },
    { name: 'Sunset', colors: ['#f97316', '#ef4444', '#f59e0b', '#7c2d12'] },
    { name: 'Ocean', colors: ['#0ea5e9', '#0369a1', '#22d3ee', '#0f766e'] },
    { name: 'Forest', colors: ['#166534', '#22c55e', '#84cc16', '#14532d'] },
    { name: 'Rose Gold', colors: ['#e11d48', '#f59e0b', '#fda4af', '#881337'] },
    { name: 'Midnight', colors: ['#0f172a', '#1e3a8a', '#7c3aed', '#38bdf8'] },
    { name: 'Pastel', colors: ['#fbcfe8', '#bfdbfe', '#fef3c7', '#bbf7d0'] },
    { name: 'Neon Night', colors: ['#d946ef', '#22d3ee', '#a3e635', '#111827'] },
    { name: 'Gold Luxury', colors: ['#78350f', '#f59e0b', '#fde68a', '#111827'] },
    { name: 'Mono', colors: ['#111827', '#6b7280', '#e5e7eb', '#ffffff'] },
    { name: 'Coral', colors: ['#fb7185', '#f97316', '#fde68a', '#9f1239'] },
    { name: 'Aurora', colors: ['#059669', '#34d399', '#0ea5e9', '#312e81'] },
  ];

  // ---- unique size ---------------------------------------------------
  function pickUniqueSize(ratio, usedSet) {
    var r = SIZE_RANGES[ratio] || SIZE_RANGES['1:1'];
    var rng = Math.random;
    for (var attempt = 0; attempt < 200; attempt++) {
      var w, h;
      if (r.nearSquare) {
        h = rangeInt(rng, r.hMin, r.hMax);
        var delta = rangeInt(rng, 10, 70) * (rng() < 0.5 ? -1 : 1);
        w = h + delta;
        if (w < r.wMin) w = h + Math.abs(delta);
        if (w > r.wMax) w = h - Math.abs(delta);
        if (w === h) w = h + 10;
      } else {
        w = rangeInt(rng, r.wMin, r.wMax);
        h = rangeInt(rng, r.hMin, r.hMax);
      }
      var key = w + 'x' + h;
      if (!usedSet || !usedSet.has(key)) {
        if (usedSet) usedSet.add(key);
        return { width: w, height: h };
      }
    }
    // Extremely unlikely fallback: force a fresh size outside the registry.
    var w2 = rangeInt(rng, r.wMin, r.wMax);
    var h2 = rangeInt(rng, r.hMin, r.hMax);
    if (r.nearSquare && w2 === h2) w2 += 10;
    if (usedSet) usedSet.add(w2 + 'x' + h2);
    return { width: w2, height: h2 };
  }

  // ---- engine selection ----------------------------------------------
  var ENGINE_BY_GROUP = {
    A: 'meshGradient', B: 'linearGradient', C: 'textureNoise',
    D: 'geometricPattern', E: 'meshGradient', F: 'natureSky',
    G: 'linearGradient', H: 'luxuryGold', I: 'radialGradient',
    J: 'bokeh', K: 'linearGradient', L: 'wave',
    M: 'radialGradient', N: 'wave', O: 'textureNoise',
    P: 'spaceStars', Q: 'wave', R: 'dotsGrid',
    S: 'techNetwork', T: 'geometricPattern',
  };

  function engineFor(category) {
    if (!category) return 'linearGradient';
    var base = ENGINE_BY_GROUP[category.group] || 'linearGradient';
    // Vary within the group so the same group does not always look alike.
    var variants = {
      meshGradient: ['meshGradient', 'wave', 'radialGradient'],
      linearGradient: ['linearGradient', 'radialGradient', 'wave'],
      wave: ['wave', 'linearGradient', 'bokeh'],
      textureNoise: ['textureNoise', 'dotsGrid', 'geometricPattern'],
    };
    var list = variants[base] || [base];
    var rng = mulberry32(hashString(category.name || 'x'));
    return list[Math.floor(rng() * list.length)];
  }

  // ---- drawing helpers ------------------------------------------------
  function fillBase(ctx, w, h, palette, rng) {
    var g = ctx.createLinearGradient(0, 0, w, h);
    g.addColorStop(0, palette.colors[0]);
    g.addColorStop(0.55, palette.colors[1]);
    g.addColorStop(1, palette.colors[2] || palette.colors[0]);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
  }

  function blob(ctx, x, y, r, color, alpha) {
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // 12 style engines. All coordinates are relative to w/h, so a design
  // renders identically at thumbnail size and at full export size.
  var ENGINES = {
    linearGradient: function (ctx, w, h, p, rng) {
      var angle = rng() * Math.PI;
      var x1 = w / 2 - Math.cos(angle) * w / 2, y1 = h / 2 - Math.sin(angle) * h / 2;
      var x2 = w / 2 + Math.cos(angle) * w / 2, y2 = h / 2 + Math.sin(angle) * h / 2;
      var g = ctx.createLinearGradient(x1, y1, x2, y2);
      g.addColorStop(0, p.colors[0]); g.addColorStop(0.5, p.colors[1]);
      g.addColorStop(1, p.colors[3] || p.colors[2]);
      ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
      ctx.globalAlpha = 0.25; ctx.fillStyle = '#ffffff';
      for (var i = 0; i < 3; i++) {
        ctx.beginPath();
        ctx.ellipse(rng() * w, rng() * h, w * range(rng, 0.15, 0.4), h * range(rng, 0.05, 0.15), rng() * 3, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    },
    radialGradient: function (ctx, w, h, p, rng) {
      fillBase(ctx, w, h, p, rng);
      var cx = w * range(rng, 0.2, 0.8), cy = h * range(rng, 0.2, 0.8);
      var g = ctx.createRadialGradient(cx, cy, 0, cx, cy, Math.max(w, h) * range(rng, 0.4, 0.8));
      g.addColorStop(0, p.colors[3] || '#ffffff');
      g.addColorStop(0.4, p.colors[1]);
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = 'rgba(255,255,255,0.35)'; ctx.lineWidth = Math.max(2, w * 0.002);
      for (var i = 0; i < 4; i++) {
        ctx.beginPath();
        ctx.arc(cx, cy, (i + 1) * Math.max(w, h) * 0.12, 0, Math.PI * 2);
        ctx.stroke();
      }
    },
    meshGradient: function (ctx, w, h, p, rng) {
      ctx.fillStyle = p.colors[0]; ctx.fillRect(0, 0, w, h);
      var n = 7;
      for (var i = 0; i < n; i++) {
        var x = rng() * w, y = rng() * h, r = Math.max(w, h) * range(rng, 0.25, 0.55);
        var g = ctx.createRadialGradient(x, y, 0, x, y, r);
        var c = pick(p.colors, rng);
        g.addColorStop(0, c); g.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.globalAlpha = range(rng, 0.5, 0.85);
        ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
      }
      ctx.globalAlpha = 1;
    },
    wave: function (ctx, w, h, p, rng) {
      fillBase(ctx, w, h, p, rng);
      var layers = 4;
      for (var l = 0; l < layers; l++) {
        ctx.fillStyle = p.colors[l % p.colors.length];
        ctx.globalAlpha = 0.55 - l * 0.08;
        ctx.beginPath();
        ctx.moveTo(0, h);
        var baseY = h * (0.25 + l * 0.18);
        var amp = h * range(rng, 0.05, 0.12);
        var freq = range(rng, 1.5, 3.5);
        for (var x = 0; x <= w; x += w / 60) {
          ctx.lineTo(x, baseY + Math.sin((x / w) * Math.PI * freq + l) * amp);
        }
        ctx.lineTo(w, h); ctx.closePath(); ctx.fill();
      }
      ctx.globalAlpha = 1;
    },
    geometricPattern: function (ctx, w, h, p, rng) {
      ctx.fillStyle = p.colors[0]; ctx.fillRect(0, 0, w, h);
      var cell = Math.max(w, h) / range(rng, 8, 14);
      for (var y = 0; y < h + cell; y += cell) {
        for (var x = 0; x < w + cell; x += cell) {
          var shape = Math.floor(rng() * 4);
          ctx.fillStyle = pick(p.colors, rng);
          ctx.globalAlpha = range(rng, 0.5, 0.95);
          if (shape === 0) { ctx.beginPath(); ctx.arc(x + cell / 2, y + cell / 2, cell * 0.32, 0, Math.PI * 2); ctx.fill(); }
          else if (shape === 1) { ctx.save(); ctx.translate(x + cell / 2, y + cell / 2); ctx.rotate(Math.PI / 4); ctx.fillRect(-cell * 0.28, -cell * 0.28, cell * 0.56, cell * 0.56); ctx.restore(); }
          else if (shape === 2) { ctx.beginPath(); ctx.moveTo(x + cell / 2, y + cell * 0.15); ctx.lineTo(x + cell * 0.85, y + cell * 0.85); ctx.lineTo(x + cell * 0.15, y + cell * 0.85); ctx.closePath(); ctx.fill(); }
          else { ctx.fillRect(x + cell * 0.2, y + cell * 0.2, cell * 0.6, cell * 0.6); }
        }
      }
      ctx.globalAlpha = 1;
    },
    dotsGrid: function (ctx, w, h, p, rng) {
      fillBase(ctx, w, h, p, rng);
      var step = Math.max(w, h) / range(rng, 14, 22);
      ctx.fillStyle = 'rgba(255,255,255,0.85)';
      for (var y = step / 2; y < h; y += step) {
        for (var x = step / 2; x < w; x += step) {
          var r = step * range(rng, 0.08, 0.22);
          ctx.globalAlpha = range(rng, 0.3, 0.9);
          ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
        }
      }
      ctx.globalAlpha = 1;
      ctx.strokeStyle = 'rgba(255,255,255,0.25)'; ctx.lineWidth = Math.max(1, w * 0.001);
      ctx.strokeRect(step, step, w - step * 2, h - step * 2);
    },
    textureNoise: function (ctx, w, h, p, rng) {
      ctx.fillStyle = p.colors[1]; ctx.fillRect(0, 0, w, h);
      // Grain: thousands of tiny speckles, seeded so it is reproducible.
      var dots = Math.floor((w * h) / 900);
      for (var i = 0; i < dots; i++) {
        ctx.globalAlpha = range(rng, 0.05, 0.22);
        ctx.fillStyle = rng() < 0.5 ? '#000000' : '#ffffff';
        var s = range(rng, 1, Math.max(2, w * 0.002));
        ctx.fillRect(rng() * w, rng() * h, s, s);
      }
      ctx.globalAlpha = 1;
      // A few soft brush strokes over the grain.
      ctx.lineCap = 'round';
      for (var j = 0; j < 8; j++) {
        ctx.strokeStyle = pick(p.colors, rng);
        ctx.globalAlpha = range(rng, 0.2, 0.45);
        ctx.lineWidth = h * range(rng, 0.02, 0.06);
        ctx.beginPath();
        var x0 = rng() * w, y0 = rng() * h;
        ctx.moveTo(x0, y0);
        ctx.bezierCurveTo(x0 + w * 0.2, y0 + h * range(rng, -0.1, 0.1), x0 + w * 0.4, y0 + h * range(rng, -0.1, 0.1), x0 + w * range(rng, 0.3, 0.7), y0 + h * range(rng, -0.15, 0.15));
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
    },
    natureSky: function (ctx, w, h, p, rng) {
      var g = ctx.createLinearGradient(0, 0, 0, h);
      g.addColorStop(0, p.colors[1]); g.addColorStop(0.55, p.colors[0]); g.addColorStop(1, p.colors[2]);
      ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
      // Sun / moon.
      blob(ctx, w * range(rng, 0.6, 0.85), h * range(rng, 0.15, 0.3), Math.max(w, h) * 0.09, '#ffffff', 0.9);
      blob(ctx, w * range(rng, 0.6, 0.85), h * range(rng, 0.15, 0.3), Math.max(w, h) * 0.16, '#ffffff', 0.15);
      // Clouds.
      for (var i = 0; i < 6; i++) {
        blob(ctx, rng() * w, h * range(rng, 0.1, 0.45), w * range(rng, 0.06, 0.14), '#ffffff', range(rng, 0.25, 0.5));
      }
      // Hills / mountains silhouette.
      ctx.fillStyle = 'rgba(0,0,0,0.35)';
      ctx.beginPath(); ctx.moveTo(0, h);
      for (var x = 0; x <= w; x += w / 12) ctx.lineTo(x, h * (0.62 + rng() * 0.2));
      ctx.lineTo(w, h); ctx.closePath(); ctx.fill();
      ctx.fillStyle = 'rgba(0,0,0,0.45)';
      ctx.beginPath(); ctx.moveTo(0, h);
      for (var x2 = 0; x2 <= w; x2 += w / 10) ctx.lineTo(x2, h * (0.78 + rng() * 0.12));
      ctx.lineTo(w, h); ctx.closePath(); ctx.fill();
    },
    luxuryGold: function (ctx, w, h, p, rng) {
      ctx.fillStyle = '#111827'; ctx.fillRect(0, 0, w, h);
      var g = ctx.createLinearGradient(0, 0, w, h);
      g.addColorStop(0, '#78350f'); g.addColorStop(0.5, '#b45309');
      g.addColorStop(0.55, '#fde68a'); g.addColorStop(0.6, '#f59e0b');
      g.addColorStop(1, '#111827');
      ctx.globalAlpha = 0.9; ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
      ctx.globalAlpha = 1;
      // Gold dust.
      for (var i = 0; i < 120; i++) {
        blob(ctx, rng() * w, rng() * h, range(rng, 1, Math.max(2, w * 0.004)), '#fde68a', range(rng, 0.3, 0.9));
      }
      ctx.strokeStyle = 'rgba(253,230,138,0.8)'; ctx.lineWidth = Math.max(2, w * 0.002);
      ctx.strokeRect(w * 0.04, h * 0.04, w * 0.92, h * 0.92);
      ctx.strokeStyle = 'rgba(253,230,138,0.35)';
      ctx.strokeRect(w * 0.06, h * 0.06, w * 0.88, h * 0.88);
    },
    bokeh: function (ctx, w, h, p, rng) {
      ctx.fillStyle = p.colors[3] || '#111827'; ctx.fillRect(0, 0, w, h);
      var g = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, Math.max(w, h) * 0.7);
      g.addColorStop(0, p.colors[0]); g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
      for (var i = 0; i < 45; i++) {
        var x = rng() * w, y = rng() * h, r = Math.max(w, h) * range(rng, 0.02, 0.1);
        ctx.globalAlpha = range(rng, 0.15, 0.6);
        ctx.fillStyle = pick(p.colors, rng);
        ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
        ctx.globalAlpha = range(rng, 0.3, 0.8);
        ctx.strokeStyle = 'rgba(255,255,255,0.7)'; ctx.lineWidth = Math.max(1, r * 0.08);
        ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.stroke();
      }
      ctx.globalAlpha = 1;
    },
    spaceStars: function (ctx, w, h, p, rng) {
      ctx.fillStyle = '#050510'; ctx.fillRect(0, 0, w, h);
      var g = ctx.createRadialGradient(w * 0.7, h * 0.3, 0, w * 0.7, h * 0.3, Math.max(w, h) * 0.6);
      g.addColorStop(0, p.colors[0]); g.addColorStop(0.5, p.colors[1]); g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.globalAlpha = 0.7; ctx.fillStyle = g; ctx.fillRect(0, 0, w, h); ctx.globalAlpha = 1;
      // Planet.
      var px = w * range(rng, 0.55, 0.8), py = h * range(rng, 0.2, 0.4), pr = Math.max(w, h) * range(rng, 0.08, 0.14);
      var pg = ctx.createRadialGradient(px - pr * 0.3, py - pr * 0.3, pr * 0.1, px, py, pr);
      pg.addColorStop(0, '#fde68a'); pg.addColorStop(0.5, p.colors[1]); pg.addColorStop(1, '#1e1b4b');
      ctx.fillStyle = pg; ctx.beginPath(); ctx.arc(px, py, pr, 0, Math.PI * 2); ctx.fill();
      // Stars.
      for (var i = 0; i < 260; i++) {
        ctx.globalAlpha = range(rng, 0.3, 1);
        ctx.fillStyle = rng() < 0.85 ? '#ffffff' : pick(p.colors, rng);
        var s = range(rng, 0.5, Math.max(1.5, w * 0.002));
        ctx.fillRect(rng() * w, rng() * h, s, s);
      }
      ctx.globalAlpha = 1;
    },
    techNetwork: function (ctx, w, h, p, rng) {
      ctx.fillStyle = '#0b1220'; ctx.fillRect(0, 0, w, h);
      var nodes = [];
      var n = 28;
      for (var i = 0; i < n; i++) nodes.push({ x: rng() * w, y: rng() * h });
      ctx.strokeStyle = 'rgba(56,189,248,0.35)'; ctx.lineWidth = Math.max(1, w * 0.001);
      for (var a = 0; a < n; a++) {
        for (var b = a + 1; b < n; b++) {
          var dx = nodes[a].x - nodes[b].x, dy = nodes[a].y - nodes[b].y;
          if (Math.sqrt(dx * dx + dy * dy) < Math.max(w, h) * 0.22) {
            ctx.beginPath(); ctx.moveTo(nodes[a].x, nodes[a].y); ctx.lineTo(nodes[b].x, nodes[b].y); ctx.stroke();
          }
        }
      }
      nodes.forEach(function (nd) {
        blob(ctx, nd.x, nd.y, Math.max(2, w * 0.004), rng() < 0.3 ? p.colors[0] : '#38bdf8', 0.95);
      });
      ctx.strokeStyle = 'rgba(56,189,248,0.5)';
      ctx.strokeRect(w * 0.03, h * 0.03, w * 0.94, h * 0.94);
    },
  };

  // ---- public API ----------------------------------------------------
  function drawDesign(canvas, design) {
    var ctx = canvas.getContext('2d');
    var w = canvas.width, h = canvas.height;
    var rng = mulberry32(hashString(design.seed + '|' + design.category.id));
    var palette = PALETTES[design.paletteIndex % PALETTES.length];
    var engine = ENGINES[design.engine] || ENGINES.linearGradient;
    ctx.save();
    ctx.clearRect(0, 0, w, h);
    engine(ctx, w, h, palette, rng);
    ctx.restore();
    return canvas;
  }

  function createDesign(category, ratio, usedSet) {
    var seed = randomSeed();
    var size = pickUniqueSize(ratio, usedSet);
    var rng = mulberry32(hashString(seed));
    return {
      seed: seed,
      categoryId: category.id,
      category: { id: category.id, group: category.group, name: category.name },
      ratio: ratio,
      width: size.width,
      height: size.height,
      engine: engineFor(category),
      paletteIndex: Math.floor(rng() * PALETTES.length),
      createdAt: new Date().toISOString(),
    };
  }

  return {
    SIZE_RANGES: SIZE_RANGES,
    PALETTES: PALETTES,
    ENGINES: Object.keys(ENGINES),
    randomSeed: randomSeed,
    pickUniqueSize: pickUniqueSize,
    engineFor: engineFor,
    drawDesign: drawDesign,
    createDesign: createDesign,
  };
});
