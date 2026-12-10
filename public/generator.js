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
 *
 * Diversity model — a design's look = primary x secondary x palette
 *   x detail x overlay x layout:
 *   - primary: picked PER DESIGN from the category group's 3-6 related
 *     engines, with the group's signature (home) engine dominant
 *     (~72%) so a category reads as itself at a glance; a variant is
 *     never another group's signature engine, so a design can never
 *     be drawn with another category's home engine as its primary;
 *   - secondary: on ~50% of designs, a compatible accent engine layered
 *     over the primary in one of 3 blend modes — wash (full frame, low
 *     alpha), zone (clipped to one region), texture (light grain layer);
 *     the other ~50% stay single-engine. Secondaries blocked for the
 *     group (e.g. no neon in Luxury) are filtered out;
 *   - palette: 88 colour-contrast-matched palettes (12 handmade + 60
 *     from colour harmony + 16 from 2026 trend research). Each
 *     category owns its OWN 4-6 palette subset of its group's
 *     family (strided, so neighbouring categories get a different
 *     top palette): ~80% of picks come from the own subset with the
 *     top palette weighted, ~10% from the rest of the group family,
 *     ~10% from a small shared pool, so each category has its own
 *     colour character while every palette stays reachable overall;
 *   - detail: 0.6 / 1 / 1.6 — how dense the engine draws;
 *   - overlay: 6 finishing layers (none, vignette, beam, circles,
 *     grain, soft vignette) — overlay 5 used to draw a hard double
 *     frame; since Dec 2026 v2 it is a neutral dark fade only, and
 *     no overlay ever paints a coloured border or a rectangle.
 *     Overlays that do not fit a group are excluded (e.g. no bokeh
 *     circles or light beam on Luxury/Minimalist);
 *   - frame: a thin crisp single-stroke frame line in a
 *     palette-harmonious colour on ~30% of non-deco designs, plus a
 *     gold frame line built into the deco/gold engines — the border
 *     as an intentional design element (Dec 2026 v4), never a wide
 *     coloured band and never a soft vignette fade;
 *   - layout: 6 composition layouts (center, corner, diagonal, band,
 *     frame, split) — a soft palette wash quiets the copy-space zones
 *     (always faded, never a hard edge) and 2-4 soft accent blobs mark
 *     the focal point; each category favours its own rotated layout
 *     ~55% of the time (rotated per category through the group's
 *     allowed layouts), and layouts that do not fit a group are
 *     excluded. Each category also has a preferred overlay drawn
 *     ~40% of the time.
 * Look space per category: on the order of 10^5 distinct combinations,
 * so in a batch of 500 nearly every design looks different — while
 * different categories now look different from each other too
 * (per-category identity, Dec 2026: own palette subset, rotated
 * variant order, rotated favoured layout and preferred overlay).
 *
 * Quality pass (Dec 2026): gradient engines (mesh/linear/radial/
 * watercolour/aurora) were reading as soft blurry blobs with no focal
 * point. They now build distinct colour zones with held colour cores,
 * a dark ground for real contrast, a solid focal orb/ring with a
 * defined edge, and fine grain to kill banding; layouts quiet the
 * copy-space zones harder (wash holds ~0.55 alpha mid-zone) and mark
 * the focal point with a solid core dot + ring.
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
  // 12 hand-made palettes + 60 generated from colour harmony
  // (12 base hues x 5 templates: analogous, complementary, triadic,
  // split-complementary, monochrome) = 72 palettes in total.
  // Every combination keeps contrast: a dark anchor, a mid tone,
  // a bright tone and a light/accent tone.
  function hslToHex(h, s, l) {
    h = ((h % 360) + 360) % 360; s /= 100; l /= 100;
    var c = (1 - Math.abs(2 * l - 1)) * s;
    var x = c * (1 - Math.abs(((h / 60) % 2) - 1));
    var m = l - c / 2, r = 0, g = 0, b = 0;
    if (h < 60) { r = c; g = x; } else if (h < 120) { r = x; g = c; }
    else if (h < 180) { g = c; b = x; } else if (h < 240) { g = x; b = c; }
    else if (h < 300) { r = x; b = c; } else { r = c; b = x; }
    function hx(v) { var n = Math.round((v + m) * 255); return ('0' + n.toString(16)).slice(-2); }
    return '#' + hx(r) + hx(g) + hx(b);
  }
  function harmonyPalettes() {
    var out = [];
    var hues = [0, 30, 60, 90, 120, 150, 180, 210, 240, 270, 300, 330];
    // Each template: 4 [hueShift, saturation, lightness] slots.
    var templates = [
      { name: 'Analogous', slots: [[0, 75, 55], [30, 70, 60], [60, 65, 50], [0, 60, 20]] },
      { name: 'Complementary', slots: [[0, 75, 55], [180, 70, 55], [30, 60, 70], [0, 50, 15]] },
      { name: 'Triadic', slots: [[0, 70, 55], [120, 70, 55], [240, 70, 60], [0, 40, 90]] },
      { name: 'Split', slots: [[0, 75, 50], [150, 65, 55], [210, 65, 60], [30, 50, 85]] },
      { name: 'Monochrome', slots: [[0, 70, 20], [0, 65, 40], [0, 60, 60], [0, 55, 85]] },
    ];
    hues.forEach(function (H) {
      templates.forEach(function (t) {
        out.push({
          name: 'Hue ' + H + ' ' + t.name,
          colors: t.slots.map(function (s) { return hslToHex(H + s[0], s[1], s[2]); }),
        });
      });
    });
    return out;
  }
  // 16 palettes from the 2025-2026 top-selling-style research
  // (Adobe 2026 Creative Trends, Shutterstock contributor briefs,
  // Pantone/WGSN 2026 colours: Cloud Dancer, Transformative Teal,
  // cocoa/clay/sand, deep green/sage, electric violet/fuchsia,
  // damson, amber/butter, tinted black, aero, chrome, pastels).
  // Added Dec 2026; total palette count is now 88.
  var TREND2026_PALETTES = [
    { name: 'Cloud Dancer 2026', colors: ['#F0EEE9', '#0F5C63', '#E8A838', '#3E1F3C'] },
    { name: 'Transformative Teal', colors: ['#0F5C63', '#5FD4E8', '#2563EB', '#E7DCCF'] },
    { name: 'Cocoa Clay Sand', colors: ['#5C4033', '#B5836A', '#E7DCCF', '#CB6042'] },
    { name: 'Deep Botanical', colors: ['#123524', '#8FA98F', '#E7DCCF', '#E8A838'] },
    { name: 'Electric Violet', colors: ['#7C3AED', '#E11D74', '#0B0F1A', '#C9A86A'] },
    { name: 'Damson Gold', colors: ['#3E1F3C', '#D4AF37', '#F0CD78', '#E7DCCF'] },
    { name: 'Solar Amber', colors: ['#E8A838', '#FDE68A', '#5C4033', '#F0EEE9'] },
    { name: 'Tinted Black Neon', colors: ['#0B0F1A', '#7B2CFF', '#00E5FF', '#F9A8D4'] },
    { name: 'Aero Blue', colors: ['#5FD4E8', '#2563EB', '#0F5C63', '#F0EEE9'] },
    { name: 'Aurora Mesh', colors: ['#1E1B4B', '#8B5CF6', '#06B6D4', '#F9A8D4'] },
    { name: 'Digital Pastel', colors: ['#F7C6DA', '#C9D8FF', '#3B4A6B', '#F5C451'] },
    { name: 'Chrome Silver', colors: ['#F4F6FA', '#9AA3B2', '#1E2228', '#5FD4E8'] },
    { name: 'Terracotta Heritage', colors: ['#CB6042', '#3E1F3C', '#D4AF37', '#F0EEE9'] },
    { name: 'Sage Minimal', colors: ['#8FA98F', '#E7DCCF', '#123524', '#F5C451'] },
    { name: 'Blue Hour', colors: ['#0F5C63', '#2563EB', '#5FD4E8', '#F5E6C8'] },
    { name: 'Warm Earth', colors: ['#E7DCCF', '#B5836A', '#5C4033', '#8FA98F'] },
  ];
  var PALETTES = [
    { name: 'Violet Blue', colors: ['#2e1065', '#2563eb', '#06b6d4', '#a78bfa'] },
    { name: 'Sunset', colors: ['#f97316', '#ef4444', '#fde68a', '#7c2d12'] },
    { name: 'Ocean', colors: ['#0ea5e9', '#0369a1', '#a5f3fc', '#0f766e'] },
    { name: 'Forest', colors: ['#166534', '#22c55e', '#84cc16', '#d9f99d'] },
    { name: 'Rose Gold', colors: ['#e11d48', '#f59e0b', '#fda4af', '#881337'] },
    { name: 'Midnight', colors: ['#0f172a', '#1e3a8a', '#7c3aed', '#7dd3fc'] },
    { name: 'Pastel', colors: ['#fbcfe8', '#bfdbfe', '#fef3c7', '#5f3d55'] },
    { name: 'Neon Night', colors: ['#d946ef', '#22d3ee', '#d9f99d', '#111827'] },
    { name: 'Gold Luxury', colors: ['#78350f', '#f59e0b', '#fde68a', '#111827'] },
    { name: 'Mono', colors: ['#111827', '#6b7280', '#e5e7eb', '#ffffff'] },
    { name: 'Coral', colors: ['#fb7185', '#f97316', '#fde68a', '#9f1239'] },
    { name: 'Aurora', colors: ['#059669', '#a7f3d0', '#0ea5e9', '#312e81'] },
    { name: 'Hue 0 Analogous', colors: ['#e23636', '#e5bf99', '#d2d22d', '#521414'] },
    { name: 'Hue 0 Complementary', colors: ['#dd2c2c', '#2d7676', '#e6c7a8', '#3f1212'] },
    { name: 'Hue 0 Triadic', colors: ['#d32222', '#206f20', '#cecee9', '#d28989'] },
    { name: 'Hue 0 Split', colors: ['#db2424', '#72ca9e', '#224262', '#eee0d3'] },
    { name: 'Hue 0 Monochrome', colors: ['#570f0f', '#a82424', '#d65c5c', '#eec4c4'] },
    { name: 'Hue 30 Analogous', colors: ['#e28c36', '#e5e599', '#80d22d', '#523314'] },
    { name: 'Hue 30 Complementary', colors: ['#dd852c', '#2d5276', '#e6e6a8', '#3f2912'] },
    { name: 'Hue 30 Triadic', colors: ['#d37a22', '#206f47', '#dbcee9', '#d2ad89'] },
    { name: 'Hue 30 Split', colors: ['#db8024', '#72caca', '#222262', '#eeeed3'] },
    { name: 'Hue 30 Monochrome', colors: ['#57330f', '#a86624', '#d6995c', '#eed9c4'] },
    { name: 'Hue 60 Analogous', colors: ['#e2e236', '#bfe599', '#2dd22d', '#525214'] },
    { name: 'Hue 60 Complementary', colors: ['#dddd2c', '#2d2d76', '#c7e6a8', '#3f3f12'] },
    { name: 'Hue 60 Triadic', colors: ['#d3d322', '#206f6f', '#e9cee9', '#d2d289'] },
    { name: 'Hue 60 Split', colors: ['#dbdb24', '#729eca', '#422262', '#e0eed3'] },
    { name: 'Hue 60 Monochrome', colors: ['#57570f', '#a8a824', '#d6d65c', '#eeeec4'] },
    { name: 'Hue 90 Analogous', colors: ['#8ce236', '#99e599', '#2dd280', '#335214'] },
    { name: 'Hue 90 Complementary', colors: ['#85dd2c', '#522d76', '#a8e6a8', '#293f12'] },
    { name: 'Hue 90 Triadic', colors: ['#7ad322', '#20476f', '#e9cedb', '#add289'] },
    { name: 'Hue 90 Split', colors: ['#80db24', '#7272ca', '#622262', '#d3eed3'] },
    { name: 'Hue 90 Monochrome', colors: ['#33570f', '#66a824', '#99d65c', '#d9eec4'] },
    { name: 'Hue 120 Analogous', colors: ['#36e236', '#99e5bf', '#2dd2d2', '#145214'] },
    { name: 'Hue 120 Complementary', colors: ['#2cdd2c', '#762d76', '#a8e6c7', '#123f12'] },
    { name: 'Hue 120 Triadic', colors: ['#22d322', '#20206f', '#e9cece', '#89d289'] },
    { name: 'Hue 120 Split', colors: ['#24db24', '#9e72ca', '#622242', '#d3eee0'] },
    { name: 'Hue 120 Monochrome', colors: ['#0f570f', '#24a824', '#5cd65c', '#c4eec4'] },
    { name: 'Hue 150 Analogous', colors: ['#36e28c', '#99e5e5', '#2d80d2', '#145233'] },
    { name: 'Hue 150 Complementary', colors: ['#2cdd85', '#762d52', '#a8e6e6', '#123f29'] },
    { name: 'Hue 150 Triadic', colors: ['#22d37a', '#47206f', '#e9dbce', '#89d2ad'] },
    { name: 'Hue 150 Split', colors: ['#24db80', '#ca72ca', '#622222', '#d3eeee'] },
    { name: 'Hue 150 Monochrome', colors: ['#0f5733', '#24a866', '#5cd699', '#c4eed9'] },
    { name: 'Hue 180 Analogous', colors: ['#36e2e2', '#99bfe5', '#2d2dd2', '#145252'] },
    { name: 'Hue 180 Complementary', colors: ['#2cdddd', '#762d2d', '#a8c7e6', '#123f3f'] },
    { name: 'Hue 180 Triadic', colors: ['#22d3d3', '#6f206f', '#e9e9ce', '#89d2d2'] },
    { name: 'Hue 180 Split', colors: ['#24dbdb', '#ca729e', '#624222', '#d3e0ee'] },
    { name: 'Hue 180 Monochrome', colors: ['#0f5757', '#24a8a8', '#5cd6d6', '#c4eeee'] },
    { name: 'Hue 210 Analogous', colors: ['#368ce2', '#9999e5', '#802dd2', '#143352'] },
    { name: 'Hue 210 Complementary', colors: ['#2c85dd', '#76522d', '#a8a8e6', '#12293f'] },
    { name: 'Hue 210 Triadic', colors: ['#227ad3', '#6f2047', '#dbe9ce', '#89add2'] },
    { name: 'Hue 210 Split', colors: ['#2480db', '#ca7272', '#626222', '#d3d3ee'] },
    { name: 'Hue 210 Monochrome', colors: ['#0f3357', '#2466a8', '#5c99d6', '#c4d9ee'] },
    { name: 'Hue 240 Analogous', colors: ['#3636e2', '#bf99e5', '#d22dd2', '#141452'] },
    { name: 'Hue 240 Complementary', colors: ['#2c2cdd', '#76762d', '#c7a8e6', '#12123f'] },
    { name: 'Hue 240 Triadic', colors: ['#2222d3', '#6f2020', '#cee9ce', '#8989d2'] },
    { name: 'Hue 240 Split', colors: ['#2424db', '#ca9e72', '#426222', '#e0d3ee'] },
    { name: 'Hue 240 Monochrome', colors: ['#0f0f57', '#2424a8', '#5c5cd6', '#c4c4ee'] },
    { name: 'Hue 270 Analogous', colors: ['#8c36e2', '#e599e5', '#d22d80', '#331452'] },
    { name: 'Hue 270 Complementary', colors: ['#852cdd', '#52762d', '#e6a8e6', '#29123f'] },
    { name: 'Hue 270 Triadic', colors: ['#7a22d3', '#6f4720', '#cee9db', '#ad89d2'] },
    { name: 'Hue 270 Split', colors: ['#8024db', '#caca72', '#226222', '#eed3ee'] },
    { name: 'Hue 270 Monochrome', colors: ['#330f57', '#6624a8', '#995cd6', '#d9c4ee'] },
    { name: 'Hue 300 Analogous', colors: ['#e236e2', '#e599bf', '#d22d2d', '#521452'] },
    { name: 'Hue 300 Complementary', colors: ['#dd2cdd', '#2d762d', '#e6a8c7', '#3f123f'] },
    { name: 'Hue 300 Triadic', colors: ['#d322d3', '#6f6f20', '#cee9e9', '#d289d2'] },
    { name: 'Hue 300 Split', colors: ['#db24db', '#9eca72', '#226242', '#eed3e0'] },
    { name: 'Hue 300 Monochrome', colors: ['#570f57', '#a824a8', '#d65cd6', '#eec4ee'] },
    { name: 'Hue 330 Analogous', colors: ['#e2368c', '#e59999', '#d2802d', '#521433'] },
    { name: 'Hue 330 Complementary', colors: ['#dd2c85', '#2d7652', '#e6a8a8', '#3f1229'] },
    { name: 'Hue 330 Triadic', colors: ['#d3227a', '#476f20', '#cedbe9', '#d289ad'] },
    { name: 'Hue 330 Split', colors: ['#db2480', '#72ca72', '#226262', '#eed3d3'] },
    { name: 'Hue 330 Monochrome', colors: ['#570f33', '#a82466', '#d65c99', '#eec4d9'] },
  ].concat(TREND2026_PALETTES);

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
    Custom: 'meshGradient', // admin-added categories
  };

  // Signature engines, derived from ENGINE_BY_GROUP: the 12 engines
  // that ARE some group's home engine (meshGradient, linearGradient,
  // textureNoise, geometricPattern, natureSky, luxuryGold,
  // radialGradient, bokeh, wave, spaceStars, dotsGrid, techNetwork).
  // A group's variant list must never contain another group's
  // signature engine (v4 tightening): a Mountain design drawn with a
  // bokeh primary reads as a Light Effects design, not a Mountain
  // design — the samples proved it (a Luxury design with a
  // radialGradient primary read as a generic purple gradient, and
  // ~17% of Nature designs were wave/bokeh/radial primaries).
  var SIGNATURE_ENGINES = [];
  Object.keys(ENGINE_BY_GROUP).forEach(function (g) {
    var e = ENGINE_BY_GROUP[g];
    if (SIGNATURE_ENGINES.indexOf(e) < 0) SIGNATURE_ENGINES.push(e);
  });

  // Variants per group — every group has 3-6 related engines, so the
  // engine varies PER DESIGN (not per category), and the variant
  // ORDER rotates per category (see engineFor), so each category's
  // lead variant differs from its group-mates'. A category keeps its
  // style family, but two designs in the same category usually use
  // different engines. All 15 engines added Dec 2026 from the
  // top-selling-style research are wired into suitable groups here;
  // every old engine stays reachable. The filter below drops other
  // groups' signature engines from each list (see SIGNATURE_ENGINES
  // above), so a variant can never be another category's home engine.
  var ENGINE_VARIANTS = {
    meshGradient: ['meshGradient', 'wave', 'radialGradient', 'neonStreaks', 'grainyMeshAurora', 'liquidChrome'],
    linearGradient: ['linearGradient', 'radialGradient', 'wave', 'bokeh', 'pastelWatercolour', 'blueHour', 'minimalQuiet'],
    wave: ['wave', 'linearGradient', 'bokeh', 'lightTrails', 'pastelWatercolour', 'retroRisograph', 'bokehGlitter'],
    textureNoise: ['textureNoise', 'dotsGrid', 'geometricPattern', 'glassShards', 'tactileTexture', 'warmEarth', 'retroRisograph', 'doodleMaximalist'],
    // Dec 2026 v5 — neonStreaks and lightTrails REMOVED: as primaries
    // they took over Bokeh designs (a neon light-trails starburst
    // with almost no bokeh circles). J keeps bokeh, bokehGlitter and
    // neonNoir; lightTrails/neonStreaks stay available in the wave
    // family and as secondaries elsewhere.
    bokeh: ['bokeh', 'bokehGlitter', 'neonNoir'],
    luxuryGold: ['luxuryGold', 'goldFrame', 'radialGradient', 'luxuryDeco'],
    radialGradient: ['radialGradient', 'meshGradient', 'bokeh', 'luxuryGold', 'minimalQuiet', 'warmEarth', 'pastelWatercolour'],
    geometricPattern: ['geometricPattern', 'dotsGrid', 'textureNoise', 'techNetwork', 'geometricAbstract', 'heritagePattern', 'botanicalPattern'],
    natureSky: ['natureSky', 'wave', 'bokeh', 'radialGradient', 'blueHour'],
    spaceStars: ['spaceStars', 'bokeh', 'neonStreaks', 'techNetwork', 'neonNoir'],
    techNetwork: ['techNetwork', 'geometricPattern', 'dotsGrid', 'spaceStars', 'geometricAbstract', 'liquidChrome'],
    dotsGrid: ['dotsGrid', 'geometricPattern', 'textureNoise', 'bokeh', 'tactileTexture', 'geometricAbstract'],
  };
  // Drop other groups' signature engines from each variant list, so
  // a variant is always the group's own base or a non-signature
  // relative — never another category's home engine.
  Object.keys(ENGINE_VARIANTS).forEach(function (base) {
    ENGINE_VARIANTS[base] = ENGINE_VARIANTS[base].filter(function (e) {
      return e === base || SIGNATURE_ENGINES.indexOf(e) < 0;
    });
  });
  // Space (P) is the one family where non-signature variants still
  // break identity: neonStreaks/neonNoir draw pure neon light with
  // no stars or planet, so a Galaxy design reads as a Light Effects
  // design (the samples showed it twice). P keeps spaceStars only;
  // its variety comes from palette, layout, overlay, detail and
  // the frame line.
  ENGINE_VARIANTS.spaceStars = ['spaceStars'];
  // Geometric (D/T): botanicalPattern draws full-frame flowers and
  // leaves, so a Geometric Pattern design reads as a Nature design
  // (the samples showed it). D/T keep geometricPattern,
  // geometricAbstract and heritagePattern — heritage is an ornamental
  // pattern, still a pattern.
  ENGINE_VARIANTS.geometricPattern = ['geometricPattern', 'geometricAbstract', 'heritagePattern'];
  // Minimalist (I/M share the radialGradient family): pastelWatercolour
  // draws full-frame petals and washes, so a Minimalist design reads
  // as a Watercolor/Artistic design (the samples showed it). I/M keep
  // radialGradient, minimalQuiet and warmEarth. (M loses watercolour
  // variants too — the family list is shared by base engine; fashion
  // keeps plenty of variety from palette/layout/overlay.)
  ENGINE_VARIANTS.radialGradient = ['radialGradient', 'minimalQuiet', 'warmEarth'];
  // Tech (S): liquidChrome draws chrome spheres on a gradient, so a
  // Circuit Board design reads as a 3D render (group E), not tech
  // (the samples showed it). S keeps techNetwork and
  // geometricAbstract. Chrome stays in the meshGradient family (A/E),
  // where it belongs.
  ENGINE_VARIANTS.techNetwork = ['techNetwork', 'geometricAbstract'];

  // ---- per-category identity (Dec 2026) ------------------------------
  // Group-level identity was not enough: every category in a group
  // shared the same engine list and the same palette family, so all
  // of a group's categories produced the same-looking designs
  // ("সব ক্যাটাগরি ডিজাইন এক ক্যাটাগরিতে তৈরি হইতেছে"). Identity is
  // now PER CATEGORY, derived deterministically from the category
  // id (stable across sessions — no Date.now/Math.random here, only
  // the per-design rng passed into the pick functions):
  //   * palette: each category owns its OWN 4-6 palette subset of
  //     the group's family, taken at a stride coprime with the
  //     family size, so neighbouring categories (adjacent ids) always
  //     get a different top palette and a differently-ordered
  //     subset. Categories in a single-engine family (no variants
  //     at all — group P, spaceStars only) own a wider 6-8 subset,
  //     since they have no engine variety to fall back on. ~80% of picks come from the own subset (top palette
  //     weighted, so each category has a modal colour), ~10% from
  //     the rest of the group family, ~10% from the shared pool
  //     (pool picks exclude family palettes as before). Exact
  //     disjointness is impossible — groups have 15-25 categories
  //     but families only 8-19 palettes — so top palettes repeat
  //     across a group, but never between neighbours, and the
  //     subset ordering differs per category;
  //     * engine: the group's signature engine stays dominant (~72%),
  //     but the variant list is rotated per category AND the rotated
  //     lead variant takes two-thirds of the variant mass, so each
  //     category's lead variant (the most common non-base engine)
  //     differs from its group-mates'. Rotation alone would not do
  //     it — the old uniform variant pick is order-blind, so the
  //     lead is weighted explicitly. (Families with a single variant,
  //     e.g. F's natureSky/blueHour, cannot rotate a lead — their
  //     identity comes from palette/layout/overlay instead.)
  //   * layout: the favoured layout rotates per category through
  //     the group's allowed layouts (blocked layouts still
  //     respected — the rotation never lands on a blocked layout);
  //   * overlay: each category has a preferred overlay drawn ~40%
  //     of the time (blocked overlays still respected).
  // Variety comes from WITHIN each category's own set, never by
  // borrowing another category's look. When a pick function is
  // called without a category, it falls back to the old group
  // behaviour. (GROUP_PALETTES is defined below; these helpers only
  // read it at call time, after the module has initialised.)
  // First category id of each group (ids are sequential in
  // categories.js: A 1-15, B 16-30, C 31-50, D 51-70, E 71-90,
  // F 91-115, G 116-135, H 136-150, I 151-165, J 166-180,
  // K 181-200, L 201-220, M 221-240, N 241-255, O 256-275,
  // P 276-290, Q 291-305, R 306-320, S 321-340, T 341-360).
  // Admin-added (Custom) categories have no fixed first id and fall
  // back to a hash slot.
  var GROUP_FIRST_ID = {
    A: 1, B: 16, C: 31, D: 51, E: 71, F: 91, G: 116, H: 136,
    I: 151, J: 166, K: 181, L: 201, M: 221, N: 241, O: 256,
    P: 276, Q: 291, R: 306, S: 321, T: 341,
  };
  // Index of the category inside its group (0-based), or a stable
  // hash slot when the id is not a sequential number in the group.
  function categorySlot(category) {
    if (!category) return 0;
    var first = GROUP_FIRST_ID[category.group];
    var id = category.id;
    if (typeof first === 'number' && typeof id === 'number' && id >= first && id < first + 30) return id - first;
    return hashString((category.group || '?') + ':' + String(id)) % 997;
  }
  // Smallest stride >= 2 coprime with n, so slot*stride mod n cycles
  // through every residue: top palettes spread as evenly as possible
  // across a group's categories, and neighbours never share a top.
  function categoryStride(n) {
    var s = 2;
    while (s < n) {
      var a = s, b = n;
      while (b) { var t = a % b; a = b; b = t; }
      if (a === 1) return s;
      s++;
    }
    return 1;
  }
  // This category's own palette subset: 4-6 palettes from the group
  // family, strided so the subset order (and its first/top palette)
  // differs per category. subset[0] is the category's top/modal
  // palette. A category whose group has a single-engine family
  // (no variants — group P, spaceStars only) gets a wider 6-8
  // subset: with no engine variety, palette variety is what keeps
  // its designs distinct from each other.
  function categoryPaletteSubset(category) {
    if (!category) return null;
    var fam = GROUP_PALETTES[category.group];
    if (!fam || !fam.length) return null;
    var n = fam.length;
    var base = ENGINE_BY_GROUP[category.group] || 'linearGradient';
    var variantCount = (ENGINE_VARIANTS[base] || [base]).length;
    var size = 4 + (hashString('pal:' + (category.group || '') + ':' + String(category.id)) % 3);
    if (variantCount <= 1) size += 2;
    if (size > n) size = n;
    var s = categoryStride(n);
    var start = (categorySlot(category) * s) % n;
    var out = [];
    for (var k = 0; k < size; k++) out.push(fam[(start + k * s) % n]);
    return out;
  }
  // This category's favoured layout: the group's favour rotated by
  // the category slot through the group's ALLOWED layouts, so the
  // rotation can never land on a blocked layout.
  function categoryLayoutFavour(category) {
    if (!category) return null;
    var blocked = GROUP_BLOCKED_LAYOUTS[category.group] || [];
    var allowed = LAYOUT_NAMES.filter(function (n) { return blocked.indexOf(n) < 0; });
    if (!allowed.length) return null;
    var base = allowed.indexOf(GROUP_LAYOUT_FAVOUR[category.group]);
    if (base < 0) base = 0;
    return allowed[(base + categorySlot(category)) % allowed.length];
  }
  // This category's preferred overlay: rotated by the category slot
  // through the group's allowed overlays.
  function categoryOverlayPreference(category) {
    if (!category) return null;
    var blocked = GROUP_BLOCKED_OVERLAYS[category.group] || [];
    var allowed = [0, 1, 2, 3, 4, 5].filter(function (o) { return blocked.indexOf(o) < 0; });
    if (!allowed.length) return null;
    return allowed[categorySlot(category) % allowed.length];
  }

  function engineFor(category, rng) {
    if (!category) return 'linearGradient';
    var base = ENGINE_BY_GROUP[category.group] || 'linearGradient';
    var list = ENGINE_VARIANTS[base] || [base];
    // Dec 2026 v5 — botanical carve-out: botanicalPattern was removed
    // from the natureSky family (flowers over mountains read as
    // cartoon stickers), but the Flower / Botanical / Leaf categories
    // in F still need it as a primary — it IS their identity. It is
    // re-added to the pick list for those categories only; every
    // other F category keeps the flower-free list. The 0.72 signature
    // weighting below is unchanged (natureSky stays list[0]).
    if (base === 'natureSky' && category && /flower|botanical|leaf/i.test(category.name || '')) {
      list = list.concat(['botanicalPattern']);
    }
    // Per-category identity: rotate the non-base variants by the
    // category slot, so each category's lead variant (the most common
    // non-base engine) differs from its group-mates'. The base stays
    // list[0] with the same ~72% share — only the variant order
    // moves, so no category borrows another category's signature
    // combination as its dominant look. (For flower/botanical/leaf
    // categories the appended botanicalPattern rotates with the rest,
    // so it can become their lead variant — it IS their identity.)
    if (list.length > 2) {
      var variants = list.slice(1);
      var rot = categorySlot(category) % variants.length;
      if (rot) list = [list[0]].concat(variants.slice(rot)).concat(variants.slice(0, rot));
    }
    // Signature weighting (Dec 2026, category-identity fix, tightened
    // v4): the group's home/base engine is picked ~72% of the time so
    // a category reads as itself at a glance; the other variants
    // share the remaining ~28%. (Was ~55% — too weak: designs still
    // looked mixed across categories.)
    // Per-design random pick when the design's rng is given; otherwise
    // fall back to the old deterministic pick (category name).
    var r = rng || mulberry32(hashString(category.name || 'x'));
    if (list.length === 1) return list[0];
    if (r() < 0.72) return base;
    if (list.length === 2) return list[1];
    // Lead-variant weighting (per-category identity): the rotated lead
    // variant (list[1]) takes two-thirds of the variant mass, so each
    // category's most common non-base engine is its rotated lead and
    // differs from its group-mates'. A uniform pick would be
    // order-blind and the rotation would change nothing, and a 50/50
    // lead split would still leave two-variant families a coin flip
    // (measured: D showed the same lead for all three first cats);
    // two-thirds makes the rotated lead win the modal reliably. The
    // rest of the variants share the remaining third.
    if (r() < 2 / 3) return list[1];
    return list[2 + Math.floor(r() * (list.length - 2))];
  }

  // ---- secondary allowlist (Dec 2026 v4, category identity) -------
  // A secondary must come from the group's OWN engine family or a
  // small explicitly allowed neutral set — NEVER another group's
  // signature engine. A group's family is its ENGINE_VARIANTS list
  // (already purged of other groups' signatures above) with the
  // neutral set added; the neutral set is three generic accents
  // that carry no group's identity: tactileTexture (grain),
  // geometricAbstract (abstract marks), bokehGlitter (sparkle).
  // lightTrails was REMOVED from the neutral set after the samples:
  // it paints full-frame wavy lines that take over any design — a
  // Mountain design with a lightTrails secondary read as abstract
  // waves, and a Galaxy design as neon waves. It stays available
  // only where it belongs: the wave family (L/N/Q) and the bokeh
  // family (J), whose own variant lists contain it. GROUP_BLOCKED_
  // SECONDARY below still applies on top of this allowlist. If
  // filtering leaves a primary with no allowed secondary, the design
  // stays single-engine — in-character beats a cross-group secondary.
  var NEUTRAL_SECONDARY = ['tactileTexture', 'geometricAbstract', 'bokehGlitter'];
  var GROUP_ALLOWED_SECONDARY = {};
  Object.keys(ENGINE_BY_GROUP).forEach(function (g) {
    var base = ENGINE_BY_GROUP[g];
    var fam = ENGINE_VARIANTS[base] || [base];
    var allowed = [];
    fam.forEach(function (e) {
      if ((e === base || SIGNATURE_ENGINES.indexOf(e) < 0) && allowed.indexOf(e) < 0) allowed.push(e);
    });
    NEUTRAL_SECONDARY.forEach(function (e) { if (allowed.indexOf(e) < 0) allowed.push(e); });
    GROUP_ALLOWED_SECONDARY[g] = allowed;
  });

  // ---- category identity (Dec 2026) ----------------------------------
  // Problem fixed here: palette, secondary, layout and overlay used to
  // be picked from global pools for every category, so different
  // categories produced near-identical designs. Group-level identity
  // was not enough either — every category in a group shared the
  // same engine list and palette family — so identity is now PER
  // CATEGORY (see the per-category identity block above engineFor):
  // each category owns a 4-6 palette subset of its group's family
  // (~80% of picks, top palette weighted), the variant order and the
  // favoured layout rotate per category, and each category has a
  // preferred overlay. Each group still has:
  //   * a palette family (indices into PALETTES) — ~90% of designs use
  //     the family's colours when no category is passed, ~10% a small
  //     shared pool, so every one of the 88 palettes stays reachable
  //     overall (v4: was 80/20);
  //   * an allowed-secondary set — own engine family (minus other
  //     groups' signatures) plus a small neutral set — and blocked
  //     secondaries that would drag a design out of character
  //     (e.g. no neon in Luxury, no glitter in Minimal);
  //   * a favoured layout (~55% of designs, v4: was ~40%) with the
  //     rest uniform, and layouts that don't fit the group excluded;
  //   * blocked overlays that don't fit the group (e.g. no bokeh
  //     circles / light beam on Luxury or Minimalist).
  // Palette index reference: 0-11 handmade (0 Violet Blue, 1 Sunset,
  // 2 Ocean, 3 Forest, 4 Rose Gold, 5 Midnight, 6 Pastel, 7 Neon Night,
  // 8 Gold Luxury, 9 Mono, 10 Coral, 11 Aurora); 12-71 harmony hues in
  // hue order 0,30,...,330 x Analogous/Complementary/Triadic/Split/
  // Monochrome; 72-87 the 2026 trend palettes (72 Cloud Dancer,
  // 73 Transformative Teal, 74 Cocoa Clay Sand, 75 Deep Botanical,
  // 76 Electric Violet, 77 Damson Gold, 78 Solar Amber, 79 Tinted Black
  // Neon, 80 Aero Blue, 81 Aurora Mesh, 82 Digital Pastel, 83 Chrome
  // Silver, 84 Terracotta Heritage, 85 Sage Minimal, 86 Blue Hour,
  // 87 Warm Earth). Every palette index 0-87 appears in at least one
  // family below (verified by test). Families were de-overlapped
  // (Dec 2026): the most-shared palettes were trimmed to the 3-6 groups
  // where they are most characteristic, and shared-pool picks exclude
  // palettes already in the group's family, so the groups' most-used
  // colours stay distinct from each other.
  var GROUP_PALETTES = {
    A: [0, 11, 76, 81, 48, 57, 58, 59, 62, 63, 64],
    B: [1, 2, 6, 11, 82, 12, 13, 22, 23, 24, 53, 62],
    C: [74, 87, 84, 26, 3, 83, 9, 51, 46, 73],
    D: [83, 84, 52, 53, 54, 14, 47, 48, 77, 27],
    E: [83, 80, 81, 79, 76, 7, 5, 42, 43, 45, 57, 86, 73],
    F: [75, 3, 2, 85, 87, 32, 33, 34, 35, 37, 38, 39, 40, 42, 43, 86, 22, 11, 28],
    G: [2, 5, 9, 73, 47, 48, 49, 51, 56, 72, 85],
    H: [8, 77, 84, 74, 78, 4, 17, 18, 16, 67, 71],
    I: [72, 85, 9, 6, 82, 16, 26, 31, 36, 46, 51, 56, 61, 66, 71],
    J: [7, 79, 81, 76, 5, 0, 62, 63, 64, 58, 60],
    K: [1, 10, 4, 12, 13, 22, 23, 25, 27, 29, 62],
    L: [1, 78, 75, 10, 4, 33, 12, 13, 15, 22],
    M: [4, 6, 82, 10, 72, 62, 63, 65, 67, 68, 69, 18, 41],
    N: [78, 74, 87, 1, 10, 18, 19, 21, 22, 23, 12, 13, 32],
    O: [82, 12, 14, 27, 30, 62, 67, 74],
    P: [5, 79, 81, 76, 80, 52, 53, 54, 55, 57, 58, 42, 43, 86, 0],
    Q: [84, 74, 87, 1, 17, 20, 21, 26, 16, 66, 67, 70, 71],
    R: [9, 83, 72, 87, 73, 47, 50, 51, 21, 26, 74, 85],
    S: [80, 73, 79, 5, 83, 76, 44, 52, 86],
    T: [84, 77, 53, 12, 13, 27, 32, 62],
    Custom: [0, 2, 6, 9, 11, 72, 80, 82, 85, 87],
  };
  // Versatile neutrals/vivids that fit anywhere — the ~10% "outside the
  // family" picks, so variety survives inside a group's identity.
  // (Was 20% — too much: the outside picks were still visibly mixing
  // categories. Kept at 10%, not 0%: with the exclusion below, a 20%
  // outside mass spread over the few pool palettes a group doesn't
  // already contain would outrank its own family palettes — e.g.
  // Minimalist's most common colour was Violet Blue, a pool pick.)
  var SHARED_PALETTE_POOL = [0, 2, 6, 9, 11, 72, 80, 82, 85, 87];
  // category (optional, 4th arg) is the full category object
  // {id, group, name}: when given, picks are per-category (see the
  // per-category identity block above); when omitted, the old group
  // behaviour below applies unchanged.
  function paletteFor(group, rng, engine, category) {
    // Gold engines (rule (b)): only gold/warm palettes, so the focal
    // colour can never be an incongruous bright blue on a gold
    // design. Scoped to the gold engines only — every other engine
    // keeps the group's family / shared-pool behaviour below.
    if (GOLD_ENGINES.indexOf(engine) >= 0) {
      // Per-category identity for gold engines (Dec 2026 v6): a gold
      // design still only ever uses gold-safe palettes, but when a
      // category is given the picks come from that category's own
      // subset intersected with GOLD_SAFE_PALETTES (60%, top
      // weighted), then other gold-safe palettes from the group's
      // family (20%), then gold-safe palettes outside the family
      // (20%). Before this, the gold branch ignored the category
      // entirely and drew uniformly from all 22 gold-safe palettes,
      // so the whole Luxury group shared one flat palette
      // distribution (measured top-palette share ~0.06, pair
      // Jaccard 0.82 — no per-category identity at all). Without a
      // category, or when the gold intersection is too small
      // (< 2 palettes), the old uniform gold-safe pick applies
      // unchanged. The split is 60/20/20, not the usual 80/10/10:
      // the gold subset is only 3-5 palettes, so 80% on it starved
      // within-category variety (measured distinct looks ~329 at
      // 80/10/10, ~355 at 70/15/15, under the 350 bar for some
      // categories); 60% keeps the modal palette strong (~0.31)
      // while the wider tail restores variety.
      if (category) {
        var goldSubset = (categoryPaletteSubset(category) || []).filter(function (p) { return GOLD_SAFE_PALETTES.indexOf(p) >= 0; });
        if (goldSubset.length >= 2) {
          var famGold = (GROUP_PALETTES[group] || []).filter(function (p) { return GOLD_SAFE_PALETTES.indexOf(p) >= 0 && goldSubset.indexOf(p) < 0; });
          var poolGold = GOLD_SAFE_PALETTES.filter(function (p) { return (GROUP_PALETTES[group] || []).indexOf(p) < 0; });
          var gr = rng();
          if (gr < 0.60) {
            if (goldSubset.length > 1 && rng() < 0.35) return goldSubset[0];
            return goldSubset[Math.floor(rng() * goldSubset.length)];
          }
          if (gr < 0.80) {
            if (famGold.length) return famGold[Math.floor(rng() * famGold.length)];
            return goldSubset[Math.floor(rng() * goldSubset.length)];
          }
          if (poolGold.length) return poolGold[Math.floor(rng() * poolGold.length)];
          return goldSubset[Math.floor(rng() * goldSubset.length)];
        }
      }
      return GOLD_SAFE_PALETTES[Math.floor(rng() * GOLD_SAFE_PALETTES.length)];
    }
    var fam = GROUP_PALETTES[group];
    if (!fam || !fam.length) return Math.floor(rng() * PALETTES.length);
    // Per-category picks: ~80% from the category's OWN subset
    // (its top palette weighted, so the category has a modal colour),
    // ~10% from the rest of the group's family, ~10% shared pool.
    // The family share never takes another category's assigned
    // subset as a top pick — it is a uniform pick over the family
    // palettes outside this category's own subset.
    if (category) {
      var subset = categoryPaletteSubset(category);
      if (subset && subset.length) {
        var r = rng();
        if (r < 0.80) {
          if (subset.length > 1 && rng() < 0.35) return subset[0];
          return subset[Math.floor(rng() * subset.length)];
        }
        if (r < 0.90) {
          var rest = fam.filter(function (i) { return subset.indexOf(i) < 0; });
          if (rest.length) return rest[Math.floor(rng() * rest.length)];
          return subset[Math.floor(rng() * subset.length)];
        }
        // r >= 0.90: fall through to the shared-pool pick below.
      } else if (rng() < 0.90) {
        return fam[Math.floor(rng() * fam.length)];
      }
    } else if (rng() < 0.90) {
      return fam[Math.floor(rng() * fam.length)];
    }
    // Shared-pool pick, excluding palettes already in this group's
    // family, so the ~10% "outside" picks are genuinely outside
    // colours and don't double-count pool palettes into the group's
    // most-used colours. (Custom's family IS the pool, so it falls
    // back to a family pick.)
    var outside = SHARED_PALETTE_POOL.filter(function (i) { return fam.indexOf(i) < 0; });
    if (!outside.length) return fam[Math.floor(rng() * fam.length)];
    return outside[Math.floor(rng() * outside.length)];
  }
  // Secondaries that would drag a design out of its group's character.
  // Applied as a filter on top of SECONDARY_COMPAT in createDesign; if
  // filtering would empty a primary's list, the full list is used.
  var GROUP_BLOCKED_SECONDARY = {
    A: ['heritagePattern'],
    B: ['heritagePattern', 'botanicalPattern', 'geometricPattern'],
    C: ['bokehGlitter', 'neonStreaks', 'lightTrails'],
    D: ['bokehGlitter', 'neonStreaks'],
    E: ['botanicalPattern', 'heritagePattern', 'bokehGlitter', 'doodleMaximalist'],
    F: ['neonStreaks', 'techNetwork', 'bokehGlitter', 'botanicalPattern'],
    G: ['neonStreaks', 'bokehGlitter', 'doodleMaximalist', 'heritagePattern', 'botanicalPattern', 'lightTrails'],
    H: ['neonStreaks', 'lightTrails', 'doodleMaximalist', 'techNetwork', 'botanicalPattern'],
    I: ['neonStreaks', 'bokehGlitter', 'doodleMaximalist', 'geometricPattern', 'geometricAbstract', 'heritagePattern', 'botanicalPattern', 'lightTrails', 'techNetwork'],
    J: ['heritagePattern', 'botanicalPattern'],
    K: ['heritagePattern'],
    L: ['techNetwork', 'neonStreaks'],
    M: ['neonStreaks', 'techNetwork', 'doodleMaximalist'],
    N: ['neonStreaks', 'techNetwork', 'bokehGlitter', 'lightTrails'],
    O: ['techNetwork', 'neonStreaks'],
    // P: bokehGlitter is NOT blocked here (v4) — glitter stars over a
    // starfield read as more stars; blocking it left spaceStars with
    // no allowed secondary at all.
    P: ['botanicalPattern', 'heritagePattern', 'doodleMaximalist'],
    Q: ['neonStreaks', 'techNetwork', 'bokehGlitter'],
    R: ['neonStreaks', 'bokehGlitter', 'botanicalPattern', 'heritagePattern', 'doodleMaximalist', 'lightTrails'],
    S: ['botanicalPattern', 'heritagePattern', 'bokehGlitter', 'doodleMaximalist'],
    T: ['neonStreaks', 'techNetwork'],
    Custom: [],
  };
  // Each group's favoured composition (~55% of designs, v4 — was
  // ~40%, too weak to make a group's composition read as its own);
  // the rest of the layouts stay uniform so no layout is ever locked
  // out. (60% was tried first: it pushed per-category distinct looks
  // just under the ~450 bar at 500 designs, so the favour was eased
  // to 55% — the uniform fallback still lands on the favoured layout
  // sometimes, so the measured share is ~62%.) GROUP_BLOCKED_LAYOUTS excludes layouts that fight a group's
  // character: Luxury never gets the half-split (corporate, not
  // premium), Minimalist never gets the frame layout (its edge focals
  // + centre pool are the busiest composition), Space never gets
  // horizontal bands (they read as a landscape horizon, not space),
  // Tech never gets the frame layout (edge focals fight the network
  // composition). A group's favoured layout is never in its blocked
  // list.
  var GROUP_LAYOUT_FAVOUR = {
    A: 'diagonal', B: 'band', C: 'frame', D: 'corner', E: 'center',
    F: 'diagonal', G: 'split', H: 'frame', I: 'split', J: 'center',
    K: 'band', L: 'center', M: 'corner', N: 'corner', O: 'diagonal',
    P: 'center', Q: 'frame', R: 'band', S: 'diagonal', T: 'frame',
  };
  var GROUP_BLOCKED_LAYOUTS = {
    H: ['split'],
    I: ['frame'],
    P: ['band'],
    S: ['frame'],
  };
  // category (optional, 3rd arg) is the full category object: when
  // given, the favoured layout is this category's own rotated favour
  // (see categoryLayoutFavour); when omitted, the group's favour.
  function layoutFor(group, rng, category) {
    var blocked = GROUP_BLOCKED_LAYOUTS[group] || [];
    var names = LAYOUT_NAMES.filter(function (n) { return blocked.indexOf(n) < 0; });
    if (category) {
      var catFav = categoryLayoutFavour(category);
      if (catFav && rng() < 0.35) return catFav;
      return pick(names, rng);
    }
    var fav = GROUP_LAYOUT_FAVOUR[group];
    if (fav && blocked.indexOf(fav) < 0 && rng() < 0.35) return fav;
    return pick(names, rng);
  }

  // Overlays that do not fit a group (Dec 2026 v4): 2 = light beam,
  // 3 = soft circles (bokeh-like). Luxury gets neither — a white beam
  // streak or bokeh circles on gold read cheap/neon, not premium;
  // Minimalist gets neither — both fight the clean look; Geometric
  // and Tech never get soft circles — organic blobs blur crisp
  // geometry. 0 (none), 1 (vignette), 4 (grain) and 5 (soft vignette)
  // fit everywhere.
  var GROUP_BLOCKED_OVERLAYS = {
    H: [2, 3],
    I: [2, 3],
    D: [3],
    S: [3],
  };
  // category (optional, 3rd arg) is the full category object: when
  // given, the category's preferred overlay is drawn ~40% of the
  // time (see categoryOverlayPreference); when omitted, the old
  // uniform-among-allowed behaviour.
  function overlayFor(group, rng, category) {
    var blocked = GROUP_BLOCKED_OVERLAYS[group] || [];
    var allowed = [0, 1, 2, 3, 4, 5].filter(function (o) { return blocked.indexOf(o) < 0; });
    if (category) {
      var pref = categoryOverlayPreference(category);
      if (pref !== null && rng() < 0.40) return pref;
    }
    return allowed[Math.floor(rng() * allowed.length)];
  }

  // ---- double-engine composites --------------------------------------
  // SECONDARY_COMPAT: for each primary engine, the accent engines that
  // may be layered over it. Tasteful pairs only: a "base" primary
  // (gradients, mesh, texture, watercolour, sky, chrome, quiet) gets a
  // "detail/accent" secondary (patterns, dots, bokeh, streaks, trails,
  // shards, network, stars, heritage/botanical motifs). Two busy
  // full-pattern engines are never paired at full strength: busy
  // secondaries (geometricAbstract, botanicalPattern, heritagePattern,
  // retroRisograph) appear only in `zone` mode, clipped to one region.
  // Blend modes:
  //   wash    — secondary over the full frame at low alpha (0.15-0.35);
  //   zone    — secondary clipped to one region (right/left half, top/
  //             bottom band, or a corner circle) at alpha 0.35-0.55;
  //   texture — secondary as a light grain layer at alpha 0.12-0.25
  //             (tactileTexture / textureNoise over gradients).
  // The alpha stored on the design comes from this table and is never
  // re-randomised at draw time, so drawing stays deterministic from
  // the design record. A primary with no entry simply stays
  // single-engine (every primary below has entries, but the fallback
  // is kept for safety).
  var SECONDARY_COMPAT = {
    linearGradient: [
      { engine: 'dotsGrid', mode: 'wash', alpha: 0.25 },
      { engine: 'geometricAbstract', mode: 'zone', alpha: 0.32, zone: 'right' },
      { engine: 'tactileTexture', mode: 'texture', alpha: 0.18 },
      { engine: 'bokeh', mode: 'wash', alpha: 0.30 },
    ],
    radialGradient: [
      { engine: 'bokeh', mode: 'wash', alpha: 0.30 },
      { engine: 'dotsGrid', mode: 'wash', alpha: 0.22 },
      { engine: 'tactileTexture', mode: 'texture', alpha: 0.15 },
      { engine: 'geometricAbstract', mode: 'zone', alpha: 0.32, zone: 'bottom' },
    ],
    meshGradient: [
      { engine: 'geometricAbstract', mode: 'zone', alpha: 0.32, zone: 'right' },
      { engine: 'dotsGrid', mode: 'wash', alpha: 0.25 },
      { engine: 'bokeh', mode: 'wash', alpha: 0.28 },
      { engine: 'tactileTexture', mode: 'texture', alpha: 0.18 },
    ],
    wave: [
      { engine: 'bokeh', mode: 'wash', alpha: 0.30 },
      { engine: 'lightTrails', mode: 'zone', alpha: 0.45, zone: 'bottom' },
      { engine: 'dotsGrid', mode: 'wash', alpha: 0.22 },
      { engine: 'tactileTexture', mode: 'texture', alpha: 0.15 },
    ],
    geometricPattern: [
      { engine: 'tactileTexture', mode: 'texture', alpha: 0.15 },
      { engine: 'textureNoise', mode: 'texture', alpha: 0.12 },
      { engine: 'bokeh', mode: 'wash', alpha: 0.18 },
      { engine: 'dotsGrid', mode: 'wash', alpha: 0.20 },
    ],
    dotsGrid: [
      { engine: 'bokeh', mode: 'wash', alpha: 0.25 },
      { engine: 'tactileTexture', mode: 'texture', alpha: 0.15 },
      { engine: 'geometricPattern', mode: 'zone', alpha: 0.40, zone: 'left' },
    ],
    textureNoise: [
      { engine: 'bokeh', mode: 'wash', alpha: 0.30 },
      { engine: 'bokehGlitter', mode: 'wash', alpha: 0.28 },
      { engine: 'dotsGrid', mode: 'wash', alpha: 0.25 },
      { engine: 'geometricPattern', mode: 'zone', alpha: 0.40, zone: 'right' },
    ],
    natureSky: [
      // Dec 2026 v5 — botanicalPattern REMOVED (was a `zone`/`bottom`
      // secondary): flowers/leaves scattered over the ridges read as
      // cartoon stickers on Mountain designs. Scenic engines never
      // take floral secondaries. Botanical stays a primary for the
      // Flower/Botanical/Leaf categories (see engineFor carve-out).
      { engine: 'bokeh', mode: 'wash', alpha: 0.25 },
      { engine: 'lightTrails', mode: 'wash', alpha: 0.22 },
      { engine: 'dotsGrid', mode: 'wash', alpha: 0.20 },
    ],
    luxuryGold: [
      { engine: 'bokehGlitter', mode: 'wash', alpha: 0.30 },
      { engine: 'dotsGrid', mode: 'wash', alpha: 0.20 },
      { engine: 'geometricPattern', mode: 'zone', alpha: 0.40, zone: 'bottom' },
    ],
    bokeh: [
      { engine: 'bokehGlitter', mode: 'wash', alpha: 0.25 },
      { engine: 'dotsGrid', mode: 'wash', alpha: 0.20 },
      { engine: 'tactileTexture', mode: 'texture', alpha: 0.15 },
    ],
    spaceStars: [
      { engine: 'bokeh', mode: 'wash', alpha: 0.25 },
      { engine: 'lightTrails', mode: 'wash', alpha: 0.20 },
      { engine: 'dotsGrid', mode: 'wash', alpha: 0.18 },
      { engine: 'techNetwork', mode: 'zone', alpha: 0.40, zone: 'top' },
      // v4: glitter stars over a starfield — the only secondary the
      // P allowlist admits (bokeh/dotsGrid/techNetwork are other
      // groups' signatures, lightTrails left the neutral set), so
      // without this entry spaceStars designs were always
      // single-engine. Glitter reads as more stars, never as
      // another category.
      { engine: 'bokehGlitter', mode: 'wash', alpha: 0.25 },
    ],
    techNetwork: [
      { engine: 'dotsGrid', mode: 'wash', alpha: 0.22 },
      { engine: 'geometricAbstract', mode: 'zone', alpha: 0.32, zone: 'right' },
      { engine: 'bokeh', mode: 'wash', alpha: 0.20 },
    ],
    neonStreaks: [
      { engine: 'bokeh', mode: 'wash', alpha: 0.25 },
      { engine: 'lightTrails', mode: 'wash', alpha: 0.22 },
      { engine: 'dotsGrid', mode: 'wash', alpha: 0.18 },
    ],
    lightTrails: [
      { engine: 'bokeh', mode: 'wash', alpha: 0.28 },
      { engine: 'dotsGrid', mode: 'wash', alpha: 0.20 },
      { engine: 'neonStreaks', mode: 'wash', alpha: 0.20 },
    ],
    goldFrame: [
      { engine: 'bokehGlitter', mode: 'wash', alpha: 0.25 },
      { engine: 'dotsGrid', mode: 'wash', alpha: 0.15 },
      { engine: 'botanicalPattern', mode: 'zone', alpha: 0.40, zone: 'corner-br' },
    ],
    glassShards: [
      { engine: 'bokeh', mode: 'wash', alpha: 0.25 },
      { engine: 'dotsGrid', mode: 'wash', alpha: 0.18 },
      { engine: 'tactileTexture', mode: 'texture', alpha: 0.15 },
    ],
    grainyMeshAurora: [
      { engine: 'geometricAbstract', mode: 'zone', alpha: 0.32, zone: 'right' },
      { engine: 'dotsGrid', mode: 'wash', alpha: 0.25 },
      { engine: 'bokeh', mode: 'wash', alpha: 0.28 },
      { engine: 'tactileTexture', mode: 'texture', alpha: 0.18 },
    ],
    tactileTexture: [
      { engine: 'bokeh', mode: 'wash', alpha: 0.30 },
      { engine: 'bokehGlitter', mode: 'wash', alpha: 0.28 },
      { engine: 'dotsGrid', mode: 'wash', alpha: 0.25 },
      { engine: 'geometricPattern', mode: 'zone', alpha: 0.40, zone: 'left' },
    ],
    pastelWatercolour: [
      { engine: 'doodleMaximalist', mode: 'wash', alpha: 0.30 },
      { engine: 'botanicalPattern', mode: 'zone', alpha: 0.40, zone: 'bottom' },
      { engine: 'dotsGrid', mode: 'wash', alpha: 0.22 },
      { engine: 'geometricAbstract', mode: 'zone', alpha: 0.32, zone: 'top' },
    ],
    geometricAbstract: [
      { engine: 'tactileTexture', mode: 'texture', alpha: 0.15 },
      { engine: 'dotsGrid', mode: 'wash', alpha: 0.18 },
      { engine: 'bokeh', mode: 'wash', alpha: 0.20 },
    ],
    luxuryDeco: [
      { engine: 'bokehGlitter', mode: 'wash', alpha: 0.30 },
      { engine: 'geometricPattern', mode: 'zone', alpha: 0.35, zone: 'bottom' },
      { engine: 'dotsGrid', mode: 'wash', alpha: 0.20 },
    ],
    neonNoir: [
      { engine: 'bokeh', mode: 'wash', alpha: 0.25 },
      { engine: 'neonStreaks', mode: 'wash', alpha: 0.25 },
      { engine: 'dotsGrid', mode: 'wash', alpha: 0.18 },
    ],
    liquidChrome: [
      { engine: 'geometricAbstract', mode: 'zone', alpha: 0.32, zone: 'right' },
      { engine: 'dotsGrid', mode: 'wash', alpha: 0.22 },
      { engine: 'bokeh', mode: 'wash', alpha: 0.25 },
      { engine: 'tactileTexture', mode: 'texture', alpha: 0.15 },
    ],
    minimalQuiet: [
      { engine: 'dotsGrid', mode: 'wash', alpha: 0.15 },
      { engine: 'tactileTexture', mode: 'texture', alpha: 0.12 },
      { engine: 'geometricPattern', mode: 'zone', alpha: 0.35, zone: 'right' },
    ],
    botanicalPattern: [
      { engine: 'tactileTexture', mode: 'texture', alpha: 0.15 },
      { engine: 'bokeh', mode: 'wash', alpha: 0.18 },
      { engine: 'dotsGrid', mode: 'wash', alpha: 0.15 },
    ],
    heritagePattern: [
      { engine: 'tactileTexture', mode: 'texture', alpha: 0.15 },
      { engine: 'dotsGrid', mode: 'wash', alpha: 0.18 },
      { engine: 'bokeh', mode: 'wash', alpha: 0.18 },
    ],
    retroRisograph: [
      { engine: 'dotsGrid', mode: 'wash', alpha: 0.22 },
      { engine: 'geometricPattern', mode: 'zone', alpha: 0.40, zone: 'top' },
      { engine: 'tactileTexture', mode: 'texture', alpha: 0.15 },
    ],
    bokehGlitter: [
      { engine: 'bokeh', mode: 'wash', alpha: 0.25 },
      { engine: 'dotsGrid', mode: 'wash', alpha: 0.20 },
      { engine: 'tactileTexture', mode: 'texture', alpha: 0.12 },
    ],
    blueHour: [
      { engine: 'lightTrails', mode: 'wash', alpha: 0.30 },
      { engine: 'bokeh', mode: 'wash', alpha: 0.28 },
      { engine: 'dotsGrid', mode: 'wash', alpha: 0.20 },
      { engine: 'lightTrails', mode: 'zone', alpha: 0.45, zone: 'bottom' },
    ],
    warmEarth: [
      { engine: 'heritagePattern', mode: 'zone', alpha: 0.40, zone: 'bottom' },
      { engine: 'botanicalPattern', mode: 'zone', alpha: 0.40, zone: 'right' },
      { engine: 'tactileTexture', mode: 'texture', alpha: 0.15 },
      { engine: 'dotsGrid', mode: 'wash', alpha: 0.20 },
    ],
    doodleMaximalist: [
      { engine: 'tactileTexture', mode: 'texture', alpha: 0.12 },
      { engine: 'dotsGrid', mode: 'wash', alpha: 0.15 },
      { engine: 'bokeh', mode: 'wash', alpha: 0.18 },
    ],
  };

  // ---- drawing helpers ------------------------------------------------
  function fillBase(ctx, w, h, palette, rng) {
    // Quality pass: the far end of the base now lands on the palette's
    // darkest colour, so the base itself carries real contrast instead
    // of fading into a mid-tone. The mid stop sits off-centre so the
    // transition is a zone, not a 50/50 wash.
    var g = ctx.createLinearGradient(0, 0, w, h);
    g.addColorStop(0, palette.colors[0]);
    g.addColorStop(0.42, palette.colors[1]);
    g.addColorStop(1, darkestColor(palette));
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
  }

  // A soft blob: a mostly-solid disc whose edge feathers out over the
  // outer ~25% of its radius, so it blends into the artwork instead of
  // sitting on it with a hard cut edge. (Dec 2026 v2: the old hard disc
  // is what made orbs and bokeh circles read as pasted-on stickers.)
  function blob(ctx, x, y, r, color, alpha) {
    ctx.save();
    var g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, hexToRgba(color, alpha));
    g.addColorStop(0.72, hexToRgba(color, alpha));
    g.addColorStop(0.9, hexToRgba(color, alpha * 0.45));
    g.addColorStop(1, hexToRgba(color, 0));
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  function hexToRgba(hex, alpha) {
    var r = parseInt(hex.slice(1, 3), 16);
    var g = parseInt(hex.slice(3, 5), 16);
    var b = parseInt(hex.slice(5, 7), 16);
    return 'rgba(' + r + ',' + g + ',' + b + ',' + alpha + ')';
  }

  // ---- quality helpers (Dec 2026 quality pass) -----------------------
  // The complaint was fair: soft radial blobs fading to transparent
  // read as blurry gradient mush with no focal point. These helpers
  // give every gradient engine the same three things microstock
  // reviewers look for: a defined focal shape with a real edge, real
  // contrast (deep darks against clean brights, not muddy mid-tones),
  // and fine grain so smooth gradients never band.
  function lumOf(hex) {
    var r = parseInt(hex.slice(1, 3), 16);
    var g = parseInt(hex.slice(3, 5), 16);
    var b = parseInt(hex.slice(5, 7), 16);
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }
  // Hue in degrees (0-360) for a hex colour; achromatic colours
  // return 0. Used by the gold-tone rules below.
  function hueOf(hex) {
    var r = parseInt(hex.slice(1, 3), 16), g = parseInt(hex.slice(3, 5), 16), b = parseInt(hex.slice(5, 7), 16);
    var mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    if (mx === mn) return 0;
    var dd = mx - mn;
    var h = mx === r ? ((g - b) / dd) % 6 : mx === g ? (b - r) / dd + 2 : (r - g) / dd + 4;
    h *= 60; if (h < 0) h += 360;
    return h;
  }
  function darkestColor(p) {
    var best = p.colors[0], bl = 1e9;
    for (var i = 0; i < p.colors.length; i++) {
      var l = lumOf(p.colors[i]);
      if (l < bl) { bl = l; best = p.colors[i]; }
    }
    return best;
  }
  function lightestColor(p) {
    var best = p.colors[0], bl = -1;
    for (var i = 0; i < p.colors.length; i++) {
      var l = lumOf(p.colors[i]);
      if (l > bl) { bl = l; best = p.colors[i]; }
    }
    return best;
  }
  // Shade a hex colour toward white (amt > 0) or black (amt < 0);
  // returns a hex string, so the result can feed back into gradients
  // and hexToRgba. Used by the contrast floors (natureSky sky, bokeh
  // circles) that need a deeper version of a pale palette colour.
  function shadeHex(hex, amt) {
    var r = parseInt(hex.slice(1, 3), 16);
    var g = parseInt(hex.slice(3, 5), 16);
    var b = parseInt(hex.slice(5, 7), 16);
    function ch(v) { return ('0' + Math.max(0, Math.min(255, Math.round(v))).toString(16)).slice(-2); }
    if (amt >= 0) {
      r = r + (255 - r) * amt; g = g + (255 - g) * amt; b = b + (255 - b) * amt;
    } else {
      r = r * (1 + amt); g = g * (1 + amt); b = b * (1 + amt);
    }
    return '#' + ch(r) + ch(g) + ch(b);
  }
  // ---- focal / layout contrast rules (Dec 2026 round 3) -------------
  // The layout focal cluster (ring + core dot) was the single biggest
  // remaining quality risk, so its colour and placement now follow
  // three general rules instead of one-off hacks per engine:
  //   (a) it must CONTRAST with the ground it sits on — never
  //       near-black on a dark ground, never near-white on a light
  //       one. pickFocalColor estimates the ground's luminance from
  //       the engine (engines with a hard-coded dark ground, and
  //       goldFrame's ivory ground, are known; everything else uses
  //       the palette mean) and picks the palette colour farthest in
  //       luminance from that ground;
  //   (b) it must never be the single incongruous bright colour on a
  //       monochrome engine — gold engines only ever receive
  //       gold/warm palettes (GOLD_SAFE_PALETTES, enforced in
  //       paletteFor), so the focal can never be bright blue on gold;
  //   (c) it is never drawn where the engine already has its own
  //       strong focal — natureSky's sun — so NO_LAYOUT_FOCAL_ENGINES
  //       skip the cluster entirely (the wash still applies).
  // Engines whose ground is a flat solid (minimalQuiet) also skip the
  // quiet wash: on a flat ground the wash's footprint reads as a
  // soft-edged rectangle, however well it fades.
  var DARK_GROUND_ENGINES = ['grainyMeshAurora', 'meshGradient', 'neonNoir',
    'neonStreaks', 'spaceStars', 'techNetwork', 'lightTrails', 'luxuryGold',
    'luxuryDeco', 'radialGradient', 'bokehGlitter'];
  var LIGHT_GROUND_ENGINES = ['goldFrame'];
  var NO_LAYOUT_FOCAL_ENGINES = ['natureSky', 'dotsGrid',
    // Dec 2026 quality round 2 — material/texture engines get NO
    // layout focal at all. A glow disc or a dot on a paper/plaster
    // surface reads as a stain, a bruise or a speck of dirt, never
    // as a focal: paper #10's single dark dot read as dirt, and the
    // glow disc was the dark central blob on ~9 of 20 Paper designs.
    // They also skip the quiet wash entirely (see the early return
    // at the top of applyLayout) — the wash pool is the other half
    // of the same blob.
    'textureNoise', 'tactileTexture', 'minimalQuiet'];
  // Dec 2026 quality round — engines that already draw their OWN
  // focal (orb / ring / sun / moon / hero disc) must not ALSO get a
  // layout focal on top: the double focal is the stamped ring+dot
  // in the user's batches. These engines get, at most, a faint
  // glow (see applyLayout); never a ring or a dot from the layout.
  // Dec 2026 quality round 2 — material/texture engines get NO
  // layout treatment at all (see NO_LAYOUT_TREATMENT_ENGINES):
  // no wash AND no focal. They sit in this list too so the focal
  // code is never reached for them even if the early return moves.
  var NO_LAYOUT_TREATMENT_ENGINES = ['textureNoise', 'tactileTexture', 'minimalQuiet'];
  var OWN_FOCAL_ENGINES = ['linearGradient', 'meshGradient',
    'radialGradient', 'wave', 'bokeh', 'bokehGlitter', 'luxuryGold',
    'goldFrame', 'luxuryDeco', 'grainyMeshAurora', 'pastelWatercolour',
    'blueHour', 'neonNoir', 'warmEarth',
    // Dec 2026 quality round 2 — liquidChrome's hero spheres ARE
    // its focal. A layout ring landing on a sphere reads as a
    // mistake (probe #8), so it joins the glow-only-or-nothing set:
    // never a ring or a dot from the layout.
    'liquidChrome'];
  var FLAT_GROUND_ENGINES = ['minimalQuiet'];
  var GOLD_ENGINES = ['luxuryGold', 'goldFrame', 'luxuryDeco'];
  // Palettes a gold engine may use: the lightest colour must be warm
  // gold/amber/cream/rose or true white, and no bright (lum > 150)
  // colour may be a saturated cool (blue/cyan/green/violet) — so the
  // focal, and any palette-coloured secondary marks, stay gold, warm
  // or neutral on a gold design. Verified by hue/luminance audit of
  // all 88 palettes (Dec 2026 round 3); palette 5 Midnight (lightest
  // sky-blue #7dd3fc) is excluded, as are all other blue palettes.
  var GOLD_SAFE_PALETTES = [1, 4, 8, 9, 10, 13, 16, 21, 62, 63, 67, 68,
    71, 72, 74, 75, 76, 77, 78, 84, 85, 87];
  function pickFocalColor(p, engine) {
    var groundLum;
    if (DARK_GROUND_ENGINES.indexOf(engine) >= 0) groundLum = 25;
    else if (LIGHT_GROUND_ENGINES.indexOf(engine) >= 0) groundLum = 240;
    else {
      var tot = 0;
      for (var i = 0; i < p.colors.length; i++) tot += lumOf(p.colors[i]);
      groundLum = tot / p.colors.length;
    }
    var best = p.colors[0], bestD = -1;
    for (var j = 0; j < p.colors.length; j++) {
      var d = Math.abs(lumOf(p.colors[j]) - groundLum);
      if (d > bestD) { bestD = d; best = p.colors[j]; }
    }
    // Rule (b) defence in depth: gold engines draw only gold, so a
    // cool-hued focal (blue/cyan/green/violet, e.g. palette 5's
    // sky-blue #7dd3fc) is the single incongruous bright mark on the
    // design. paletteFor already keeps blue palettes away from gold
    // engines, but a design record can still carry one (old records,
    // forced renders), so the focal itself is harmonised here. v4:
    // pink/magenta/red are excluded too — Rose Gold palettes put a
    // pink focal ring (and, via warmAccentColor, a magenta frame
    // line) on gold, which reads as incongruous, not rose-gold. So
    // any saturated focal whose hue is OUTSIDE the gold band
    // (25-60°) is replaced by gold — light gold on a dark gold
    // ground, deep gold on a light one. Near-neutral colours (low
    // saturation) are left alone.
    if (GOLD_ENGINES.indexOf(engine) >= 0) {
      var r = parseInt(best.slice(1, 3), 16), gg = parseInt(best.slice(3, 5), 16), bb = parseInt(best.slice(5, 7), 16);
      var mx = Math.max(r, gg, bb), mn = Math.min(r, gg, bb);
      var hue = hueOf(best);
      if ((mx - mn) > 25 && (hue < 25 || hue > 60)) {
        best = groundLum < 128 ? '#fde68a' : '#b08d3c';
      }
    }
    return best;
  }
  // Fine seeded grain over the whole frame. Count scales with area so
  // thumbnails and 5000px exports get the same texture density; the
  // speckle size scales with w so it stays fine at export size.
  function addGrain(ctx, w, h, rng, density, alphaMax) {
    var n = Math.floor((w * h) / 900 * (density || 1));
    if (n > 40000) n = 40000;
    var gs = Math.max(1, w / 2400);
    for (var i = 0; i < n; i++) {
      ctx.globalAlpha = range(rng, 0.03, alphaMax || 0.14);
      ctx.fillStyle = rng() < 0.5 ? '#000000' : '#ffffff';
      ctx.fillRect(rng() * w, rng() * h, gs * range(rng, 0.6, 1.6), gs * range(rng, 0.6, 1.6));
    }
    ctx.globalAlpha = 1;
  }
  // An integrated focal glow: a soft halo in the body colour, then a
  // disc that is solid in the middle and feathers out over its outer
  // ~20%, so the shape belongs to the artwork. NO crisp rim and NO
  // white core — the old white-rimmed disc (alpha 0.95 + '#ffffff'
  // stroke) is what read as a pasted-on sticker in every sample.
  // `rimColor` is kept in the signature for the existing callers but
  // is deliberately ignored: a hard rim is never drawn any more.
  function focalOrb(ctx, x, y, r, bodyColor, rimColor, alpha) {
    var a = alpha == null ? 0.8 : alpha;
    ctx.save();
    // Halo: the orb's colour bleeding softly into its surroundings.
    var glow = ctx.createRadialGradient(x, y, 0, x, y, r * 2.4);
    glow.addColorStop(0, hexToRgba(bodyColor, 0.32 * a));
    glow.addColorStop(0.55, hexToRgba(bodyColor, 0.12 * a));
    glow.addColorStop(1, hexToRgba(bodyColor, 0));
    ctx.fillStyle = glow;
    ctx.beginPath(); ctx.arc(x, y, r * 2.4, 0, Math.PI * 2); ctx.fill();
    // Disc: solid core, feathered edge.
    var disc = ctx.createRadialGradient(x, y, 0, x, y, r);
    disc.addColorStop(0, hexToRgba(bodyColor, 0.92 * a));
    disc.addColorStop(0.78, hexToRgba(bodyColor, 0.92 * a));
    disc.addColorStop(1, hexToRgba(bodyColor, 0));
    ctx.fillStyle = disc;
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
    ctx.globalAlpha = 1;
  }
  // A clean ring (no fill) — a second kind of defined focal shape.
  function focalRing(ctx, x, y, r, color, alpha, lineW) {
    ctx.save();
    ctx.globalAlpha = alpha == null ? 0.8 : alpha;
    ctx.strokeStyle = color;
    ctx.lineWidth = lineW || Math.max(2, r * 0.06);
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.stroke();
    ctx.restore();
    ctx.globalAlpha = 1;
  }

  // 31 style engines. All coordinates are relative to w/h, so a design
  // renders identically at thumbnail size and at full export size.
  var ENGINES = {
    linearGradient: function (ctx, w, h, p, rng, detail) {
      // Dec 2026 quality round — the old engine ALWAYS drew the same
      // thing: a diagonal gradient + one thick hard-edged diagonal
      // band + its own focal ring near the band, so every Linear
      // Gradient design was the same template. Now four composition
      // modes are rolled per design, and the engine draws NO focal
      // ring of its own (focals come only from the varied layout
      // system, or from nothing — see applyLayout).
      var angle = rng() * Math.PI;
      var x1 = w / 2 - Math.cos(angle) * w / 2, y1 = h / 2 - Math.sin(angle) * h / 2;
      var x2 = w / 2 + Math.cos(angle) * w / 2, y2 = h / 2 + Math.sin(angle) * h / 2;
      var bright = lightestColor(p), dark = darkestColor(p);
      var mid = p.colors[1];
      var t1 = range(rng, 0.28, 0.38), t2 = range(rng, 0.62, 0.72);
      var g = ctx.createLinearGradient(x1, y1, x2, y2);
      g.addColorStop(0, dark);
      g.addColorStop(t1 - 0.05, dark);
      g.addColorStop(t1 + 0.05, mid);
      g.addColorStop(t2 - 0.05, mid);
      g.addColorStop(t2 + 0.05, bright);
      g.addColorStop(1, bright);
      ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
      var mode = rng();
      if (mode < 0.30) {
        // Mode A — band (~30%): a diagonal band, but the angle varies
        // WIDELY (including steep / near-vertical), position and
        // width vary, it is sometimes soft-edged (feathered) instead
        // of hard-edged, and sometimes two thin bands instead of
        // one thick one.
        var bandY = h * range(rng, 0.3, 0.7);
        var bandAng = range(rng, -1.2, 1.2);
        var soft = rng() < 0.5;
        var twoBands = rng() < 0.35;
        var bands = [{ y: bandY, h: h * range(rng, 0.05, 0.14) }];
        if (twoBands) bands.push({ y: bandY + h * range(rng, 0.14, 0.3) * (rng() < 0.5 ? 1 : -1), h: h * range(rng, 0.02, 0.05) });
        for (var bi = 0; bi < bands.length; bi++) {
          var bY = bands[bi].y, bH = bands[bi].h;
          ctx.save();
          ctx.translate(w / 2, bY);
          ctx.rotate(bandAng);
          if (soft) {
            var bg2 = ctx.createLinearGradient(0, -bH / 2, 0, bH / 2);
            bg2.addColorStop(0, hexToRgba(bright, 0));
            bg2.addColorStop(0.35, hexToRgba(bright, 0.85));
            bg2.addColorStop(0.65, hexToRgba(bright, 0.85));
            bg2.addColorStop(1, hexToRgba(bright, 0));
            ctx.fillStyle = bg2;
          } else {
            ctx.globalAlpha = 0.9;
            ctx.fillStyle = bright;
          }
          ctx.fillRect(-w * 0.7, -bH / 2, w * 1.4, bH);
          if (!soft) {
            ctx.globalAlpha = 0.85;
            ctx.fillStyle = dark;
            ctx.fillRect(-w * 0.7, bH / 2 - Math.max(2, bH * 0.12), w * 1.4, Math.max(2, bH * 0.12));
          }
          ctx.restore();
        }
        ctx.globalAlpha = 1;
      } else if (mode < 0.60) {
        // Mode B — zones (~30%): multi-zone gradient with NO band at
        // all — zones + soft sheen + grain only.
      } else if (mode < 0.80) {
        // Mode C — glow (~20%): one or two large soft glow discs on
        // the gradient ground, no band.
        var nGlow = rangeInt(rng, 1, 2);
        for (var gi = 0; gi < nGlow; gi++) {
          blob(ctx, w * range(rng, 0.2, 0.8), h * range(rng, 0.2, 0.8),
            Math.min(w, h) * range(rng, 0.22, 0.38),
            rng() < 0.5 ? bright : mid, range(rng, 0.25, 0.4));
        }
      } else {
        // Mode D — split (~20%): two-tone split with a soft feathered
        // seam (vertical or horizontal), no band.
        var vertical = rng() < 0.5;
        var seam = vertical ? w * range(rng, 0.35, 0.65) : h * range(rng, 0.35, 0.65);
        var feather = (vertical ? w : h) * range(rng, 0.08, 0.16);
        var splitCol = rng() < 0.5 ? bright : mid;
        var sg = vertical
          ? ctx.createLinearGradient(seam - feather, 0, seam + feather, 0)
          : ctx.createLinearGradient(0, seam - feather, 0, seam + feather);
        sg.addColorStop(0, hexToRgba(splitCol, 0));
        sg.addColorStop(0.5, hexToRgba(splitCol, 0.55));
        sg.addColorStop(1, hexToRgba(splitCol, 0.85));
        ctx.fillStyle = sg;
        if (vertical) ctx.fillRect(seam - feather, 0, w - seam + feather, h);
        else ctx.fillRect(0, seam - feather, w, h - seam + feather);
      }
      // A few soft white sheen ellipses, kept faint so they read as light.
      ctx.globalAlpha = 0.14; ctx.fillStyle = '#ffffff';
      for (var i = 0; i < Math.max(1, Math.round(2 * detail)); i++) {
        ctx.beginPath();
        ctx.ellipse(rng() * w, rng() * h, w * range(rng, 0.15, 0.35), h * range(rng, 0.04, 0.1), rng() * 3, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
      addGrain(ctx, w, h, rng, 0.7, 0.12);
    },
    radialGradient: function (ctx, w, h, p, rng, detail) {
      // Quality pass: dark ground, then a glow disc with a HELD core
      // (full colour out to ~45% radius, so the disc has a visible
      // edge instead of fading from the centre), plus one solid focal
      // orb with a crisp rim and stronger, thicker rings.
      ctx.fillStyle = darkestColor(p); ctx.fillRect(0, 0, w, h);
      var cx = w * range(rng, 0.25, 0.75), cy = h * range(rng, 0.25, 0.75);
      var bright = lightestColor(p);
      var g = ctx.createRadialGradient(cx, cy, 0, cx, cy, Math.max(w, h) * range(rng, 0.45, 0.7));
      g.addColorStop(0, bright);
      g.addColorStop(0.45, p.colors[1]);
      g.addColorStop(0.62, p.colors[1]);
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
      // Solid focal orb with a defined edge, offset from the glow centre.
      var ox = cx + range(rng, -w * 0.18, w * 0.18), oy = cy + range(rng, -h * 0.18, h * 0.18);
      focalOrb(ctx, ox, oy, Math.min(w, h) * range(rng, 0.1, 0.16), bright, '#ffffff', 0.95);
      // Fewer, stronger rings with a real stroke weight.
      ctx.strokeStyle = 'rgba(255,255,255,0.6)'; ctx.lineWidth = Math.max(2, w * 0.003);
      for (var i = 0; i < Math.max(2, Math.round(3 * detail)); i++) {
        ctx.beginPath();
        ctx.arc(cx, cy, (i + 1) * Math.max(w, h) * 0.14, 0, Math.PI * 2);
        ctx.stroke();
      }
      addGrain(ctx, w, h, rng, 0.7, 0.12);
      ctx.globalAlpha = 1;
    },
    meshGradient: function (ctx, w, h, p, rng, detail) {
      // Quality pass (the worst offender): dark palette ground so the
      // zones read as light on dark instead of grey-on-grey; each
      // colour zone is a radial blob that HOLDS its colour to ~55% of
      // its radius and only then fades, so zones have visible cores
      // and edges; alphas are higher so colours stay clean instead of
      // blending into mud; one solid focal orb with a crisp rim anchors
      // the composition; grain kills banding.
      // Dec 2026 v3 second pass: with a LIGHT palette the darkest
      // ground colour is still mid-tone, so light blobs wash out
      // into a pale blank (seen in the v3 test renders). When the
      // darkest colour is light, a black veil deepens the ground
      // first. The focal orb uses the palette colour farthest
      // in luminance from the palette mean, so the focal is visible
      // on light grounds too (lightest-on-light was invisible).
      ctx.fillStyle = darkestColor(p); ctx.fillRect(0, 0, w, h);
      var meshMean = 0;
      for (var mi = 0; mi < p.colors.length; mi++) meshMean += lumOf(p.colors[mi]);
      meshMean /= p.colors.length;
      // When the palette is light overall (e.g. Ocean, mean ~137)
      // the darkest ground colour is still mid-tone, so light blobs
      // at 0.85-1.0 alpha wash the frame into a pale blank. A black
      // veil deepens the stage first, so the colour zones pop.
      if (meshMean > 120) {
        ctx.save();
        ctx.globalAlpha = 0.32;
        ctx.fillStyle = '#000000';
        ctx.fillRect(0, 0, w, h);
        ctx.restore();
      }
      // Focal colour: darkest on a light palette, lightest on a dark
      // one — the colour that contrasts with the ground the blobs
      // actually sit on. (Max-distance-from-mean picked the lightest
      // colour for light palettes, which vanished into the pale blobs.)
      var meshFocal = (meshMean > 130) ? darkestColor(p) : lightestColor(p);
      var n = Math.max(3, Math.round(5 * detail));
      for (var i = 0; i < n; i++) {
        var x = rng() * w, y = rng() * h, r = Math.max(w, h) * range(rng, 0.28, 0.55);
        var g = ctx.createRadialGradient(x, y, 0, x, y, r);
        var c = pick(p.colors, rng);
        g.addColorStop(0, c);
        g.addColorStop(0.55, c);
        g.addColorStop(0.82, hexToRgba(c, 0.45));
        g.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.globalAlpha = range(rng, 0.85, 1);
        ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
      }
      ctx.globalAlpha = 1;
      // Focal orb ONLY. Dec 2026 quality round 2 — the thin accent
      // ring that used to echo the orb is DELETED: orb + ring together
      // was the old ring+dot stamp again (3D batch #10/#14/#15/#16,
      // abstract-spot #6). A ring may replace the orb, never
      // accompany it.
      var fx = w * range(rng, 0.3, 0.7), fy = h * range(rng, 0.3, 0.7);
      focalOrb(ctx, fx, fy, Math.min(w, h) * range(rng, 0.12, 0.19), meshFocal, '#ffffff', 0.95);
      addGrain(ctx, w, h, rng, 1, 0.14);
      ctx.globalAlpha = 1;
    },
    wave: function (ctx, w, h, p, rng, detail) {
      fillBase(ctx, w, h, p, rng);
      var layers = Math.max(2, Math.round(4 * detail));
      for (var l = 0; l < layers; l++) {
        ctx.fillStyle = p.colors[l % p.colors.length];
        ctx.globalAlpha = 0.75 - l * 0.1;
        ctx.beginPath();
        ctx.moveTo(0, h);
        var baseY = h * (0.25 + l * 0.18);
        var amp = h * range(rng, 0.05, 0.12);
        var freq = range(rng, 1.5, 3.5);
        for (var x = 0; x <= w; x += w / 60) {
          ctx.lineTo(x, baseY + Math.sin((x / w) * Math.PI * freq + l) * amp);
        }
        ctx.lineTo(w, h); ctx.closePath(); ctx.fill();
        // Crisp crest line on each wave so layers read as shapes, not smears.
        ctx.globalAlpha = 0.5;
        ctx.strokeStyle = l % 2 === 0 ? '#ffffff' : darkestColor(p);
        ctx.lineWidth = Math.max(1.5, h * 0.003);
        ctx.beginPath();
        for (var x2 = 0; x2 <= w; x2 += w / 60) {
          var yy = baseY + Math.sin((x2 / w) * Math.PI * freq + l) * amp;
          if (x2 === 0) ctx.moveTo(x2, yy); else ctx.lineTo(x2, yy);
        }
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
      // Focal sun disc with a defined edge above the waves.
      focalOrb(ctx, w * range(rng, 0.2, 0.8), h * range(rng, 0.12, 0.3),
        Math.min(w, h) * range(rng, 0.07, 0.11), lightestColor(p), '#ffffff', 0.95);
      addGrain(ctx, w, h, rng, 0.5, 0.1);
    },
    geometricPattern: function (ctx, w, h, p, rng, detail) {
      ctx.fillStyle = p.colors[0]; ctx.fillRect(0, 0, w, h);
      var cell = Math.max(w, h) / (range(rng, 8, 14) * detail);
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
    dotsGrid: function (ctx, w, h, p, rng, detail) {
      // Dec 2026 v3 — full rework. The v2 grid was mid-grey dots on a
      // mid-grey gradient (no contrast) with a uniform field, and the
      // layout's centre pool read as a smudged dark rectangle. Now:
      // a FLAT high-contrast ground (light dots on the darkest colour,
      // or dark dots on the lightest — never grey on grey), dots that
      // are big and dense around ONE focal anchor and shrink/sparse
      // away from it, real size variation, and a few large accent dots
      // in a second palette colour near the anchor, so the field feels
      // designed instead of like a spreadsheet.
      var dark = darkestColor(p), light = lightestColor(p);
      var lightGround = rng() < 0.5;
      ctx.fillStyle = lightGround ? light : dark;
      ctx.fillRect(0, 0, w, h);
      // Subtle tonal depth: two large soft zones in a mid palette
      // colour at low alpha, so the flat ground is not dead — but
      // kept faint so the dots keep their contrast.
      var midC = p.colors[1];
      blob(ctx, w * range(rng, 0.1, 0.4), h * range(rng, 0.1, 0.5), Math.max(w, h) * 0.45, midC, lightGround ? 0.10 : 0.16);
      blob(ctx, w * range(rng, 0.6, 0.9), h * range(rng, 0.5, 0.9), Math.max(w, h) * 0.4, midC, lightGround ? 0.08 : 0.14);
      var dotCol = lightGround ? dark : light;
      var ax = w * range(rng, 0.3, 0.7), ay = h * range(rng, 0.3, 0.7);
      var maxD = Math.max(w, h) * 0.75;
      var step = Math.max(w, h) / (range(rng, 14, 20) * detail);
      // Accent colour for the big dots near the anchor. Dec 2026 v5:
      // the old accent was any palette colour that was neither ground
      // nor dot colour, so a bright green accent landed on a maroon
      // ground and clashed. The accent is now the palette colour
      // CLOSEST IN HUE to the most saturated of the ground / dot
      // colours (an analogous colour, never a complement clash) —
      // hue is only meaningful on a chromatic reference, so when the
      // ground is near-achromatic (e.g. a pale ground) the dot
      // colour's hue is the reference instead. If no palette colour
      // sits within ~45° of that hue, the accent is a lighter tint
      // (darker shade, on a light reference) of the reference colour
      // itself, which always harmonises. The focal glow/core use the
      // same accent, so the anchor cluster is one harmonious mark,
      // not a stray colour.
      var groundCol = lightGround ? light : dark;
      function satOf(hex) {
        var sr = parseInt(hex.slice(1, 3), 16), sg = parseInt(hex.slice(3, 5), 16), sb = parseInt(hex.slice(5, 7), 16);
        return Math.max(sr, sg, sb) - Math.min(sr, sg, sb);
      }
      var refCol = satOf(groundCol) >= satOf(dotCol) ? groundCol : dotCol;
      var refHue = hueOf(refCol);
      var accent = null, bestHueD = 1e9;
      for (var ai = 0; ai < p.colors.length; ai++) {
        var ac = p.colors[ai];
        if (ac === dark || ac === light) continue;
        var hd = Math.abs(hueOf(ac) - refHue);
        if (hd > 180) hd = 360 - hd;
        if (hd < bestHueD) { bestHueD = hd; accent = ac; }
      }
      if (!accent || bestHueD > 45 || satOf(refCol) < 25) {
        accent = shadeHex(refCol, lumOf(refCol) < 128 ? 0.35 : -0.3);
      }
      for (var y = step / 2; y < h; y += step) {
        for (var x = step / 2; x < w; x += step) {
          // Jitter each dot off the strict grid (v3 fix): a perfect
          // lattice still read as a spreadsheet even with size
          // variation. Jittered positions feel hand-placed.
          var jx = x + range(rng, -step * 0.25, step * 0.25);
          var jy = y + range(rng, -step * 0.25, step * 0.25);
          var dx = jx - ax, dy = jy - ay;
          var dist = Math.sqrt(dx * dx + dy * dy) / maxD;
          if (dist > 1) dist = 1;
          // Dense + large near the anchor, sparse + tiny far away.
          if (rng() < dist * 0.75) continue;
          var r = step * (0.34 - dist * 0.22) * range(rng, 0.7, 1.3);
          if (r < step * 0.05) r = step * 0.05;
          var nearAnchor = dist < 0.28;
          ctx.fillStyle = (nearAnchor && rng() < 0.22) ? accent : dotCol;
          ctx.globalAlpha = range(rng, 0.55, 0.95);
          ctx.beginPath(); ctx.arc(jx, jy, r, 0, Math.PI * 2); ctx.fill();
        }
      }
      ctx.globalAlpha = 1;
      // Integrated focal cluster ON the anchor: a big glow, a ring
      // and a core dot in the accent colour, so the anchor reads as
      // the centre of the design rather than a stray speck.
      focalOrb(ctx, ax, ay, Math.min(w, h) * range(rng, 0.07, 0.1), accent, accent, 0.9);
      focalRing(ctx, ax, ay, Math.min(w, h) * range(rng, 0.13, 0.17), dotCol, 0.6);
    },
    textureNoise: function (ctx, w, h, p, rng, detail) {
      // Dec 2026 quality round — REAL paper/plaster. The old engine
      // was a flat fill + speckles + a few bold bezier strokes + a
      // soft band + 4 low-alpha blobs, which with a brown palette
      // rendered as a flat brown blur. Now: one dominant paper tone
      // (restrained colour, slight tonal variation only), fine fibre
      // grain (many short thin strokes in varied directions, low
      // alpha), subtle mottling (large very-low-alpha blotches in
      // slightly lighter/darker tones of the SAME hue family), and a
      // soft irregular edge falloff. NO hard band, NO bold strokes.
      // It must read as a MATERIAL surface, not a colour field.
      var base = p.colors[1];
      ctx.fillStyle = base; ctx.fillRect(0, 0, w, h);
      var baseLum = lumOf(base);
      // Subtle mottling: large blotches in the same hue family,
      // lightened or darkened a little — never a saturated colour
      // field from another part of the palette.
      var mottle = Math.max(5, Math.round(9 * detail));
      for (var mi = 0; mi < mottle; mi++) {
        var tone = shadeHex(base, range(rng, -0.16, 0.16));
        blob(ctx, rng() * w, rng() * h, Math.max(w, h) * range(rng, 0.18, 0.42),
          tone, range(rng, 0.04, 0.09));
      }
      // Fine fibre grain: many short thin strokes in varied
      // directions, low alpha, in the paper tone's lighter/darker
      // shades and a little black/white — never long enough or dark
      // enough to resolve as a line or a scratch.
      var minSide = Math.min(w, h);
      var fibreCount = Math.max(220, Math.round(420 * detail));
      ctx.lineCap = 'round';
      for (var fi = 0; fi < fibreCount; fi++) {
        var fx0 = rng() * w, fy0 = rng() * h;
        var fl = range(rng, w * 0.008, w * 0.045);
        var fa = rng() * Math.PI * 2;
        ctx.save();
        ctx.globalAlpha = range(rng, 0.04, 0.12);
        var fr = rng();
        ctx.strokeStyle = fr < 0.45 ? shadeHex(base, range(rng, 0.12, 0.28))
          : fr < 0.8 ? shadeHex(base, range(rng, -0.28, -0.12))
          : (rng() < 0.5 ? '#FFFFFF' : '#000000');
        ctx.lineWidth = Math.max(1, minSide * 0.001);
        ctx.beginPath();
        ctx.moveTo(fx0, fy0);
        ctx.lineTo(fx0 + Math.cos(fa) * fl, fy0 + Math.sin(fa) * fl);
        ctx.stroke();
        ctx.restore();
      }
      // A few slightly longer, still faint fibres for scale variety.
      for (var fj = 0; fj < Math.max(12, Math.round(30 * detail)); fj++) {
        var gx0 = rng() * w, gy0 = rng() * h;
        var gl = range(rng, w * 0.05, w * 0.12);
        var ga = rng() * Math.PI * 2;
        ctx.save();
        ctx.globalAlpha = range(rng, 0.05, 0.1);
        ctx.strokeStyle = shadeHex(base, rng() < 0.5 ? 0.2 : -0.2);
        ctx.lineWidth = Math.max(1, minSide * 0.0012);
        ctx.beginPath();
        ctx.moveTo(gx0, gy0);
        ctx.lineTo(gx0 + Math.cos(ga) * gl, gy0 + Math.sin(ga) * gl);
        ctx.stroke();
        ctx.restore();
      }
      // Soft irregular edge falloff: the surface darkens (light
      // paper) or lightens (dark paper) very gently toward the
      // edges, with a wobbly boundary — no straight vignette line.
      var edge = ctx.createRadialGradient(
        w / 2, h / 2, Math.min(w, h) * 0.32,
        w / 2, h / 2, Math.max(w, h) * 0.78);
      edge.addColorStop(0, 'rgba(0,0,0,0)');
      edge.addColorStop(1, baseLum > 128 ? 'rgba(0,0,0,0.10)' : 'rgba(255,255,255,0.08)');
      ctx.fillStyle = edge;
      ctx.fillRect(0, 0, w, h);
      addGrain(ctx, w, h, rng, 0.9, 0.12);
      ctx.globalAlpha = 1;
    },
    natureSky: function (ctx, w, h, p, rng, detail) {
      // Dec 2026 v3 — the v2 sky had three defects the user flagged:
      // (a) two BLOWN-OUT pure-white suns/clouds, (b) stray thin
      // horizontal white lines floating across the sky (the clouds'
      // underside strokes), (c) flat triangle mountains with a thin
      // white ridge outline. Now: the sun and clouds use the
      // palette's LIGHTEST colour (never pure white), the cloud
      // underside lines are gone (clouds are soft overlapping puffs
      // only), and the mountains are THREE overlapping ridge layers
      // in distinct tones with atmospheric haze — far (pale, hazy),
      // mid (deeper), near (darkest) — with no white outline.
      var g = ctx.createLinearGradient(0, 0, 0, h);
      // Contrast floor (Dec 2026 round 3): on a light, low-spread
      // palette (e.g. all yellow-green, palette 22) the sky, sun and
      // clouds are nearly the same pale colour — the sun is invisible
      // and the top 60% is one flat wash. When the sun's colour is
      // within ~50 luminance of the sky, or the palette is light
      // overall, the top/middle of the sky is deepened toward dark
      // (the horizon stop is left alone so the ridges keep their
      // separation), so the lightest-colour sun and clouds always
      // read against the sky. On normal-contrast palettes the sky
      // is untouched.
      var skyMean = 0;
      for (var si = 0; si < p.colors.length; si++) skyMean += lumOf(p.colors[si]);
      skyMean /= p.colors.length;
      var light = lightestColor(p), dark = darkestColor(p);
      var skyTop = p.colors[1], skyMid = p.colors[0];
      if (lumOf(light) - lumOf(skyMid) < 50 || skyMean > 155) {
        skyTop = shadeHex(p.colors[1], -0.45);
        skyMid = shadeHex(p.colors[0], -0.35);
      }
      g.addColorStop(0, skyTop); g.addColorStop(0.55, skyMid); g.addColorStop(1, p.colors[2]);
      ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
      // (light/dark already computed above for the contrast floor)
      // Sun / moon: solid disc in the palette's lightest colour, with
      // a soft halo in the same colour — bright, but never blown-out
      // pure white.
      var sx = w * range(rng, 0.6, 0.85), sy = h * range(rng, 0.15, 0.3);
      focalOrb(ctx, sx, sy, Math.max(w, h) * 0.09, light, light, 0.95);
      focalRing(ctx, sx, sy, Math.max(w, h) * 0.16, light, 0.3);
      // Clouds: overlapping soft puffs in the lightest colour, no
      // straight lines anywhere — a cloud is a cluster of blobs.
      // Kept modest in size and alpha (v3 second pass): at the v3
      // sizes they still read as giant blown-out white masses that
      // swallow the sun.
      for (var i = 0; i < Math.max(2, Math.round(5 * detail)); i++) {
        var cx = rng() * w, cy = h * range(rng, 0.1, 0.45), cr = w * range(rng, 0.05, 0.11);
        blob(ctx, cx, cy, cr, light, range(rng, 0.22, 0.38));
        blob(ctx, cx - cr * 0.55, cy + cr * 0.18, cr * 0.62, light, range(rng, 0.18, 0.34));
        blob(ctx, cx + cr * 0.55, cy + cr * 0.22, cr * 0.58, light, range(rng, 0.18, 0.34));
        blob(ctx, cx, cy - cr * 0.3, cr * 0.55, light, range(rng, 0.22, 0.38));
      }
      // Atmospheric haze band just above the horizon, so the far ridge
      // melts into the sky instead of sitting on a hard line. The
      // gradient fades to 0 at BOTH ends — a wash that stops abruptly
      // at full alpha leaves a straight horizontal seam (seen in the
      // v3 test renders).
      var haze = ctx.createLinearGradient(0, h * 0.5, 0, h * 0.72);
      haze.addColorStop(0, hexToRgba(light, 0));
      haze.addColorStop(0.5, hexToRgba(light, 0.28));
      haze.addColorStop(1, hexToRgba(light, 0));
      ctx.fillStyle = haze; ctx.fillRect(0, h * 0.5, w, h * 0.22);
      // Three ridge layers, far to near. Each ridge is a jagged
      // polyline with its own tone; the far ridge is pale and hazy,
      // the near ridge is the darkest palette colour, solid.
      function ridge(baseY, jag, fill) {
        ctx.fillStyle = fill;
        ctx.beginPath(); ctx.moveTo(0, h);
        for (var x = 0; x <= w; x += w / 12) {
          ctx.lineTo(x, h * (baseY + (rng() - 0.5) * jag));
        }
        ctx.lineTo(w, h); ctx.closePath(); ctx.fill();
      }
      ridge(0.60, 0.10, hexToRgba(p.colors[2], 0.55));
      ridge(0.70, 0.14, hexToRgba(dark, 0.75));
      ridge(0.82, 0.12, dark);
      addGrain(ctx, w, h, rng, 0.5, 0.1);
      ctx.globalAlpha = 1;
    },
    luxuryGold: function (ctx, w, h, p, rng, detail) {
      ctx.fillStyle = '#111827'; ctx.fillRect(0, 0, w, h);
      var g = ctx.createLinearGradient(0, 0, w, h);
      g.addColorStop(0, '#78350f'); g.addColorStop(0.5, '#b45309');
      g.addColorStop(0.55, '#fde68a'); g.addColorStop(0.6, '#f59e0b');
      g.addColorStop(1, '#111827');
      ctx.globalAlpha = 0.9; ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
      ctx.globalAlpha = 1;
      // Gold dust, denser than v2, plus a few larger gold flecks.
      for (var i = 0; i < Math.max(80, Math.round(220 * detail)); i++) {
        blob(ctx, rng() * w, rng() * h, range(rng, 1, Math.max(3, w * 0.006)), '#fde68a', range(rng, 0.3, 0.9));
      }
      // Dec 2026 v3: the double gold strokeRect frame is GONE — a
      // rectangular picture frame is never drawn. In its place the
      // interior carries real content: two soft diagonal gold bands
      // and a fan of fine gold arcs radiating from one corner, so
      // the design is a full background, not a framed empty field.
      ctx.save();
      ctx.globalAlpha = 0.5;
      ctx.fillStyle = '#f59e0b';
      ctx.translate(w * range(rng, 0.25, 0.5), h * range(rng, 0.3, 0.6));
      ctx.rotate(range(rng, -0.6, -0.3));
      ctx.fillRect(-w * 0.7, -h * 0.02, w * 1.4, h * 0.04);
      ctx.restore();
      ctx.save();
      ctx.globalAlpha = 0.35;
      ctx.strokeStyle = '#fde68a';
      var fx = rng() < 0.5 ? 0 : w, fy = rng() < 0.5 ? 0 : h;
      for (var a = 0; a < 6; a++) {
        ctx.lineWidth = Math.max(1, w * 0.0012);
        ctx.beginPath();
        ctx.arc(fx, fy, Math.max(w, h) * (0.18 + a * 0.11), 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.restore();
      // Warm glow at the band's centre, so the gold has a focal area.
      blob(ctx, w * range(rng, 0.35, 0.65), h * range(rng, 0.35, 0.65), Math.min(w, h) * 0.22, '#fde68a', 0.35);
      // Dec 2026 v4 — one thin gold frame line (see goldFrame): the
      // interior already carries bands, arcs, dust and a glow, so
      // the line reads as a designed finish, not an empty poster.
      drawFrameLine(ctx, w, h, warmAccentColor(p), 0.85);
      ctx.globalAlpha = 1;
    },
    bokeh: function (ctx, w, h, p, rng, detail) {
      // Contrast floor for light palettes (Dec 2026 round 3): on a
      // light palette (e.g. Pastel, palette 6, mean lum 186) the pale
      // circles and the pale hero orb sit on a huge pale-pink disc
      // and are nearly invisible, leaving ~70% flat void. On light
      // palettes the ground is the darkest colour, the centre disc
      // is smaller and semi-transparent so the dark ground shows
      // through, and every circle / the hero use DEEPENED versions
      // of the pale colours at higher alpha, so the bokeh is always
      // clearly visible. Dark palettes are untouched.
      var bokMean = 0;
      for (var bi = 0; bi < p.colors.length; bi++) bokMean += lumOf(p.colors[bi]);
      bokMean /= p.colors.length;
      var lightPal = bokMean > 150;
      ctx.fillStyle = lightPal ? darkestColor(p) : (p.colors[3] || '#111827');
      ctx.fillRect(0, 0, w, h);
      var g = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, Math.max(w, h) * (lightPal ? 0.5 : 0.7));
      g.addColorStop(0, p.colors[0]); g.addColorStop(0.55, p.colors[0]); g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.save();
      if (lightPal) ctx.globalAlpha = 0.55;
      ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
      ctx.restore();
      // One hero orb: large, soft, no rim — the focal point. (Dec 2026
      // v2: the old white ring around it read as a pasted sticker.)
      var hx = w * range(rng, 0.3, 0.7), hy = h * range(rng, 0.25, 0.6);
      var hr = Math.max(w, h) * range(rng, 0.14, 0.2);
      var heroCol = lightPal ? shadeHex(p.colors[0], -0.32) : lightestColor(p);
      var hg = ctx.createRadialGradient(hx, hy, 0, hx, hy, hr);
      hg.addColorStop(0, heroCol);
      hg.addColorStop(0.6, lightPal ? shadeHex(pick(p.colors, rng), -0.3) : pick(p.colors, rng));
      hg.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.globalAlpha = 0.9; ctx.fillStyle = hg;
      ctx.beginPath(); ctx.arc(hx, hy, hr, 0, Math.PI * 2); ctx.fill();
      ctx.globalAlpha = 1;
      // Bokeh circles CLUSTERED around the hero orb (size-graded: big
      // near the anchor, small far away), instead of uniform random
      // across the whole frame. No white stroke rings — the old rings
      // on every circle are what made the purple bokeh sample look
      // like scattered stickers.
      var spread = Math.max(w, h) * 0.55;
      var nB = Math.max(15, Math.round(40 * detail));
      // Bokeh circles never use the palette's DARKEST colour (Dec 2026
      // v2): a dark disc on a light ground reads as a dirt spot / hole,
      // not as bokeh. Only the lighter colours become circles.
      var darkC = darkestColor(p);
      var bokehCols = p.colors.filter(function (c) { return c !== darkC; });
      if (!bokehCols.length) bokehCols = p.colors;
      for (var i = 0; i < nB; i++) {
        var ang = rng() * Math.PI * 2;
        var dist = Math.pow(rng(), 0.6) * spread;
        var bx = hx + Math.cos(ang) * dist, by = hy + Math.sin(ang) * dist;
        if (bx < 0 || bx > w || by < 0 || by > h) continue;
        var br = Math.max(w, h) * range(rng, 0.02, 0.09) * (1.25 - dist / spread * 0.7);
        // Light palette: circles use deepened colours at higher alpha
        // (pale-on-pale was invisible); a few use the darkest colour,
        // which on a light ground reads as deep bokeh, not a hole.
        var bcol = (lightPal && rng() < 0.15) ? darkC : pick(bokehCols, rng);
        if (lightPal) bcol = shadeHex(bcol, -0.35);
        blob(ctx, bx, by, br, bcol, lightPal ? range(rng, 0.5, 0.85) : range(rng, 0.25, 0.65));
      }
      ctx.globalAlpha = 1;
      addGrain(ctx, w, h, rng, 0.5, 0.1);
    },
    spaceStars: function (ctx, w, h, p, rng, detail) {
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
      for (var i = 0; i < Math.max(80, Math.round(260 * detail)); i++) {
        ctx.globalAlpha = range(rng, 0.3, 1);
        ctx.fillStyle = rng() < 0.85 ? '#ffffff' : pick(p.colors, rng);
        var s = range(rng, 0.5, Math.max(1.5, w * 0.002));
        ctx.fillRect(rng() * w, rng() * h, s, s);
      }
      ctx.globalAlpha = 1;
    },
    techNetwork: function (ctx, w, h, p, rng, detail) {
      // Dec 2026 v5 — the v2 network clustered all nodes around 1-2
      // anchors, leaving ~60% of the frame an empty dark void when it
      // was the primary. Now the nodes fill the frame: a jittered
      // grid spans the whole canvas, with one denser anchor cluster
      // kept for a centre of gravity — so the mesh reads across the
      // full design. The flat ground is now a subtle radial gradient
      // (lighter core, dark edges) for depth.
      var gg = ctx.createRadialGradient(w * 0.5, h * 0.45, 0, w * 0.5, h * 0.45, Math.max(w, h) * 0.75);
      gg.addColorStop(0, '#16283f');
      gg.addColorStop(0.6, '#0e1a2c');
      gg.addColorStop(1, '#0b1220');
      ctx.fillStyle = gg; ctx.fillRect(0, 0, w, h);
      var n = Math.max(12, Math.round(28 * detail));
      var nodes = [];
      // ~60% of nodes on a jittered grid across the whole frame.
      var gridN = Math.round(n * 0.6);
      var gCols = Math.ceil(Math.sqrt(gridN * (w / h)));
      var gRows = Math.ceil(gridN / gCols);
      var cw = w / gCols, ch = h / gRows;
      for (var gi = 0; gi < gridN; gi++) {
        var gx = (gi % gCols) * cw + cw * range(rng, 0.15, 0.85);
        var gy = Math.floor(gi / gCols) * ch + ch * range(rng, 0.15, 0.85);
        nodes.push({ x: Math.max(0, Math.min(w, gx)), y: Math.max(0, Math.min(h, gy)) });
      }
      // The rest clustered around one anchor, for density variation.
      var an = { x: rng() * w, y: rng() * h };
      var spread = Math.max(w, h) * 0.3;
      for (var ci = gridN; ci < n; ci++) {
        var na = rng() * Math.PI * 2, nd = Math.pow(rng(), 0.6) * spread;
        nodes.push({ x: Math.max(0, Math.min(w, an.x + Math.cos(na) * nd)), y: Math.max(0, Math.min(h, an.y + Math.sin(na) * nd)) });
      }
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
    },
    // ---- 4 new engines (from the owner's reference images) ----
    neonStreaks: function (ctx, w, h, p, rng, detail) {
      // Dec 2026 quality round — the old engine drew random scattered
      // coloured lines with no shared direction, so batches read as
      // confetti, not light. Now every streak shares ONE ORIGIN (a
      // light source on one edge or just off-frame) and ONE flow
      // direction with variation, plus a soft core glow at the
      // source — light emanating from a point, not scattered lines.
      var dark = darkestColor(p);
      ctx.fillStyle = shadeHex(dark, -0.25); ctx.fillRect(0, 0, w, h);
      var neon = ['#ff2db4', '#50b4ff', '#a855f7', '#3ce0ff', '#ff5a78', '#22d3ee'];
      // Dec 2026 quality round 2 — the old fan was ONE template:
      // same spread (±0.35), same count (80), same lengths, same
      // widths, all six neon colours every time, so same-edge fans
      // on the modal palette were near-identical (3D batch #5/#8/
      // #13). The edge roll itself is uniform (rangeInt 0-3); the
      // repetition came from everything else being fixed. Now the
      // fan's whole character is rolled once per design: spread,
      // count, length scale, width scale, and a 3-colour neon
      // sub-palette drawn from the six, so two fans from the same
      // edge no longer look like copies.
      var spreadHalf = range(rng, 0.15, 0.6);
      var fanCount = Math.max(25, Math.round(range(rng, 45, 120) * detail));
      var fanLenScale = range(rng, 0.7, 1.3);
      var fanWidthScale = range(rng, 0.7, 1.5);
      var fanNeon = [];
      var neonPool = neon.slice();
      for (var ni = 0; ni < 3; ni++) {
        fanNeon.push(neonPool.splice(Math.floor(rng() * neonPool.length), 1)[0]);
      }
      // Light source: one edge (or just off-frame), never the centre.
      // ~25% of the time the source sits exactly in a corner, so the
      // fan reads as light entering from the corner; otherwise the
      // position along the edge now spans almost the whole edge
      // (was 0.2-0.8), so apexes do not cluster mid-edge.
      var edge = rangeInt(rng, 0, 3);
      var sx, sy, baseAng;
      if (rng() < 0.25) {
        var corner = rangeInt(rng, 0, 3);
        if (corner === 0) { sx = -w * 0.03; sy = -h * 0.03; baseAng = Math.PI / 4; }
        else if (corner === 1) { sx = w * 1.03; sy = -h * 0.03; baseAng = Math.PI * 3 / 4; }
        else if (corner === 2) { sx = -w * 0.03; sy = h * 1.03; baseAng = -Math.PI / 4; }
        else { sx = w * 1.03; sy = h * 1.03; baseAng = -Math.PI * 3 / 4; }
      } else if (edge === 0) { sx = -w * 0.08; sy = h * range(rng, 0.05, 0.95); baseAng = 0; }
      else if (edge === 1) { sx = w * 1.08; sy = h * range(rng, 0.05, 0.95); baseAng = Math.PI; }
      else if (edge === 2) { sx = w * range(rng, 0.05, 0.95); sy = -h * 0.08; baseAng = Math.PI / 2; }
      else { sx = w * range(rng, 0.05, 0.95); sy = h * 1.08; baseAng = -Math.PI / 2; }
      var nStreaks = fanCount;
      for (var i = 0; i < nStreaks; i++) {
        // Shared flow direction: the base angle ± the design's own
        // spread, so fans differ in width as well as direction.
        var ang = baseAng + range(rng, -spreadHalf, spreadHalf);
        var len = Math.max(w, h) * range(rng, 0.3, 1.3) * fanLenScale;
        // Start near the source (small jitter, so the streaks do not
        // all begin on one aligned line) and run in the shared
        // direction.
        var x0 = sx + Math.cos(ang) * range(rng, 0, w * 0.12) + range(rng, -w * 0.03, w * 0.03);
        var y0 = sy + Math.sin(ang) * range(rng, 0, h * 0.12) + range(rng, -h * 0.03, h * 0.03);
        var x1 = x0 + Math.cos(ang) * len;
        var y1 = y0 + Math.sin(ang) * len;
        var col = rng() < 0.6 ? pick(fanNeon, rng) : pick(p.colors, rng);
        var lw = range(rng, 1.5, 7) * fanWidthScale;
        ctx.strokeStyle = col;
        ctx.globalAlpha = 0.25; ctx.lineWidth = lw * 4;
        ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke();
        ctx.globalAlpha = 0.6; ctx.lineWidth = lw * 2;
        ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke();
        ctx.globalAlpha = 1; ctx.lineWidth = Math.max(1.5, lw / 2);
        ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke();
      }
      ctx.globalAlpha = 1;
      // Bright core glow AT the source (on-frame part of it): the
      // streaks emanate from a visible light source.
      var core = ctx.createRadialGradient(sx, sy, 0, sx, sy, Math.max(w, h) * 0.22);
      core.addColorStop(0, 'rgba(255,255,255,0.5)');
      core.addColorStop(0.4, hexToRgba(pick(fanNeon, rng), 0.28));
      core.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = core;
      ctx.beginPath(); ctx.arc(sx, sy, Math.max(w, h) * 0.22, 0, Math.PI * 2); ctx.fill();
    },
    lightTrails: function (ctx, w, h, p, rng, detail) {
      ctx.fillStyle = '#0a0620'; ctx.fillRect(0, 0, w, h);
      var cols = p.colors.concat(['#f97316', '#facc15']);
      for (var k = 0; k < Math.max(8, Math.round(24 * detail)); k++) {
        var col = cols[k % cols.length];
        var yBase = range(rng, h * 0.15, h * 0.9);
        var amp = range(rng, 40, 180), ph = range(rng, 0, 6.28), fr = range(rng, 0.0012, 0.0028);
        var passes = [[14, 0.2], [7, 0.5], [3, 0.95]];
        for (var pi = 0; pi < passes.length; pi++) {
          ctx.strokeStyle = col; ctx.globalAlpha = passes[pi][1]; ctx.lineWidth = passes[pi][0];
          ctx.beginPath();
          for (var x = -20; x <= w + 20; x += 14) {
            var y = yBase + Math.sin(x * fr * 6.28 + ph) * amp + Math.sin(x * 0.004 + ph * 2) * 30;
            if (x === -20) ctx.moveTo(x, y); else ctx.lineTo(x, y);
          }
          ctx.stroke();
        }
      }
      ctx.globalAlpha = 1;
    },
    goldFrame: function (ctx, w, h, p, rng, detail) {
      // Dec 2026 v3 — full rework. The old engine WAS a literal
      // picture frame (four nested gold strokeRects + diamonds on
      // the rectangle's corners) on an empty ivory field. No
      // rectangular frame is drawn any more. It is now a gold-foil
      // ornamental pattern that fills the whole background: diagonal
      // gold bands, scattered diamond motifs (free-floating, never
      // marking a rectangle's corners), gold dot fields and soft
      // arcs, with a ring cluster as the focal point.
      ctx.fillStyle = '#faf8f2'; ctx.fillRect(0, 0, w, h);
      var golds = ['#b08d3c', '#d4af5a', '#f0cd78', '#967028'];
      // Two diagonal gold bands crossing the frame.
      ctx.save();
      ctx.translate(w * range(rng, 0.3, 0.6), h * range(rng, 0.3, 0.6));
      ctx.rotate(range(rng, -0.6, -0.35));
      ctx.globalAlpha = 0.55;
      ctx.fillStyle = '#d4af5a';
      ctx.fillRect(-w * 0.7, -h * 0.03, w * 1.4, h * 0.06);
      ctx.globalAlpha = 0.35;
      ctx.fillStyle = '#b08d3c';
      ctx.fillRect(-w * 0.7, h * 0.08, w * 1.4, h * 0.025);
      ctx.restore();
      // Soft gold wash zones for depth.
      blob(ctx, w * range(rng, 0.15, 0.4), h * range(rng, 0.1, 0.4), Math.max(w, h) * 0.3, '#f0cd78', 0.28);
      blob(ctx, w * range(rng, 0.6, 0.85), h * range(rng, 0.6, 0.9), Math.max(w, h) * 0.3, '#d4af5a', 0.22);
      // Scattered diamond ornaments across the whole field.
      var nDia = Math.round(rangeInt(rng, 14, 22) * detail);
      for (var i = 0; i < nDia; i++) {
        var dx = rng() * w, dy = rng() * h;
        var r = Math.min(w, h) * range(rng, 0.012, 0.03);
        ctx.fillStyle = pick(golds, rng);
        ctx.globalAlpha = range(rng, 0.5, 0.95);
        ctx.beginPath();
        ctx.moveTo(dx, dy - r); ctx.lineTo(dx + r, dy); ctx.lineTo(dx, dy + r); ctx.lineTo(dx - r, dy);
        ctx.closePath(); ctx.fill();
      }
      // Gold dot field, denser toward one side.
      var nDot = Math.round(rangeInt(rng, 60, 110) * detail);
      for (var j = 0; j < nDot; j++) {
        ctx.fillStyle = pick(golds, rng);
        ctx.globalAlpha = range(rng, 0.3, 0.8);
        var ds = range(rng, 1, Math.max(2, w * 0.004));
        ctx.beginPath();
        ctx.arc(rng() * w, rng() * h, ds, 0, Math.PI * 2);
        ctx.fill();
      }
      // Focal ring cluster in gold, off-centre.
      var fx = w * range(rng, 0.3, 0.7), fy = h * range(rng, 0.3, 0.7);
      for (var k = 0; k < 3; k++) {
        focalRing(ctx, fx, fy, Math.min(w, h) * (0.08 + k * 0.05), pick(golds, rng), range(rng, 0.4, 0.7));
      }
      blob(ctx, fx, fy, Math.min(w, h) * 0.035, '#d4af5a', 0.9);
      // Dec 2026 v4 — the border STAYS, done properly: ONE thin gold
      // frame line, inset from the edge, in a warm palette accent.
      // The ornamental field is already full (bands, diamonds, dots),
      // so the line finishes the design instead of framing emptiness.
      // No double border, no corner diamonds, no wide band.
      drawFrameLine(ctx, w, h, warmAccentColor(p), 0.8);
      ctx.globalAlpha = 1;
    },
    glassShards: function (ctx, w, h, p, rng, detail) {
      // Dec 2026 quality round — SOFT frosted glass. The old engine
      // was a hard black/white diagonal split with spiky splatter
      // clusters radiating from two centres: on Paper Texture it
      // rendered as a black-and-white split with frost explosions,
      // not glass and not paper. Now: a soft palette gradient
      // ground (lightest → mid, never black vs white), overlapping
      // frosted-glass panes with soft feathered edges and light
      // refraction tints, and a few soft light sparkles. NO hard
      // split, NO spiky splatter. Kept in group C's variants: as
      // frosted glass it is still recognisable, and it now belongs
      // with the other texture surfaces instead of fighting them.
      var light = lightestColor(p), mid = p.colors[1], dark = darkestColor(p);
      var gg = ctx.createLinearGradient(0, 0, w, h);
      gg.addColorStop(0, light);
      gg.addColorStop(0.55, mid);
      gg.addColorStop(1, shadeHex(mid, -0.18));
      ctx.fillStyle = gg; ctx.fillRect(0, 0, w, h);
      // Frosted panes: large rotated rectangles whose fill is a
      // feathered gradient (opaque-ish in the middle, transparent
      // at the edges) so no pane ever has a hard outline, plus a
      // faint light rim on one edge for the refraction read.
      var nPanes = Math.max(4, Math.round(7 * detail));
      for (var pi = 0; pi < nPanes; pi++) {
        var pcx = w * range(rng, 0.1, 0.9), pcy = h * range(rng, 0.1, 0.9);
        var pw = w * range(rng, 0.22, 0.48), ph = h * range(rng, 0.18, 0.42);
        var pang = range(rng, -0.5, 0.5);
        var tint = rng() < 0.5 ? light : pick(p.colors, rng);
        ctx.save();
        ctx.translate(pcx, pcy);
        ctx.rotate(pang);
        var pg = ctx.createLinearGradient(-pw / 2, -ph / 2, pw / 2, ph / 2);
        pg.addColorStop(0, hexToRgba(tint, 0));
        pg.addColorStop(0.25, hexToRgba(tint, range(rng, 0.18, 0.3)));
        pg.addColorStop(0.75, hexToRgba(tint, range(rng, 0.18, 0.3)));
        pg.addColorStop(1, hexToRgba(tint, 0));
        ctx.fillStyle = pg;
        ctx.fillRect(-pw / 2, -ph / 2, pw, ph);
        // One soft light rim along the pane's upper edge.
        ctx.globalAlpha = range(rng, 0.15, 0.3);
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = Math.max(1, Math.min(w, h) * 0.004);
        ctx.beginPath();
        ctx.moveTo(-pw * 0.4, -ph / 2 + ph * 0.06);
        ctx.lineTo(pw * 0.4, -ph / 2 + ph * 0.06);
        ctx.stroke();
        ctx.restore();
      }
      // Soft refraction tints: a few large very-low-alpha blobs in
      // palette colours, so the glass carries colour without any
      // hard shape.
      for (var ti = 0; ti < Math.max(3, Math.round(6 * detail)); ti++) {
        blob(ctx, rng() * w, rng() * h, Math.max(w, h) * range(rng, 0.12, 0.28),
          pick(p.colors, rng), range(rng, 0.06, 0.14));
      }
      // A few soft light sparkles — small feathered dots only, never
      // spiky shards.
      for (var si = 0; si < Math.max(12, Math.round(30 * detail)); si++) {
        blob(ctx, rng() * w, rng() * h, range(rng, 1, Math.max(3, w * 0.004)),
          '#ffffff', range(rng, 0.25, 0.6));
      }
      ctx.globalAlpha = 1;
      addGrain(ctx, w, h, rng, 0.5, 0.1);
    },
    // ---- 15 new engines: top-selling styles 2025-2026 (research Dec 2026) ----
  grainyMeshAurora: function (ctx, w, h, p, rng, detail) {
      var minSide = Math.min(w, h);
      var maxSide = Math.max(w, h);
      var anchors = ['#8B5CF6', '#06B6D4', '#EC4899', '#3B82F6'];
      var i, j, x, y, r, c, a;
      // v3 second pass: near-white palette colours (luminance > 225)
      // are EXCLUDED from blobs, ribbons and the focal cluster. A
      // big near-white blob at 0.8-0.92 alpha reads as a blown-out
      // white sun, not aurora (seen in the v3 test renders).
      var aurCols = anchors.concat(p.colors.filter(function (cc) { return lumOf(cc) < 225; }));
      if (!aurCols.length) aurCols = anchors;
      fillBase(ctx, w, h, p, rng);
      ctx.save();
      ctx.globalAlpha = 0.55;
      ctx.fillStyle = '#0F0A2A';
      ctx.fillRect(0, 0, w, h);
      ctx.restore();
      var nBlob = Math.round(rangeInt(rng, 5, 9) * detail);
      if (nBlob < 5) { nBlob = 5; }
      if (nBlob > 12) { nBlob = 12; }
      // Dec 2026 v3 — contrast floor. The v2 aurora painted TWO
      // heavy dark overlays (0.55 + 0.75 alpha #0F0A2A) over the
      // base, then blobs at only 0.45-0.68 alpha, so the whole design
      // sank into soft washy mud with no structure. Now the second
      // dark overlay is 0.30, blobs run 0.62-0.88 with held cores,
      // and 2-3 of them are near-solid saturated cores, so every
      // design has real colour depth instead of 70% blur.
      ctx.save();
      ctx.globalAlpha = 0.30;
      ctx.fillStyle = '#0F0A2A';
      ctx.fillRect(0, 0, w, h);
      ctx.restore();
      for (i = 0; i < nBlob; i++) {
        x = range(rng, w * 0.05, w * 0.95);
        y = range(rng, h * 0.05, h * 0.95);
        r = range(rng, minSide * 0.28, minSide * 0.62);
        c = pick(aurCols, rng);
        a = (i < 3) ? range(rng, 0.8, 0.92) : range(rng, 0.62, 0.88);
        var bg2 = ctx.createRadialGradient(x, y, 0, x, y, r);
        bg2.addColorStop(0, c);
        bg2.addColorStop(0.55, c);
        bg2.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.save();
        ctx.globalAlpha = a;
        ctx.fillStyle = bg2;
        ctx.fillRect(0, 0, w, h);
        ctx.restore();
        blob(ctx, x + range(rng, -r * 0.3, r * 0.3), y + range(rng, -r * 0.3, r * 0.3), r * range(rng, 0.45, 0.65), c, a * 0.7);
      }
      // Integrated focal cluster: a bigger orb on a glow, with a ring
      // — v2's small orb was lost in the wash.
      var fxc = w * range(rng, 0.3, 0.7), fyc = h * range(rng, 0.3, 0.7);
      var focC = pick(anchors, rng);
      focalOrb(ctx, fxc, fyc, minSide * range(rng, 0.13, 0.19), focC, '#ffffff', 0.95);
      focalRing(ctx, fxc, fyc, minSide * range(rng, 0.22, 0.28), focC, 0.5);
      var nRibbon = Math.round(rangeInt(rng, 8, 12) * detail);
      if (nRibbon > 18) { nRibbon = 18; }
      ctx.lineCap = 'round';
      for (i = 0; i < nRibbon; i++) {
        c = pick(aurCols, rng);
        ctx.save();
        ctx.globalAlpha = range(rng, 0.18, 0.35);
        ctx.strokeStyle = c;
        ctx.lineWidth = range(rng, minSide * 0.02, minSide * 0.09);
        ctx.beginPath();
        x = range(rng, -w * 0.1, w * 0.4);
        y = range(rng, h * 0.1, h * 0.9);
        ctx.moveTo(x, y);
        ctx.bezierCurveTo(x + w * range(rng, 0.2, 0.4), y + range(rng, -h * 0.35, h * 0.35), x + w * range(rng, 0.45, 0.65), y + range(rng, -h * 0.35, h * 0.35), x + w * range(rng, 0.7, 1.1), y + range(rng, -h * 0.3, h * 0.3));
        ctx.stroke();
        ctx.restore();
        ctx.save();
        ctx.globalAlpha = range(rng, 0.12, 0.25);
        ctx.strokeStyle = pick(anchors, rng);
        ctx.lineWidth = range(rng, minSide * 0.008, minSide * 0.03);
        ctx.beginPath();
        ctx.moveTo(x, y + range(rng, -minSide * 0.05, minSide * 0.05));
        ctx.bezierCurveTo(x + w * 0.3, y + range(rng, -h * 0.3, h * 0.3), x + w * 0.55, y + range(rng, -h * 0.3, h * 0.3), x + w * range(rng, 0.75, 1.05), y + range(rng, -h * 0.25, h * 0.25));
        ctx.stroke();
        ctx.restore();
      }
      var grain = Math.floor(5000 * detail);
      var gs = Math.max(1, w / 2000);
      for (i = 0; i < grain; i++) {
        ctx.globalAlpha = range(rng, 0.04, 0.16);
        ctx.fillStyle = pick(['#FFFFFF', '#000000', pick(anchors, rng)], rng);
        ctx.fillRect(range(rng, 0, w), range(rng, 0, h), gs * range(rng, 0.6, 1.4), gs * range(rng, 0.6, 1.4));
      }
      ctx.globalAlpha = 1;
    },
    tactileTexture: function (ctx, w, h, p, rng, detail) {
      var minSide = Math.min(w, h);
      var i, j, x, y, r, c, a;
      fillBase(ctx, w, h, p, rng);
      var blotchCount = Math.round(rangeInt(rng, 6, 10) * detail);
      if (blotchCount > 14) { blotchCount = 14; }
      // Dec 2026 quality round — blotches toned down (0.05-0.12, was
      // 0.08-0.20) and pulled toward the base tone, so they read as
      // plaster mottling, never as saturated colour fields. The
      // fibres below were already fine (v5) and are unchanged.
      for (i = 0; i < blotchCount; i++) {
        x = range(rng, 0, w);
        y = range(rng, 0, h);
        r = range(rng, minSide * 0.18, minSide * 0.45);
        c = pick(p.colors, rng);
        blob(ctx, x, y, r, shadeHex(c, -0.12), range(rng, 0.05, 0.12));
        blob(ctx, x, y, r * 0.55, pick(p.colors, rng), range(rng, 0.04, 0.08));
      }
      // Dec 2026 v5 — the long horizontal streaks and the dark
      // angular "crack" polylines (#1A1A1A) read as scratches on
      // clean designs (Minimalist/Bokeh samples), not as texture.
      // Both are gone. In their place: short fine fibres — tiny
      // strokes in random directions, low alpha, in palette/black/
      // white — which read as paper/plaster fibre, never as a
      // scratch, because no stroke is long enough or dark enough
      // to resolve as a line.
      var fibreCount = Math.round(rangeInt(rng, 90, 140) * detail);
      if (fibreCount > 220) { fibreCount = 220; }
      ctx.lineCap = 'round';
      for (i = 0; i < fibreCount; i++) {
        x = range(rng, 0, w);
        y = range(rng, 0, h);
        var fl = range(rng, w * 0.01, w * 0.05);
        var fa = range(rng, 0, Math.PI * 2);
        ctx.save();
        ctx.globalAlpha = range(rng, 0.05, 0.14);
        ctx.strokeStyle = rng() < 0.35 ? pick(p.colors, rng) : (rng() < 0.5 ? '#FFFFFF' : '#000000');
        ctx.lineWidth = Math.max(1, minSide * 0.0012);
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x + Math.cos(fa) * fl, y + Math.sin(fa) * fl);
        ctx.stroke();
        ctx.restore();
      }
      var grain = Math.floor(3500 * detail);
      var gs = Math.max(1, w / 2200);
      for (i = 0; i < grain; i++) {
        ctx.globalAlpha = range(rng, 0.05, 0.2);
        ctx.fillStyle = rng() < 0.55 ? '#000000' : '#FFFFFF';
        ctx.fillRect(range(rng, 0, w), range(rng, 0, h), gs * range(rng, 0.6, 1.6), gs * range(rng, 0.6, 1.6));
      }
      var speck = Math.floor(250 * detail);
      for (i = 0; i < speck; i++) {
        ctx.globalAlpha = range(rng, 0.15, 0.35);
        ctx.fillStyle = pick(p.colors, rng);
        ctx.fillRect(range(rng, 0, w), range(rng, 0, h), gs * 1.5, gs * 1.5);
      }
      ctx.globalAlpha = 1;
    },
    pastelWatercolour: function (ctx, w, h, p, rng, detail) {
      var minSide = Math.min(w, h);
      var i, j, x, y, r, c;
      fillBase(ctx, w, h, p, rng);
      // Dec 2026 v3 — contrast floor. The v2 engine painted a 0.5
      // alpha WHITE veil over the whole frame, then washes at only
      // 0.22-0.42 alpha, so every design came out as near-white blank
      // with faint smudges and no focal hierarchy. The veil is now
      // 0.15, washes run 0.45-0.75 with a deeper pigment core, EVERY
      // wash gets a visible drying-edge ring (not just the first 4),
      // petals have real stroke/fill strength, and 2-3 deep-pigment
      // blobs in the darkest palette colour guarantee an area of
      // real colour depth in every design.
      ctx.save();
      ctx.globalAlpha = 0.15;
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, w, h);
      ctx.restore();
      var tones = [pick(p.colors, rng), pick(p.colors, rng)];
      if (tones[1] === tones[0]) { tones[1] = pick(p.colors, rng); }
      var washCount = Math.round(rangeInt(rng, 6, 12) * detail);
      if (washCount > 16) { washCount = 16; }
      for (i = 0; i < washCount; i++) {
        x = range(rng, w * 0.05, w * 0.95);
        y = range(rng, h * 0.05, h * 0.95);
        r = range(rng, minSide * 0.2, minSide * 0.48);
        c = pick(tones.concat(p.colors), rng);
        blob(ctx, x, y, r, c, range(rng, 0.45, 0.75));
        blob(ctx, x + range(rng, -r * 0.25, r * 0.25), y + range(rng, -r * 0.25, r * 0.25), r * range(rng, 0.4, 0.6), c, range(rng, 0.35, 0.6));
        // Pigment-pool edge: a faint, thin ring where the wash dries,
        // so the wash reads as a shape with a boundary instead of a
        // soft blob. Dec 2026 v5: the old 0.5-0.8 alpha, thick ring
        // read as a hard outline — now a whisper of an edge only.
        ctx.save();
        ctx.globalAlpha = range(rng, 0.15, 0.30);
        ctx.strokeStyle = c;
        ctx.lineWidth = range(rng, minSide * 0.003, minSide * 0.006);
        ctx.beginPath();
        ctx.arc(x, y, r * range(rng, 0.85, 1.05), 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }
      // Deep-pigment anchors: 2-3 blobs in the darkest palette colour
      // so the design always has an area of real colour depth.
      for (i = 0; i < 3; i++) {
        blob(ctx, range(rng, w * 0.15, w * 0.85), range(rng, h * 0.15, h * 0.85),
          range(rng, minSide * 0.14, minSide * 0.26), darkestColor(p), range(rng, 0.4, 0.55));
      }
      // Focal bloom: one larger wash with a crisp ring edge.
      var fx = range(rng, w * 0.3, w * 0.7), fy = range(rng, h * 0.3, h * 0.7);
      var fr = range(rng, minSide * 0.22, minSide * 0.32);
      var fc = pick(tones, rng);
      blob(ctx, fx, fy, fr, fc, 0.75);
      focalRing(ctx, fx, fy, fr * 0.95, fc, 0.25, Math.max(2, minSide * 0.005));
      var edgeCount = Math.round(rangeInt(rng, 4, 7) * detail);
      if (edgeCount > 10) { edgeCount = 10; }
      ctx.lineCap = 'round';
      // Dec 2026 v5 — petals/leaves are soft washes ONLY: the old
      // hard stroke around each petal (alpha 0.3-0.55, up to 0.025
      // minSide thick) read as outlined cartoon petals/leaves. The
      // stroke is gone; the fill alone, at low alpha, is the wash.
      for (i = 0; i < edgeCount; i++) {
        x = range(rng, w * 0.1, w * 0.9);
        y = range(rng, h * 0.1, h * 0.9);
        r = range(rng, minSide * 0.15, minSide * 0.35);
        c = pick(tones, rng);
        ctx.save();
        ctx.globalAlpha = range(rng, 0.15, 0.3);
        ctx.fillStyle = c;
        ctx.beginPath();
        ctx.moveTo(x - r * 0.8, y + r * 0.2);
        ctx.bezierCurveTo(x - r * 0.3, y - r * 0.8, x + r * 0.5, y - r * 0.8, x + r * 0.8, y + r * 0.1);
        ctx.bezierCurveTo(x + r * 0.5, y + r * 0.7, x - r * 0.5, y + r * 0.7, x - r * 0.8, y + r * 0.2);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }
      var speck = Math.floor(700 * detail);
      var gs = Math.max(1, w / 2500);
      for (i = 0; i < speck; i++) {
        ctx.globalAlpha = range(rng, 0.08, 0.25);
        ctx.fillStyle = pick(tones.concat(p.colors), rng);
        ctx.fillRect(range(rng, 0, w), range(rng, 0, h), gs * range(rng, 0.6, 1.3), gs * range(rng, 0.6, 1.3));
      }
      ctx.globalAlpha = 1;
    },
    geometricAbstract: function (ctx, w, h, p, rng, detail) {
      var minSide = Math.min(w, h);
      var i, j, k, x, y, r, c;
      fillBase(ctx, w, h, p, rng);
      // Dec 2026 v5 — the hard-coded gold #D4A017 (band, dots, ring
      // centres) leaked a Luxury motif into Geometric/Tech designs,
      // and the hard-coded navy ground ignored the palette. The
      // accent is now a palette colour — the most saturated
      // mid-tone in the palette — and the ground is the palette's
      // darkest colour, so the engine stays in the palette's own
      // harmony on every category.
      var dark = darkestColor(p), light = lightestColor(p);
      var gold = p.colors[1];
      var goldSat = -1;
      for (var gi = 0; gi < p.colors.length; gi++) {
        var gc = p.colors[gi];
        if (gc === dark || gc === light) continue;
        var gr = parseInt(gc.slice(1, 3), 16), gg = parseInt(gc.slice(3, 5), 16), gb = parseInt(gc.slice(5, 7), 16);
        var gsat = Math.max(gr, gg, gb) - Math.min(gr, gg, gb);
        if (gsat > goldSat) { goldSat = gsat; gold = gc; }
      }
      ctx.save();
      ctx.globalAlpha = 0.85;
      ctx.fillStyle = dark;
      ctx.fillRect(0, 0, w, h);
      ctx.restore();
      // Dec 2026 quality round 2 — the engine ALWAYS drew the same
      // combo (hex field + diagonal bands + dot field + ring sets),
      // so as a secondary it stamped the identical hex+ring panel on
      // ~40% of a batch. Now one variant is rolled per design and
      // only that variant's content is drawn: hexagons-only, rings-
      // only, dots-only, or the full mixed combo (rarest). Same
      // palette, same dark ground, same family — different content.
      var geoRoll = rng();
      var geoMode = geoRoll < 0.30 ? 'hex' : geoRoll < 0.55 ? 'rings' : geoRoll < 0.80 ? 'dots' : 'mixed';
      if (geoMode === 'hex' || geoMode === 'mixed') {
      var cell = minSide * 0.2 / detail;
      if (cell < minSide * 0.08) { cell = minSide * 0.08; }
      if (cell > minSide * 0.34) { cell = minSide * 0.34; }
      var hexR = cell * 0.42;
      var cols = Math.floor(w / (hexR * 1.7)) + 1;
      var rows = Math.floor(h / (hexR * 1.5)) + 1;
      if (cols > 14) { cols = 14; }
      if (rows > 10) { rows = 10; }
      for (i = 0; i < rows; i++) {
        for (j = 0; j < cols; j++) {
          if (rng() < 0.35) { continue; }
          x = j * hexR * 1.7 + (i % 2 ? hexR * 0.85 : 0) + hexR;
          y = i * hexR * 1.5 + hexR;
          if (x > w || y > h) { continue; }
          c = pick(p.colors, rng);
          ctx.save();
          ctx.globalAlpha = range(rng, 0.35, 0.85);
          ctx.beginPath();
          for (k = 0; k < 6; k++) {
            var ang = Math.PI / 3 * k + Math.PI / 6;
            var px = x + hexR * Math.cos(ang);
            var py = y + hexR * Math.sin(ang);
            if (k === 0) { ctx.moveTo(px, py); } else { ctx.lineTo(px, py); }
          }
          ctx.closePath();
          if (rng() < 0.55) { ctx.fillStyle = c; ctx.fill(); } else { ctx.strokeStyle = c; ctx.lineWidth = Math.max(1, minSide * 0.006); ctx.stroke(); }
          ctx.restore();
        }
      }
      } // end hex variant
      if (geoMode === 'hex' || geoMode === 'mixed') {
      var bandCount = rangeInt(rng, 3, 5);
      ctx.lineCap = 'round';
      for (i = 0; i < bandCount; i++) {
        ctx.save();
        ctx.globalAlpha = range(rng, 0.25, 0.55);
        ctx.strokeStyle = pick(p.colors, rng);
        ctx.lineWidth = range(rng, minSide * 0.01, minSide * 0.04);
        ctx.beginPath();
        x = range(rng, -w * 0.1, w * 0.6);
        y = range(rng, h * 0.7, h * 1.1);
        ctx.moveTo(x, y);
        ctx.lineTo(x + w * range(rng, 0.4, 0.8), y - h * range(rng, 0.5, 0.9));
        ctx.stroke();
        ctx.restore();
      }
      } // end band variant
      if (geoMode === 'dots' || geoMode === 'mixed') {
      var dotSpacing = minSide * 0.055 / detail;
      if (dotSpacing < minSide * 0.02) { dotSpacing = minSide * 0.02; }
      var dotCols = Math.floor(w / dotSpacing);
      var dotRows = Math.floor(h / dotSpacing);
      if (dotCols > 40) { dotCols = 40; }
      if (dotRows > 28) { dotRows = 28; }
      var dotX0 = range(rng, 0, w * 0.3);
      var dotY0 = range(rng, 0, h * 0.3);
      var dotW = w * range(rng, 0.35, 0.6);
      var dotH = h * range(rng, 0.35, 0.6);
      for (i = 0; i < dotRows; i++) {
        for (j = 0; j < dotCols; j++) {
          x = dotX0 + j * dotSpacing;
          y = dotY0 + i * dotSpacing;
          if (x > dotX0 + dotW || y > dotY0 + dotH) { continue; }
          var t = (j / Math.max(1, dotCols - 1)) * 0.7 + (i / Math.max(1, dotRows - 1)) * 0.3;
          r = dotSpacing * (0.08 + 0.38 * t) * range(rng, 0.8, 1.2);
          ctx.save();
          ctx.globalAlpha = range(rng, 0.4, 0.85);
          ctx.fillStyle = pick(p.colors, rng);
          ctx.beginPath();
          ctx.arc(x, y, r, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }
      }
      } // end dots variant
      if (geoMode === 'rings' || geoMode === 'mixed') {
      var ringSets = rangeInt(rng, 2, 3);
      for (i = 0; i < ringSets; i++) {
        x = range(rng, w * 0.15, w * 0.85);
        y = range(rng, h * 0.15, h * 0.85);
        var rings = rangeInt(rng, 4, 6);
        var baseR = range(rng, minSide * 0.05, minSide * 0.1);
        for (j = 0; j < rings; j++) {
          ctx.save();
          ctx.globalAlpha = range(rng, 0.35, 0.75);
          ctx.strokeStyle = pick(p.colors, rng);
          ctx.lineWidth = Math.max(1, minSide * 0.004);
          ctx.beginPath();
          ctx.arc(x, y, baseR * (j + 1), 0, Math.PI * 2);
          ctx.stroke();
          ctx.restore();
        }
        ctx.save();
        ctx.globalAlpha = 0.8;
        ctx.fillStyle = gold;
        ctx.beginPath();
        ctx.arc(x, y, baseR * 0.28, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
      } // end rings variant
      // Dec 2026 v5 — the wide hard-coded gold band is gone (it read
      // as a Luxury beam across Geometric/Tech designs). In its place
      // two slim diagonal bands in palette colours, so the diagonal
      // structure stays but belongs to the palette.
      ctx.save();
      ctx.translate(w * range(rng, 0.3, 0.6), h * range(rng, 0.3, 0.6));
      ctx.rotate(range(rng, -0.7, -0.4));
      ctx.globalAlpha = 0.5;
      ctx.fillStyle = pick(p.colors, rng);
      ctx.fillRect(-w * 0.7, -minSide * 0.015, w * 1.4, minSide * 0.03);
      ctx.globalAlpha = 0.35;
      ctx.fillStyle = pick(p.colors, rng);
      ctx.fillRect(-w * 0.7, minSide * 0.03, w * 1.4, minSide * 0.014);
      ctx.restore();
      // Dec 2026 v5 — the white zigzag polyline ("clock hand") is
      // gone. A single thin arc in the palette's lightest colour
      // keeps a linear geometric accent without reading as a hand
      // or a stray mark.
      ctx.save();
      ctx.translate(w * range(rng, 0.2, 0.5), h * range(rng, 0.55, 0.85));
      ctx.globalAlpha = 0.6;
      ctx.strokeStyle = light;
      ctx.lineWidth = Math.max(1, minSide * 0.006);
      ctx.beginPath();
      ctx.arc(0, 0, minSide * range(rng, 0.14, 0.2), Math.PI * range(rng, 0.9, 1.2), Math.PI * range(rng, 1.7, 2.0));
      ctx.stroke();
      ctx.restore();
      ctx.globalAlpha = 1;
    },
  luxuryDeco: function (ctx, w, h, p, rng, detail) {
      var cols = p.colors;
      var i, j, k;
      // Darkest palette colour as ground; fall back to a near-black damson
      // tint when the palette has no dark colour.
      var dark = cols[0], dl = 1000000;
      for (i = 0; i < cols.length; i++) {
        var cr = parseInt(cols[i].slice(1, 3), 16);
        var cg = parseInt(cols[i].slice(3, 5), 16);
        var cb = parseInt(cols[i].slice(5, 7), 16);
        var lum = 0.2126 * cr + 0.7152 * cg + 0.0722 * cb;
        if (lum < dl) { dl = lum; dark = cols[i]; }
      }
      var ground = dl < 110 ? dark : '#14101c';
      var golds = ['#D4AF37', '#F0CD78', '#B08D3C'];
      ctx.save();
      ctx.fillStyle = ground;
      ctx.fillRect(0, 0, w, h);
      // Fan / sunburst origin: bottom-centre or top-centre.
      var cx = w / 2;
      var fromTop = rng() < 0.5;
      var cy = fromTop ? 0 : h;
      var a0 = fromTop ? 0 : Math.PI;
      var a1 = fromTop ? Math.PI : Math.PI * 2;
      // Dec 2026 v3 — the double gold frame and corner diamonds are
      // GONE: a literal picture frame around an ~85% empty interior
      // was the user's complaint. The interior is now FILLED:
      // alternating translucent gold fan sectors (real pattern, not
      // faint lines), stronger arcs and rays, a glow at the fan
      // origin, a chevron band, and a scattered diamond lattice
      // across the whole frame. No rectangular border is drawn.
      var maxR = Math.max(w, h) * 0.8;
      // Filled fan sectors: alternating gold wedges from the origin,
      // so the fan is a solid pattern with visible structure.
      var nSec = Math.round(12 * detail);
      for (i = 0; i < nSec; i++) {
        var sA0 = fromTop ? (i / nSec) * Math.PI : Math.PI + (i / nSec) * Math.PI;
        var sA1 = fromTop ? ((i + 1) / nSec) * Math.PI : Math.PI + ((i + 1) / nSec) * Math.PI;
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.arc(cx, cy, maxR * 0.85, sA0, sA1);
        ctx.closePath();
        ctx.fillStyle = i % 2 === 0 ? '#D4AF37' : '#F0CD78';
        ctx.globalAlpha = i % 2 === 0 ? 0.10 : 0.06;
        ctx.fill();
      }
      // Concentric Art Deco fan arcs — stronger than v2 (thicker,
      // higher alpha) so they read as ornament, not scratches.
      var nArcs = Math.round(7 * detail);
      for (i = 0; i < nArcs; i++) {
        var r = maxR * (0.22 + 0.58 * (nArcs <= 1 ? 0 : i / (nArcs - 1)));
        ctx.beginPath();
        ctx.arc(cx, cy, r, a0, a1);
        ctx.strokeStyle = pick(golds, rng);
        ctx.globalAlpha = 0.4 + rng() * 0.4;
        ctx.lineWidth = Math.max(1.5, w * 0.0025);
        ctx.stroke();
      }
      // Fine rays from the fan origin — stronger than v2.
      var nRays = Math.round(14 * detail);
      for (j = 0; j < nRays; j++) {
        var ang = fromTop
          ? (j + 0.5) / nRays * Math.PI
          : Math.PI + (j + 0.5) / nRays * Math.PI;
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.lineTo(cx + Math.cos(ang) * maxR * 0.8, cy + Math.sin(ang) * maxR * 0.8);
        ctx.strokeStyle = '#D4AF37';
        ctx.globalAlpha = 0.32;
        ctx.lineWidth = Math.max(1, w * 0.0012);
        ctx.stroke();
      }
      // Glow at the fan origin + a solid gold sun disc, the focal
      // anchor the empty v2 interior was missing.
      var sunR = Math.min(w, h) * range(rng, 0.07, 0.1);
      focalOrb(ctx, cx, cy, sunR, '#F0CD78', '#D4AF37', 0.95);
      focalRing(ctx, cx, cy, sunR * 1.9, '#D4AF37', 0.6);
      // Chevron band (double zigzag) near the fan side.
      var bandY = fromTop ? h * 0.2 : h * 0.8;
      var chev = Math.round(10 * detail);
      var step = w / chev;
      var amp = h * 0.028 * (fromTop ? 1 : -1);
      for (var band = 0; band < 2; band++) {
        ctx.beginPath();
        ctx.moveTo(0, bandY + band * amp * 0.9);
        for (k = 0; k <= chev; k++) {
          ctx.lineTo(k * step, bandY + band * amp * 0.9 + (k % 2 === 0 ? 0 : amp));
        }
        ctx.strokeStyle = band === 0 ? '#F0CD78' : '#B08D3C';
        ctx.globalAlpha = band === 0 ? 0.75 : 0.5;
        ctx.lineWidth = Math.max(1.5, w * 0.002);
        ctx.stroke();
      }
      // Diamond lattice scattered across the whole interior, so no
      // area of the frame is empty dark ground.
      var nDia = Math.round(26 * detail);
      for (i = 0; i < nDia; i++) {
        var ddx = rng() * w, ddy = rng() * h;
        var dr = Math.min(w, h) * range(rng, 0.012, 0.028);
        ctx.fillStyle = pick(golds, rng);
        ctx.globalAlpha = range(rng, 0.35, 0.8);
        ctx.beginPath();
        ctx.moveTo(ddx, ddy - dr); ctx.lineTo(ddx + dr, ddy);
        ctx.lineTo(ddx, ddy + dr); ctx.lineTo(ddx - dr, ddy);
        ctx.closePath(); ctx.fill();
      }
      // Gold dust speckles, denser than v2.
      var nDust = Math.round(180 * detail);
      for (i = 0; i < nDust; i++) {
        ctx.globalAlpha = 0.2 + rng() * 0.5;
        ctx.fillStyle = pick(golds, rng);
        var ds = Math.max(1, w * 0.0015);
        ctx.fillRect(rng() * w, rng() * h, ds, ds);
      }
      // Dec 2026 v4 — the border STAYS, done properly: ONE thin
      // elegant gold line, inset from the edge, in a warm palette
      // accent. The interior is already filled (fan, arcs, lattice),
      // so this reads as a designed frame, not an empty poster.
      // No double border, no corner diamonds, no wide band.
      drawFrameLine(ctx, w, h, warmAccentColor(p), 0.85);
      ctx.globalAlpha = 1;
      ctx.restore();
    },

    neonNoir: function (ctx, w, h, p, rng, detail) {
      var i, j;
      ctx.save();
      ctx.fillStyle = '#0B0F1A';
      ctx.fillRect(0, 0, w, h);
      var defaults = ['#7B2CFF', '#00E5FF', '#FF2E88'];
      // Vivid palette colours (high chroma) qualify as neon accents.
      var vivid = [];
      for (i = 0; i < p.colors.length; i++) {
        var c = p.colors[i];
        var r = parseInt(c.slice(1, 3), 16);
        var g = parseInt(c.slice(3, 5), 16);
        var b = parseInt(c.slice(5, 7), 16);
        var mx = Math.max(r, g, b), mn = Math.min(r, g, b);
        if (mx - mn > 60 && mx > 90) { vivid.push(c); }
      }
      var accents = [];
      if (vivid.length >= 2) {
        var a1 = pick(vivid, rng);
        var a2 = pick(vivid, rng);
        var tries = 0;
        while (a2 === a1 && tries < 8) { a2 = pick(vivid, rng); tries++; }
        accents = rng() < 0.5 ? [a1] : [a1, a2];
      } else if (vivid.length === 1) {
        accents = [vivid[0], pick(defaults, rng)];
        if (rng() < 0.5) { accents = [vivid[0]]; }
      } else {
        var d1 = pick(defaults, rng);
        var d2 = pick(defaults, rng);
        tries = 0;
        while (d2 === d1 && tries < 8) { d2 = pick(defaults, rng); tries++; }
        accents = rng() < 0.5 ? [d1] : [d1, d2];
      }
      var minD = Math.min(w, h);
      // Dec 2026 v3 — full rework. The v2 engine drew 3-6 random
      // bezier curves between random points, so the result was 2-3
      // stray swooshes in a large empty black void with a tiny lost
      // dot. Now every curve RADIATES FROM ONE ANCHOR: the curves
      // share a common origin and fan out in all directions, so they
      // read as one intentional light-trail burst. The ground is a
      // radial gradient (deep blue-black at the edges, a lifted
      // indigo glow at the anchor), so there is no flat black void,
      // and the anchor carries a large integrated focal cluster
      // (glow + ring + core) instead of a speck.
      var ax = w * range(rng, 0.35, 0.65), ay = h * range(rng, 0.35, 0.65);
      var ground = ctx.createRadialGradient(ax, ay, 0, ax, ay, Math.max(w, h) * 0.75);
      ground.addColorStop(0, '#1a1430');
      ground.addColorStop(0.45, '#0d0a1e');
      ground.addColorStop(1, '#05060f');
      ctx.fillStyle = ground;
      ctx.fillRect(0, 0, w, h);
      // Wide faint glow ribbons behind the core lines, so the burst
      // has depth across the whole frame, not just thin lines.
      var nGlow = Math.round(rangeInt(rng, 5, 8) * detail);
      for (i = 0; i < nGlow; i++) {
        var gAng = rng() * Math.PI * 2;
        var gLen = Math.max(w, h) * range(rng, 0.4, 0.7);
        var gEx = ax + Math.cos(gAng) * gLen, gEy = ay + Math.sin(gAng) * gLen;
        ctx.beginPath();
        ctx.moveTo(ax, ay);
        ctx.quadraticCurveTo(
          ax + Math.cos(gAng + 0.5) * gLen * 0.5,
          ay + Math.sin(gAng + 0.5) * gLen * 0.5, gEx, gEy);
        ctx.strokeStyle = accents[i % accents.length];
        ctx.globalAlpha = 0.10;
        ctx.lineWidth = Math.max(4, minD * 0.05);
        ctx.lineCap = 'round';
        ctx.stroke();
      }
      // 10-16 glowing neon curves, all starting at the anchor and
      // flowing outward; each drawn 3 times (wide faint / mid / thin
      // core) for the neon glow.
      var nLines = Math.round(rangeInt(rng, 10, 16) * detail);
      if (nLines < 8) { nLines = 8; }
      if (nLines > 20) { nLines = 20; }
      var passes = [
        { wMul: 0.022, alpha: 0.10 },
        { wMul: 0.010, alpha: 0.35 },
        { wMul: 0.0035, alpha: 0.95 }
      ];
      for (i = 0; i < nLines; i++) {
        var col = accents[i % accents.length];
        // Directions spread evenly around the anchor (with jitter),
        // so the burst covers the whole frame in every direction.
        var ang = (i / nLines) * Math.PI * 2 + range(rng, -0.35, 0.35);
        var len = Math.max(w, h) * range(rng, 0.35, 0.72);
        var ex = ax + Math.cos(ang) * len, ey = ay + Math.sin(ang) * len;
        // Control points bow the curve sideways, so trails flow
        // instead of running dead straight.
        var bend = range(rng, -0.45, 0.45);
        var c1x = ax + Math.cos(ang + bend) * len * 0.35;
        var c1y = ay + Math.sin(ang + bend) * len * 0.35;
        var c2x = ax + Math.cos(ang - bend * 0.5) * len * 0.7;
        var c2y = ay + Math.sin(ang - bend * 0.5) * len * 0.7;
        for (j = 0; j < passes.length; j++) {
          ctx.beginPath();
          ctx.moveTo(ax + range(rng, -minD * 0.01, minD * 0.01), ay + range(rng, -minD * 0.01, minD * 0.01));
          ctx.bezierCurveTo(c1x, c1y, c2x, c2y, ex, ey);
          ctx.strokeStyle = col;
          ctx.globalAlpha = passes[j].alpha;
          ctx.lineWidth = Math.max(1, minD * passes[j].wMul);
          ctx.lineCap = 'round';
          ctx.stroke();
        }
      }
      // Short bright sparks along the trails, for balanced detail
      // across the frame (not just at the anchor).
      var nSpark = Math.round(rangeInt(rng, 14, 24) * detail);
      for (i = 0; i < nSpark; i++) {
        var sAng = rng() * Math.PI * 2;
        var sDist = Math.pow(rng(), 0.7) * Math.max(w, h) * 0.45;
        blob(ctx, ax + Math.cos(sAng) * sDist, ay + Math.sin(sAng) * sDist,
          minD * range(rng, 0.006, 0.02), pick(accents, rng), range(rng, 0.5, 0.9));
      }
      // Soft neon bokeh circles, clustered near the anchor.
      var nBokeh = Math.round(8 * detail);
      for (i = 0; i < nBokeh; i++) {
        var bAng = rng() * Math.PI * 2;
        var bDist = Math.pow(rng(), 0.6) * Math.max(w, h) * 0.3;
        ctx.beginPath();
        ctx.arc(ax + Math.cos(bAng) * bDist, ay + Math.sin(bAng) * bDist, minD * (0.02 + rng() * 0.06), 0, Math.PI * 2);
        ctx.fillStyle = pick(accents, rng);
        ctx.globalAlpha = 0.08 + rng() * 0.12;
        ctx.fill();
      }
      // Integrated focal cluster ON the burst anchor: a large glow,
      // a ring and a solid core in the brightest accent — big enough
      // to be the unmistakable centre of the design.
      var focalCol = accents[0];
      focalOrb(ctx, ax, ay, minD * range(rng, 0.09, 0.13), focalCol, focalCol, 0.95);
      focalRing(ctx, ax, ay, minD * range(rng, 0.16, 0.2), focalCol, 0.6);
      // Subtle dark vignette: large radial darkening toward the edges.
      // (Neutral black only — never a palette colour, never a band.)
      var vg = ctx.createRadialGradient(
        w / 2, h / 2, Math.min(w, h) * 0.30,
        w / 2, h / 2, Math.max(w, h) * 0.75
      );
      vg.addColorStop(0, 'rgba(0,0,0,0)');
      vg.addColorStop(1, 'rgba(0,0,0,0.55)');
      ctx.globalAlpha = 1;
      ctx.fillStyle = vg;
      ctx.fillRect(0, 0, w, h);
      ctx.globalAlpha = 1;
      ctx.restore();
    },

    liquidChrome: function (ctx, w, h, p, rng, detail) {
      // Dec 2026 quality round — the old engine HARD-CODED an
      // aero-blue background (ignoring the palette, so every 3D
      // batch looked the same blue), shaded its ellipses with a
      // centred gradient and a random rim arc (flat discs, no light
      // direction), and pasted white frosted-glass panel rectangles
      // over the chrome. Now: (a) the palette drives everything —
      // background gradient from the palette's dark/light colours,
      // chrome tints from palette neutrals + lightest colour;
      // (b) ONE consistent light direction (top-left): highlight
      // offset toward the light, mid-tone, dark core shadow at the
      // bottom, thin rim light on the opposite (lower-right) edge,
      // a soft dark cast shadow beneath each sphere, and ambient
      // occlusion where spheres overlap; (c) depth: a few large
      // hero spheres + several small ones, painted far→near, with
      // a deeper background gradient, a soft glow behind the hero
      // sphere and a subtle reflection; (d) the panel rectangles
      // are GONE — at most one soft glassy highlight streak, no
      // rectangles anywhere.
      var i, j;
      var minD = Math.min(w, h);
      var hi = lightestColor(p), lo = darkestColor(p);
      var midC = p.colors[1];
      ctx.save();
      // (a) Palette background: deeper gradient, dark at the edges,
      // lighter toward the top-left where the light comes from.
      var bg = ctx.createLinearGradient(0, 0, w, h);
      bg.addColorStop(0, shadeHex(hi, -0.35));
      bg.addColorStop(0.45, shadeHex(midC, -0.25));
      bg.addColorStop(1, shadeHex(lo, -0.35));
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, w, h);
      // Chrome tints, all from the palette: bright highlight, light
      // mid, dark mid, near-black core.
      var chromeHi = hi;
      var chromeMid = shadeHex(hi, -0.32);
      var chromeDark = shadeHex(lo, 0.12);
      var chromeCore = shadeHex(lo, -0.45);
      // Spheres, far→near: generate, sort by radius ascending
      // (small/far first, large/near last), then paint.
      var spheres = [];
      var nHero = rangeInt(rng, 2, 3);
      for (i = 0; i < nHero; i++) {
        spheres.push({
          x: w * range(rng, 0.2, 0.8), y: h * range(rng, 0.2, 0.75),
          r: minD * range(rng, 0.2, 0.3), hero: true,
        });
      }
      var nMed = Math.max(3, Math.round(4 * detail));
      for (i = 0; i < nMed; i++) {
        spheres.push({
          x: w * range(rng, 0.08, 0.92), y: h * range(rng, 0.08, 0.92),
          r: minD * range(rng, 0.09, 0.17), hero: false,
        });
      }
      var nSmall = Math.max(3, Math.round(4 * detail));
      for (i = 0; i < nSmall; i++) {
        spheres.push({
          x: w * range(rng, 0.05, 0.95), y: h * range(rng, 0.05, 0.95),
          r: minD * range(rng, 0.025, 0.06), hero: false,
        });
      }
      spheres.sort(function (a, b) { return a.r - b.r; });
      // Soft glow behind the largest (hero) sphere, painted first so
      // the spheres sit on it.
      var heroBig = spheres[spheres.length - 1];
      blob(ctx, heroBig.x, heroBig.y, heroBig.r * 1.7, hi, 0.28);
      // (b) Paint each sphere: cast shadow first, then the shaded
      // disc, then the lower-right rim light.
      var drawn = [];
      for (i = 0; i < spheres.length; i++) {
        var s = spheres[i];
        var cx = s.x, cy = s.y, r = s.r;
        // Cast shadow: soft dark ellipse beneath the sphere on the
        // background, offset down-right (away from the top-left
        // light), feathered to transparent at its edge.
        var shx = cx + r * 0.18, shy = cy + r * 0.55;
        var shr = r * 1.05;
        ctx.save();
        ctx.translate(shx, shy);
        ctx.scale(1, 0.45);
        var shg = ctx.createRadialGradient(0, 0, 0, 0, 0, shr);
        shg.addColorStop(0, 'rgba(0,0,0,0.32)');
        shg.addColorStop(0.7, 'rgba(0,0,0,0.14)');
        shg.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = shg;
        ctx.beginPath(); ctx.arc(0, 0, shr, 0, Math.PI * 2); ctx.fill();
        ctx.restore();
        // Ambient occlusion: where this sphere overlaps one already
        // painted, darken the contact area softly.
        for (j = 0; j < drawn.length; j++) {
          var d0 = drawn[j];
          var ddx = cx - d0.x, ddy = cy - d0.y;
          var dist = Math.sqrt(ddx * ddx + ddy * ddy);
          if (dist < r + d0.r && dist > 0) {
            var ox = cx - (ddx / dist) * r * 0.55;
            var oy = cy - (ddy / dist) * r * 0.55 + r * 0.12;
            blob(ctx, ox, oy, Math.min(r, d0.r) * 0.45, '#000000', 0.2);
          }
        }
        // Sphere shading, ONE light direction (top-left): the radial
        // gradient's bright centre sits up-left of the sphere
        // centre, falling through mid-tone to a dark core shadow at
        // the bottom.
        var grad = ctx.createRadialGradient(
          cx - r * 0.38, cy - r * 0.38, r * 0.05, cx, cy, r
        );
        grad.addColorStop(0, chromeHi);
        grad.addColorStop(0.35, chromeMid);
        grad.addColorStop(0.7, chromeDark);
        grad.addColorStop(1, chromeCore);
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.fillStyle = grad;
        ctx.globalAlpha = 0.96;
        ctx.fill();
        // Small bright specular highlight toward the light.
        blob(ctx, cx - r * 0.38, cy - r * 0.38, r * 0.16, '#ffffff', 0.85);
        // Thin rim light on the OPPOSITE (lower-right) edge: the
        // arc facing away from the light, fixed angles, never random.
        ctx.beginPath();
        ctx.arc(cx, cy, r * 0.93, Math.PI * 0.08, Math.PI * 0.55);
        ctx.strokeStyle = hexToRgba(hi, 0.85);
        ctx.globalAlpha = 0.8;
        ctx.lineWidth = Math.max(1, r * 0.045);
        ctx.lineCap = 'round';
        ctx.stroke();
        ctx.globalAlpha = 1;
        drawn.push(s);
      }
      // (c) Subtle reflection under the hero sphere: a faint,
      // vertically squashed echo of its highlight, low alpha.
      ctx.save();
      ctx.globalAlpha = 0.1;
      ctx.fillStyle = hi;
      ctx.beginPath();
      ctx.ellipse(heroBig.x + heroBig.r * 0.15, heroBig.y + heroBig.r * 1.25,
        heroBig.r * 0.7, heroBig.r * 0.18, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      // (d) At most ONE soft glassy highlight streak across the
      // frame — a feathered band, no rectangle, no stroke.
      if (rng() < 0.7) {
        ctx.save();
        ctx.translate(w / 2, h * range(rng, 0.3, 0.7));
        ctx.rotate(range(rng, -0.5, -0.2));
        var streakH = h * range(rng, 0.05, 0.1);
        var streak = ctx.createLinearGradient(0, -streakH / 2, 0, streakH / 2);
        streak.addColorStop(0, 'rgba(255,255,255,0)');
        streak.addColorStop(0.5, 'rgba(255,255,255,0.12)');
        streak.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.fillStyle = streak;
        ctx.fillRect(-w * 0.7, -streakH / 2, w * 1.4, streakH);
        ctx.restore();
      }
      ctx.globalAlpha = 1;
      ctx.restore();
    },

    minimalQuiet: function (ctx, w, h, p, rng, detail) {
      var i;
      // Shade helper: amt in (-1, 1); positive lightens, negative darkens.
      function shade(hex, amt) {
        var r = parseInt(hex.slice(1, 3), 16);
        var g = parseInt(hex.slice(3, 5), 16);
        var b = parseInt(hex.slice(5, 7), 16);
        if (amt >= 0) {
          r = Math.round(r + (255 - r) * amt);
          g = Math.round(g + (255 - g) * amt);
          b = Math.round(b + (255 - b) * amt);
        } else {
          r = Math.round(r * (1 + amt));
          g = Math.round(g * (1 + amt));
          b = Math.round(b * (1 + amt));
        }
        return 'rgb(' + r + ',' + g + ',' + b + ')';
      }
      ctx.save();
      var base = pick(p.colors, rng);
      ctx.fillStyle = base;
      ctx.fillRect(0, 0, w, h);
      var br = parseInt(base.slice(1, 3), 16);
      var bgc = parseInt(base.slice(3, 5), 16);
      var bb = parseInt(base.slice(5, 7), 16);
      var baseLum = 0.2126 * br + 0.7152 * bgc + 0.0722 * bb;
      // Always-on quiet structure (Dec 2026 round 3): the engine was
      // ~95% empty flat colour with one line/dot, so once the layout
      // wash is skipped (flat ground must stay flat — see
      // FLAT_GROUND_ENGINES) it read as an empty coloured sheet, not
      // a designed background. It now always carries: two large soft
      // tonal blobs in a second palette colour (feathered, low alpha,
      // so the ground stays quiet), one faint large ring for a
      // composed focal area, and the single variation below. Still
      // minimal — no hard edges anywhere.
      var tone = pick(p.colors, rng);
      var tt = 0;
      while (tone === base && tt < 8) { tone = pick(p.colors, rng); tt++; }
      blob(ctx, w * range(rng, 0.12, 0.42), h * range(rng, 0.1, 0.45), Math.max(w, h) * 0.42, tone, 0.16);
      blob(ctx, w * range(rng, 0.58, 0.88), h * range(rng, 0.55, 0.9), Math.max(w, h) * 0.38, tone, 0.13);
      // Always-on soft vignette, so the flat ground has a gentle
      // tonal falloff toward the edges (no hard edge anywhere).
      // (A faint large ring was tried here first and dropped: placed
      // at a random spot it overlapped the layout's focal ring and
      // read as two accidental competing rings.)
      var mvg = ctx.createRadialGradient(
        w / 2, h / 2, Math.min(w, h) * 0.35,
        w / 2, h / 2, Math.max(w, h) * 0.75
      );
      mvg.addColorStop(0, 'rgba(0,0,0,0)');
      mvg.addColorStop(1, baseLum > 128 ? 'rgba(0,0,0,0.10)' : 'rgba(255,255,255,0.07)');
      ctx.fillStyle = mvg;
      ctx.fillRect(0, 0, w, h);
      // Exactly ONE quiet variation.
      var mode = rangeInt(rng, 0, 2);
      if (mode === 0) {
        // Very subtle vertical gradient to a slightly lighter/darker tone.
        var dir = rng() < 0.5 ? 1 : -1;
        var vg = ctx.createLinearGradient(0, 0, 0, h);
        vg.addColorStop(0, shade(base, 0.10 * dir));
        vg.addColorStop(1, base);
        ctx.fillStyle = vg;
        ctx.fillRect(0, 0, w, h);
      } else if (mode === 1) {
        // Large soft vignette.
        var rg = ctx.createRadialGradient(
          w / 2, h / 2, Math.min(w, h) * 0.35,
          w / 2, h / 2, Math.max(w, h) * 0.75
        );
        var edge = baseLum > 128
          ? 'rgba(0,0,0,0.14)'
          : 'rgba(255,255,255,0.10)';
        rg.addColorStop(0, 'rgba(0,0,0,0)');
        rg.addColorStop(1, edge);
        ctx.fillStyle = rg;
        ctx.fillRect(0, 0, w, h);
      } else {
        // One thin accent line or one small off-centre dot. The accent
        // is the palette colour farthest in luminance from the base,
        // so it always reads — a near-tone accent on a flat ground
        // was invisible, and the line then read as a stray floating
        // mark.
        var accent = p.colors[0], bestD = -1;
        for (var ai = 0; ai < p.colors.length; ai++) {
          if (p.colors[ai] === base) continue;
          var ad = Math.abs(lumOf(p.colors[ai]) - baseLum);
          if (ad > bestD) { bestD = ad; accent = p.colors[ai]; }
        }
        if (rng() < 0.5) {
          // The line sits in the central band, near the layout focal
          // area, so it reads as part of the composition — a lone
          // line floating at a random edge read as a stray mark.
          var ly = h * (0.4 + rng() * 0.2);
          var lx = w * (0.28 + rng() * 0.25);
          var len = w * (0.15 + rng() * 0.15);
          ctx.beginPath();
          ctx.moveTo(lx, ly);
          ctx.lineTo(lx + len, ly);
          ctx.strokeStyle = accent;
          ctx.globalAlpha = 0.85;
          ctx.lineWidth = Math.max(1.5, Math.min(w, h) * 0.005);
          ctx.lineCap = 'round';
          ctx.stroke();
        } else {
          ctx.beginPath();
          ctx.arc(w * (0.35 + rng() * 0.25), h * (0.35 + rng() * 0.25),
            Math.min(w, h) * (0.01 + rng() * 0.008), 0, Math.PI * 2);
          ctx.fillStyle = accent;
          ctx.globalAlpha = 0.9;
          ctx.fill();
        }
      }
      // Optional fine grain, amount scales with detail.
      var nGrain = Math.round(600 * detail);
      ctx.globalAlpha = 0.05;
      ctx.fillStyle = baseLum > 128 ? '#000000' : '#FFFFFF';
      var gs = Math.max(1, w * 0.0012);
      for (i = 0; i < nGrain; i++) {
        ctx.fillRect(rng() * w, rng() * h, gs, gs);
      }
      ctx.globalAlpha = 1;
      ctx.restore();
    },
  botanicalPattern: function (ctx, w, h, p, rng, detail) {
      var cols = p.colors;
      var lightBase = rng() < 0.5;
      var base = lightBase ? pick([cols[3], cols[2], '#E7DCCF', '#F2EDE3'], rng) : '#123524';
      ctx.fillStyle = base;
      ctx.fillRect(0, 0, w, h);
      // Soft wash of a second palette colour for depth (flat, low alpha).
      ctx.save();
      ctx.globalAlpha = 0.10;
      ctx.fillStyle = lightBase ? '#123524' : cols[1];
      ctx.fillRect(0, 0, w, h * range(rng, 0.3, 0.6));
      ctx.restore();
      var leafCol = lightBase ? '#123524' : '#8FA98F';
      var leafCol2 = lightBase ? '#8FA98F' : cols[1];
      var stemCol = lightBase ? '#5C7A5C' : '#8FA98F';
      var flowerCol = pick([cols[0], cols[1], '#E2725B'], rng);
      var accentCol = lightBase ? '#E2725B' : cols[0];
      var cell = Math.min(w, h) / 6.5;
      var nx = Math.ceil(w / cell) + 1;
      var ny = Math.ceil(h / cell) + 1;
      var i, j, x, y, kind, s, ang, lx, ly, k;
      for (j = 0; j < ny; j++) {
        for (i = 0; i < nx; i++) {
          // Bleed off edges: grid starts half a cell outside the canvas.
          x = (i - 0.5) * cell + range(rng, -cell * 0.3, cell * 0.3);
          y = (j - 0.5) * cell + range(rng, -cell * 0.3, cell * 0.3);
          kind = rng();
          s = cell * range(rng, 0.28, 0.5);
          ang = range(rng, 0, Math.PI * 2);
          if (kind < 0.45) {
            // Leaf: two bezier curves forming a pointed leaf, plus centre vein.
            ctx.save();
            ctx.translate(x, y);
            ctx.rotate(ang);
            ctx.fillStyle = rng() < 0.5 ? leafCol : leafCol2;
            ctx.globalAlpha = range(rng, 0.75, 1);
            ctx.beginPath();
            ctx.moveTo(0, -s);
            ctx.bezierCurveTo(s * 0.55, -s * 0.3, s * 0.55, s * 0.3, 0, s);
            ctx.bezierCurveTo(-s * 0.55, s * 0.3, -s * 0.55, -s * 0.3, 0, -s);
            ctx.closePath();
            ctx.fill();
            ctx.globalAlpha = 0.7;
            ctx.strokeStyle = lightBase ? '#E7DCCF' : '#123524';
            ctx.lineWidth = Math.max(1, s * 0.06);
            ctx.lineCap = 'round';
            ctx.beginPath();
            ctx.moveTo(0, -s * 0.85);
            ctx.lineTo(0, s * 0.85);
            ctx.stroke();
            ctx.restore();
          } else if (kind < 0.75) {
            // Flower: 5 small petals (ellipses) around a centre dot.
            ctx.save();
            ctx.translate(x, y);
            ctx.rotate(range(rng, 0, Math.PI * 2));
            ctx.fillStyle = rng() < 0.6 ? flowerCol : accentCol;
            ctx.globalAlpha = range(rng, 0.8, 1);
            for (k = 0; k < 5; k++) {
              ctx.save();
              ctx.rotate((k / 5) * Math.PI * 2);
              ctx.beginPath();
              ctx.ellipse(0, -s * 0.55, s * 0.28, s * 0.55, 0, 0, Math.PI * 2);
              ctx.fill();
              ctx.restore();
            }
            ctx.fillStyle = '#D4AF37';
            ctx.beginPath();
            ctx.arc(0, 0, s * 0.28, 0, Math.PI * 2);
            ctx.fill();
            ctx.restore();
          } else {
            // Wavy stem: bezier stroke with a small leaf at its tip.
            ctx.save();
            ctx.strokeStyle = stemCol;
            ctx.globalAlpha = range(rng, 0.6, 0.9);
            ctx.lineWidth = Math.max(1, s * 0.08);
            ctx.lineCap = 'round';
            ctx.beginPath();
            ctx.moveTo(x, y);
            ctx.bezierCurveTo(x + s * 0.6, y - s * 0.4, x - s * 0.5, y - s * 0.9, x + s * 0.3, y - s * 1.4);
            ctx.stroke();
            ctx.restore();
            // Small leaf at the stem tip.
            lx = x + s * 0.3;
            ly = y - s * 1.4;
            ctx.save();
            ctx.translate(lx, ly);
            ctx.rotate(range(rng, -0.8, 0.8));
            ctx.fillStyle = leafCol2;
            ctx.globalAlpha = 0.9;
            ctx.beginPath();
            ctx.moveTo(0, -s * 0.5);
            ctx.bezierCurveTo(s * 0.3, -s * 0.15, s * 0.3, s * 0.15, 0, s * 0.5);
            ctx.bezierCurveTo(-s * 0.3, s * 0.15, -s * 0.3, -s * 0.15, 0, -s * 0.5);
            ctx.closePath();
            ctx.fill();
            ctx.restore();
          }
        }
      }
      // Extra scattered filler motifs scaled by detail (sparse/normal/dense).
      var extra = Math.floor(18 * detail);
      for (k = 0; k < extra; k++) {
        x = range(rng, 0, w);
        y = range(rng, 0, h);
        s = cell * range(rng, 0.12, 0.22);
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(range(rng, 0, Math.PI * 2));
        ctx.fillStyle = rng() < 0.5 ? leafCol2 : accentCol;
        ctx.globalAlpha = range(rng, 0.5, 0.85);
        ctx.beginPath();
        ctx.moveTo(0, -s);
        ctx.bezierCurveTo(s * 0.55, -s * 0.3, s * 0.55, s * 0.3, 0, s);
        ctx.bezierCurveTo(-s * 0.55, s * 0.3, -s * 0.55, -s * 0.3, 0, -s);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }
      ctx.globalAlpha = 1;
    },
    heritagePattern: function (ctx, w, h, p, rng, detail) {
      var cols = p.colors;
      var base = pick([cols[2], cols[3], '#CB6042', '#3E1F3C', '#F2E8D5'], rng);
      // Avoid a base that clashes with the motif palette: keep it warm/dark/cream.
      ctx.fillStyle = base;
      ctx.fillRect(0, 0, w, h);
      var terra = '#CB6042';
      var gold = '#D4AF37';
      var indigo = '#2B3A67';
      var damson = '#3E1F3C';
      var cream = '#F2E8D5';
      var darkBase = (base === '#3E1F3C' || base === indigo || base === cols[2]);
      var motifA = darkBase ? gold : terra;
      var motifB = darkBase ? cream : indigo;
      var motifC = darkBase ? terra : damson;
      var accent = gold;
      var cell = Math.min(w, h) / 5.5;
      var nx = Math.ceil(w / cell) + 1;
      var ny = Math.ceil(h / cell) + 1;
      var i, j, x, y, s, k, kind;
      for (j = 0; j < ny; j++) {
        for (i = 0; i < nx; i++) {
          // Regular grid, alternating rows offset by half a cell.
          x = (i + (j % 2 ? 0.5 : 0)) * cell;
          y = j * cell + cell * 0.5;
          s = cell * range(rng, 0.32, 0.42);
          kind = (i + j) % 3;
          if (kind === 0) {
            // Paisley teardrop: bezier outline + inner dot + small arc.
            ctx.save();
            ctx.translate(x, y);
            ctx.rotate(range(rng, -0.4, 0.4) + (rng() < 0.5 ? 0 : Math.PI));
            ctx.fillStyle = motifA;
            ctx.globalAlpha = range(rng, 0.85, 1);
            ctx.beginPath();
            ctx.moveTo(0, -s);
            ctx.bezierCurveTo(s * 0.85, -s * 0.5, s * 0.7, s * 0.75, 0, s * 0.9);
            ctx.bezierCurveTo(-s * 0.7, s * 0.75, -s * 0.85, -s * 0.5, 0, -s);
            ctx.closePath();
            ctx.fill();
            ctx.fillStyle = accent;
            ctx.beginPath();
            ctx.arc(0, s * 0.15, s * 0.16, 0, Math.PI * 2);
            ctx.fill();
            ctx.strokeStyle = cream;
            ctx.lineWidth = Math.max(1, s * 0.07);
            ctx.lineCap = 'round';
            ctx.beginPath();
            ctx.arc(0, s * 0.1, s * 0.45, Math.PI * 0.15, Math.PI * 0.85);
            ctx.stroke();
            ctx.restore();
          } else if (kind === 1) {
            // 8-point star / rosette: two rotated squares + centre circle.
            ctx.save();
            ctx.translate(x, y);
            ctx.fillStyle = motifB;
            ctx.globalAlpha = range(rng, 0.85, 1);
            ctx.fillRect(-s * 0.55, -s * 0.55, s * 1.1, s * 1.1);
            ctx.rotate(Math.PI / 4);
            ctx.fillRect(-s * 0.55, -s * 0.55, s * 1.1, s * 1.1);
            ctx.rotate(-Math.PI / 4);
            ctx.fillStyle = accent;
            ctx.beginPath();
            ctx.arc(0, 0, s * 0.3, 0, Math.PI * 2);
            ctx.fill();
            ctx.fillStyle = base;
            ctx.beginPath();
            ctx.arc(0, 0, s * 0.13, 0, Math.PI * 2);
            ctx.fill();
            ctx.restore();
          } else {
            // Rosette: ring of small petals (ellipses) around a centre dot.
            ctx.save();
            ctx.translate(x, y);
            ctx.fillStyle = motifC;
            ctx.globalAlpha = range(rng, 0.85, 1);
            for (k = 0; k < 8; k++) {
              ctx.save();
              ctx.rotate((k / 8) * Math.PI * 2);
              ctx.beginPath();
              ctx.ellipse(0, -s * 0.55, s * 0.2, s * 0.45, 0, 0, Math.PI * 2);
              ctx.fill();
              ctx.restore();
            }
            ctx.fillStyle = accent;
            ctx.beginPath();
            ctx.arc(0, 0, s * 0.28, 0, Math.PI * 2);
            ctx.fill();
            ctx.restore();
          }
          // Small diamond dot between motifs (at the cell corner).
          ctx.save();
          ctx.translate(x + cell * 0.5, y + cell * 0.5);
          ctx.rotate(Math.PI / 4);
          ctx.fillStyle = accent;
          ctx.globalAlpha = 0.9;
          var d = cell * 0.09;
          ctx.fillRect(-d, -d, d * 2, d * 2);
          ctx.restore();
        }
      }
      // Detail-scaled second layer: tiny gold dots at cell centres of the offset rows.
      var dots = Math.floor(30 * detail);
      for (k = 0; k < dots; k++) {
        x = range(rng, 0, w);
        y = range(rng, 0, h);
        ctx.save();
        ctx.fillStyle = accent;
        ctx.globalAlpha = range(rng, 0.5, 0.9);
        ctx.beginPath();
        ctx.arc(x, y, Math.max(1, cell * 0.04), 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
      ctx.globalAlpha = 1;
    },
    retroRisograph: function (ctx, w, h, p, rng, detail) {
      var cols = p.colors;
      var paper = rng() < 0.45;
      var base = paper ? '#F4EFE6' : pick([cols[0], cols[1], cols[2], '#3B6FE0', '#E86AA8', '#7C4DFF', '#B8E62E', '#FFD21F'], rng);
      ctx.fillStyle = base;
      ctx.fillRect(0, 0, w, h);
      var punchy = ['#E8442E', '#3B6FE0', '#E86AA8', '#7C4DFF', '#B8E62E', '#FFD21F', '#111111'];
      var c1 = pick(punchy, rng);
      var c2 = pick(punchy, rng);
      var c3 = pick(punchy, rng);
      var mis = pick(punchy, rng);
      var nShapes = rangeInt(rng, 2, 4);
      var s, cx, cy, r, off, i;
      for (i = 0; i < nShapes; i++) {
        var shape = rangeInt(rng, 0, 3);
        var col = i === 0 ? c1 : (i === 1 ? c2 : c3);
        cx = range(rng, w * 0.15, w * 0.85);
        cy = range(rng, h * 0.15, h * 0.85);
        r = Math.min(w, h) * range(rng, 0.28, 0.55);
        off = range(rng, 4, 14) * (Math.min(w, h) / 1000 + 0.5);
        // Misregistration pass: same shape offset a few px, second colour, low alpha.
        ctx.save();
        ctx.globalAlpha = 0.45;
        ctx.fillStyle = mis;
        ctx.translate(off, off);
        if (shape === 0) {
          ctx.beginPath();
          ctx.arc(cx, cy, r, 0, Math.PI * 2);
          ctx.fill();
        } else if (shape === 1) {
          ctx.save();
          ctx.translate(cx, cy);
          ctx.rotate(range(rng, -0.9, 0.9));
          ctx.fillRect(-r * 1.4, -r * 0.22, r * 2.8, r * 0.44);
          ctx.restore();
        } else {
          ctx.beginPath();
          ctx.moveTo(cx, cy - r);
          ctx.lineTo(cx + r * 0.95, cy + r * 0.75);
          ctx.lineTo(cx - r * 0.95, cy + r * 0.75);
          ctx.closePath();
          ctx.fill();
        }
        ctx.restore();
        // Main pass.
        ctx.save();
        ctx.globalAlpha = 0.95;
        ctx.fillStyle = col;
        if (shape === 0) {
          ctx.beginPath();
          ctx.arc(cx, cy, r, 0, Math.PI * 2);
          ctx.fill();
        } else if (shape === 1) {
          ctx.save();
          ctx.translate(cx, cy);
          ctx.rotate(range(rng, -0.9, 0.9));
          ctx.fillRect(-r * 1.4, -r * 0.22, r * 2.8, r * 0.44);
          ctx.restore();
        } else {
          ctx.beginPath();
          ctx.moveTo(cx, cy - r);
          ctx.lineTo(cx + r * 0.95, cy + r * 0.75);
          ctx.lineTo(cx - r * 0.95, cy + r * 0.75);
          ctx.closePath();
          ctx.fill();
        }
        ctx.restore();
      }
      // Chunky black shape for the brutalist note. Dec 2026 v3: the
      // old thick black strokeRect frame is gone — no rectangular
      // frame is ever drawn. Instead a bold off-centre black RING
      // (a circle, not a rectangle) carries the same brutalist
      // weight without reading as a picture frame.
      if (rng() < 0.7) {
        ctx.save();
        ctx.strokeStyle = '#111111';
        ctx.lineWidth = Math.max(4, Math.min(w, h) * 0.02);
        ctx.beginPath();
        ctx.arc(w * range(rng, 0.3, 0.7), h * range(rng, 0.3, 0.7), Math.min(w, h) * range(rng, 0.18, 0.3), 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      } else {
        ctx.save();
        ctx.fillStyle = '#111111';
        ctx.globalAlpha = 0.9;
        var bx = range(rng, w * 0.1, w * 0.6);
        var by = range(rng, h * 0.1, h * 0.6);
        var bs = Math.min(w, h) * range(rng, 0.12, 0.22);
        ctx.fillRect(bx, by, bs, bs);
        ctx.restore();
      }
      // Rough brush streaks.
      var streaks = Math.floor(4 * detail) + 2;
      for (i = 0; i < streaks; i++) {
        ctx.save();
        ctx.strokeStyle = pick(punchy, rng);
        ctx.globalAlpha = range(rng, 0.5, 0.85);
        ctx.lineWidth = Math.max(3, Math.min(w, h) * range(rng, 0.01, 0.03));
        ctx.lineCap = 'round';
        var sx = range(rng, 0, w);
        var sy = range(rng, 0, h);
        ctx.beginPath();
        ctx.moveTo(sx, sy);
        ctx.bezierCurveTo(sx + range(rng, -w * 0.2, w * 0.2), sy + range(rng, -h * 0.2, h * 0.2), sx + range(rng, -w * 0.2, w * 0.2), sy + range(rng, -h * 0.2, h * 0.2), sx + range(rng, -w * 0.3, w * 0.3), sy + range(rng, -h * 0.3, h * 0.3));
        ctx.stroke();
        ctx.restore();
      }
      // Heavy grain speckle (capped well under 12000).
      var grain = Math.floor(2600 * detail);
      for (i = 0; i < grain; i++) {
        ctx.save();
        ctx.globalAlpha = range(rng, 0.08, 0.35);
        ctx.fillStyle = rng() < 0.6 ? '#111111' : pick(punchy, rng);
        var gs = range(rng, 1, Math.max(2, Math.min(w, h) * 0.004));
        ctx.fillRect(range(rng, 0, w), range(rng, 0, h), gs, gs);
        ctx.restore();
      }
      ctx.globalAlpha = 1;
    },
  bokehGlitter: function (ctx, w, h, p, rng, detail) {
      var d = detail || 1;
      var min = Math.min(w, h);
      var i, x, y, r, col, a, s;
      ctx.save();
      ctx.fillStyle = '#0B0F1A';
      ctx.fillRect(0, 0, w, h);
      ctx.restore();
      var quiet = rangeInt(rng, 0, 2);
      function inQuiet(qx, qy) {
        if (quiet === 0) return qx < w * 0.32;
        if (quiet === 2) return qx > w * 0.68;
        return qx > w * 0.35 && qx < w * 0.65 && qy > h * 0.3 && qy < h * 0.7;
      }
      // Cluster anchor OUTSIDE the quiet zone (Dec 2026 v2): the bokeh
      // circles and glow orbs gather around one point, size-graded,
      // instead of scattering uniformly over the whole frame.
      var anchorX, anchorY;
      if (quiet === 0) { anchorX = range(rng, w * 0.45, w * 0.85); anchorY = range(rng, h * 0.2, h * 0.8); }
      else if (quiet === 2) { anchorX = range(rng, w * 0.15, w * 0.55); anchorY = range(rng, h * 0.2, h * 0.8); }
      else { anchorX = rng() < 0.5 ? range(rng, w * 0.1, w * 0.3) : range(rng, w * 0.7, w * 0.9); anchorY = range(rng, h * 0.2, h * 0.8); }
      var gSpread = Math.max(w, h) * 0.5;
      var bokehCount = Math.round(55 * d);
      for (i = 0; i < bokehCount; i++) {
        var gang = rng() * Math.PI * 2;
        var gdist = Math.pow(rng(), 0.6) * gSpread;
        x = anchorX + Math.cos(gang) * gdist;
        y = anchorY + Math.sin(gang) * gdist;
        if (x < 0 || x > w || y < 0 || y > h) continue;
        if (inQuiet(x, y)) continue;
        r = range(rng, min * 0.015, min * 0.09) * (1.25 - gdist / gSpread * 0.7);
        col = pick(['#F5C451', '#FFFFFF', '#F7A8C4', '#F5C451', '#FFE9A8'], rng);
        a = range(rng, 0.08, 0.32);
        blob(ctx, x, y, r, col, a);
      }
      var orbs = rangeInt(rng, 3, 5);
      for (i = 0; i < orbs; i++) {
        x = anchorX + range(rng, -w * 0.12, w * 0.12);
        y = anchorY + range(rng, -h * 0.12, h * 0.12);
        r = range(rng, min * 0.08, min * 0.16);
        var g = ctx.createRadialGradient(x, y, 0, x, y, r);
        g.addColorStop(0, 'rgba(245,196,81,0.55)');
        g.addColorStop(0.5, 'rgba(245,196,81,0.18)');
        g.addColorStop(1, 'rgba(245,196,81,0)');
        ctx.save();
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
      var sparkCount = Math.round(320 * d);
      for (i = 0; i < sparkCount; i++) {
        x = range(rng, 0, w);
        y = range(rng, 0, h);
        if (inQuiet(x, y) && rng() < 0.75) continue;
        s = range(rng, min * 0.004, min * 0.014);
        col = pick(['#F5C451', '#FFFFFF', '#F5C451', '#FFE9A8'], rng);
        ctx.save();
        ctx.globalAlpha = range(rng, 0.5, 1);
        ctx.strokeStyle = col;
        ctx.lineWidth = Math.max(1, min * 0.002);
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(x - s, y);
        ctx.lineTo(x + s, y);
        ctx.moveTo(x, y - s);
        ctx.lineTo(x, y + s);
        ctx.stroke();
        ctx.restore();
      }
      var diaCount = Math.round(40 * d);
      for (i = 0; i < diaCount; i++) {
        x = range(rng, 0, w);
        y = range(rng, 0, h);
        if (inQuiet(x, y) && rng() < 0.75) continue;
        s = range(rng, min * 0.003, min * 0.009);
        col = pick(['#F5C451', '#FFFFFF'], rng);
        ctx.save();
        ctx.globalAlpha = range(rng, 0.5, 0.95);
        ctx.fillStyle = col;
        ctx.beginPath();
        ctx.moveTo(x, y - s);
        ctx.lineTo(x + s * 0.6, y);
        ctx.lineTo(x, y + s);
        ctx.lineTo(x - s * 0.6, y);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }
      ctx.globalAlpha = 1;
    },
    blueHour: function (ctx, w, h, p, rng, detail) {
      var d = detail || 1;
      var min = Math.min(w, h);
      var i, x, y;
      var g = ctx.createLinearGradient(0, 0, w, h);
      g.addColorStop(0, '#0F5C63');
      g.addColorStop(0.55, '#2563EB');
      g.addColorStop(1, '#0B1E3A');
      ctx.save();
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
      ctx.restore();
      var gx = range(rng, w * 0.25, w * 0.75);
      var gy = h * range(rng, 0.08, 0.3);
      var gr = Math.max(w, h) * range(rng, 0.35, 0.55);
      var glow = ctx.createRadialGradient(gx, gy, 0, gx, gy, gr);
      glow.addColorStop(0, 'rgba(95,212,232,0.55)');
      glow.addColorStop(0.55, 'rgba(95,212,232,0.25)');
      glow.addColorStop(1, 'rgba(95,212,232,0)');
      ctx.save();
      ctx.fillStyle = glow;
      ctx.fillRect(0, 0, w, h);
      ctx.restore();
      // Focal moon: solid disc with a crisp rim, the composition anchor.
      focalOrb(ctx, gx, gy, min * range(rng, 0.08, 0.12), '#F0EEE9', '#ffffff', 0.95);
      var streaks = rangeInt(rng, 4, 6);
      for (i = 0; i < streaks; i++) {
        y = range(rng, h * 0.1, h * 0.9);
        x = range(rng, 0, w * 0.4);
        var len = range(rng, w * 0.2, w * 0.6);
        ctx.save();
        ctx.globalAlpha = range(rng, 0.08, 0.2);
        ctx.strokeStyle = pick(['#FFFFFF', '#5FD4E8', '#BFEFFF'], rng);
        ctx.lineWidth = Math.max(1, min * range(rng, 0.0015, 0.004));
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(Math.min(w, x + len), y);
        ctx.stroke();
        ctx.restore();
      }
      if (rng() < 0.5) {
        var wx = range(rng, w * 0.2, w * 0.8);
        var wy = h * range(rng, 0.72, 0.88);
        var wr = Math.max(w, h) * range(rng, 0.12, 0.2);
        var warm = ctx.createRadialGradient(wx, wy, 0, wx, wy, wr);
        warm.addColorStop(0, 'rgba(232,168,56,0.30)');
        warm.addColorStop(1, 'rgba(232,168,56,0)');
        ctx.save();
        ctx.fillStyle = warm;
        ctx.fillRect(0, 0, w, h);
        ctx.restore();
      } else {
        ctx.save();
        ctx.globalAlpha = 0.18;
        ctx.fillStyle = '#E8A838';
        ctx.fillRect(0, h * 0.72, w, Math.max(2, h * 0.012));
        ctx.globalAlpha = 0.1;
        ctx.fillStyle = '#E7DCCF';
        ctx.fillRect(0, h * 0.72 + Math.max(2, h * 0.012), w, Math.max(1, h * 0.006));
        ctx.restore();
      }
      var grain = Math.round(1400 * d);
      ctx.save();
      ctx.globalAlpha = 0.04;
      ctx.fillStyle = '#FFFFFF';
      for (i = 0; i < grain; i++) {
        var gs = range(rng, 1, Math.max(2, min * 0.003));
        ctx.fillRect(range(rng, 0, w), range(rng, 0, h), gs, gs);
      }
      ctx.restore();
      ctx.globalAlpha = 1;
    },
    warmEarth: function (ctx, w, h, p, rng, detail) {
      var d = detail || 1;
      var min = Math.min(w, h);
      var i, x, y, r;
      fillBase(ctx, w, h, p, rng);
      ctx.save();
      ctx.globalAlpha = 0.25;
      ctx.fillStyle = '#E7DCCF';
      ctx.fillRect(0, 0, w, h);
      ctx.restore();
      var earth = ['#B5836A', '#5C4033', '#8A9A7B', '#D9C7A7', '#A9714B', '#C9A227'];
      var blotches = Math.round(8 * d);
      for (i = 0; i < blotches; i++) {
        x = range(rng, 0, w);
        y = range(rng, 0, h);
        r = range(rng, min * 0.15, min * 0.35);
        blob(ctx, x, y, r, pick(earth, rng), range(rng, 0.08, 0.18));
      }
      var bands = rangeInt(rng, 2, 4);
      for (i = 0; i < bands; i++) {
        y = range(rng, h * 0.08, h * 0.92);
        var bandH = h * range(rng, 0.04, 0.1);
        // Feathered strata band (Dec 2026 v2): the old band was a solid
        // rect with two hard dark edge lines spanning the full width —
        // exactly the straight-line artefact the user reported. A
        // vertical gradient (transparent -> colour -> transparent) keeps
        // the strata identity with no hard edge.
        var feather = bandH * 0.6;
        var bg = ctx.createLinearGradient(0, y - feather, 0, y + bandH + feather);
        var bandCol = pick(['#5C4033', '#B5836A', '#8A9A7B', '#FFFFFF'], rng);
        var bandA = range(rng, 0.25, 0.45);
        bg.addColorStop(0, hexToRgba(bandCol, 0));
        bg.addColorStop(feather / (bandH + 2 * feather), hexToRgba(bandCol, bandA));
        bg.addColorStop((feather + bandH) / (bandH + 2 * feather), hexToRgba(bandCol, bandA));
        bg.addColorStop(1, hexToRgba(bandCol, 0));
        ctx.fillStyle = bg;
        ctx.fillRect(0, y - feather, w, bandH + 2 * feather);
      }
      // Focal sun disc with a defined edge, low in the frame.
      focalOrb(ctx, w * range(rng, 0.25, 0.75), h * range(rng, 0.2, 0.45),
        min * range(rng, 0.07, 0.11), '#F5C451', '#ffffff', 0.9);
      var pebbles = Math.round(22 * d);
      for (i = 0; i < pebbles; i++) {
        x = range(rng, 0, w);
        y = range(rng, 0, h);
        r = range(rng, min * 0.004, min * 0.012);
        ctx.save();
        ctx.globalAlpha = range(rng, 0.15, 0.35);
        ctx.fillStyle = pick(earth, rng);
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
      var grain = Math.round(900 * d);
      ctx.save();
      ctx.globalAlpha = 0.04;
      ctx.fillStyle = '#5C4033';
      for (i = 0; i < grain; i++) {
        var gs = range(rng, 1, Math.max(2, min * 0.0025));
        ctx.fillRect(range(rng, 0, w), range(rng, 0, h), gs, gs);
      }
      ctx.restore();
      ctx.globalAlpha = 1;
    },
    doodleMaximalist: function (ctx, w, h, p, rng, detail) {
      var d = detail || 1;
      var min = Math.min(w, h);
      var i, j, x, y, s, col, kind;
      ctx.save();
      ctx.fillStyle = pick(['#F7F0E3', '#FDF6E3', p.colors[0], p.colors[1]], rng);
      ctx.fillRect(0, 0, w, h);
      ctx.restore();
      var cols = [p.colors[0], p.colors[1], p.colors[2], p.colors[3]];
      var blobs = Math.round(8 * d);
      for (i = 0; i < blobs; i++) {
        x = range(rng, 0, w);
        y = range(rng, 0, h);
        ctx.save();
        ctx.globalAlpha = range(rng, 0.12, 0.25);
        ctx.fillStyle = pick(cols, rng);
        ctx.beginPath();
        ctx.arc(x, y, range(rng, min * 0.05, min * 0.12), 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
      var n = Math.round(70 * d);
      for (i = 0; i < n; i++) {
        x = range(rng, min * 0.05, Math.max(min * 0.06, w - min * 0.05));
        y = range(rng, min * 0.05, Math.max(min * 0.06, h - min * 0.05));
        s = range(rng, min * 0.02, min * 0.07);
        col = pick(cols, rng);
        kind = rangeInt(rng, 0, 5);
        ctx.save();
        ctx.strokeStyle = col;
        ctx.fillStyle = col;
        ctx.lineWidth = range(rng, Math.max(1.5, min * 0.004), Math.max(3, min * 0.01));
        ctx.lineCap = 'round';
        ctx.globalAlpha = range(rng, 0.75, 1);
        if (kind === 0) {
          var segs = 12;
          ctx.beginPath();
          for (j = 0; j <= segs; j++) {
            var ang = (j / segs) * Math.PI * 2;
            var rr = s * range(rng, 0.85, 1.15);
            var px = x + Math.cos(ang) * rr;
            var py = y + Math.sin(ang) * rr;
            if (j === 0) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
          }
          ctx.closePath();
          ctx.stroke();
        } else if (kind === 1) {
          ctx.beginPath();
          ctx.moveTo(x - s, y);
          ctx.bezierCurveTo(x - s * 0.3, y - s, x + s * 0.3, y + s, x + s, y);
          ctx.stroke();
        } else if (kind === 2) {
          ctx.beginPath();
          for (j = 0; j < 10; j++) {
            var sang = (j / 10) * Math.PI * 2 - Math.PI / 2;
            var srad = (j % 2 === 0) ? s : s * 0.45;
            var sx = x + Math.cos(sang) * srad;
            var sy = y + Math.sin(sang) * srad;
            if (j === 0) ctx.moveTo(sx, sy);
            else ctx.lineTo(sx, sy);
          }
          ctx.closePath();
          if (rng() < 0.3) ctx.fill();
          else ctx.stroke();
        } else if (kind === 3) {
          ctx.beginPath();
          ctx.moveTo(x, y + s * 0.7);
          ctx.bezierCurveTo(x - s, y, x - s * 0.5, y - s * 0.8, x, y - s * 0.2);
          ctx.bezierCurveTo(x + s * 0.5, y - s * 0.8, x + s, y, x, y + s * 0.7);
          ctx.closePath();
          if (rng() < 0.3) ctx.fill();
          else ctx.stroke();
        } else if (kind === 4) {
          ctx.beginPath();
          ctx.moveTo(x - s, y);
          ctx.lineTo(x + s, y);
          ctx.moveTo(x + s, y);
          ctx.lineTo(x + s * 0.6, y - s * 0.35);
          ctx.moveTo(x + s, y);
          ctx.lineTo(x + s * 0.6, y + s * 0.35);
          ctx.stroke();
        } else {
          ctx.beginPath();
          ctx.arc(x, y, range(rng, min * 0.004, min * 0.012), 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }
      ctx.globalAlpha = 1;
    },
  };

  // ---- designed frame line (Dec 2026 round 4) ----------------------
  // The user corrected the round-2/3 direction: the border must STAY,
  // as an intentional design element — "বর্ডার তো অবশ্যই থাকতে হবে".
  // What stays gone: the coloured vignette band (the pink border —
  // the quiet wash is neutral now) and the luxuryDeco double border
  // with diamond corners (an empty picture frame). What this draws
  // instead: ONE thin crisp single stroke, inset from the edge, in a
  // palette-harmonious colour — never a wide band, never a soft fade.
  // Line width is proportional: ~1.5px at thumbnail scale, ~10px at
  // 5000px export. Deco/gold engines draw their own gold line;
  // other designs get this line on ~30% of designs (the `frame` flag
  // on the design record, drawn last in drawDesign so it stays
  // crisp over the overlay).
  function drawFrameLine(ctx, w, h, color, alpha) {
    var inset = Math.min(w, h) * 0.025;
    var lw = Math.max(1.5, Math.min(w, h) * 0.002);
    ctx.save();
    ctx.strokeStyle = color;
    ctx.globalAlpha = alpha;
    ctx.lineWidth = lw;
    ctx.strokeRect(inset, inset, w - inset * 2, h - inset * 2);
    ctx.restore();
    ctx.globalAlpha = 1;
  }
  // Warm accent for the gold/deco frame line: a GOLD tone only —
  // hue in the gold band (25-60°), preferring a mid luminance so it
  // reads on both the dark deco ground and goldFrame's ivory ground.
  // Pink/magenta/red are never accepted, even though Rose Gold
  // palettes are warm: the samples showed a magenta frame line on
  // gold (palette 68's #dd2c85). Warm cream is accepted only if no
  // gold tone exists. Falls back to classic gold.
  function warmAccentColor(p) {
    var best = null, bestScore = -1;
    var cream = null, creamScore = -1;
    for (var i = 0; i < p.colors.length; i++) {
      var c = p.colors[i];
      var r = parseInt(c.slice(1, 3), 16), g = parseInt(c.slice(3, 5), 16), b = parseInt(c.slice(5, 7), 16);
      var lum = lumOf(c);
      var mx = Math.max(r, g, b), mn = Math.min(r, g, b);
      if (mx - mn > 25) {
        var h = hueOf(c);
        if (h >= 25 && h <= 60) {
          var score = (mx - mn) - Math.abs(lum - 140) * 0.5;
          if (score > bestScore) { bestScore = score; best = c; }
        }
      } else if (lum > 140) {
        var cs = -Math.abs(lum - 170);
        if (cs > creamScore) { creamScore = cs; cream = c; }
      }
    }
    return best || cream || '#D4AF37';
  }
  // Frame-line colour for the general (non-deco) frame: the palette
  // colour that contrasts most with the ground the design sits on —
  // lightest on dark grounds, darkest on light ones — so the line is
  // always visible but muted (drawn at 0.6 alpha).
  function frameColorFor(p, engine) {
    if (DARK_GROUND_ENGINES.indexOf(engine) >= 0) return lightestColor(p);
    if (LIGHT_GROUND_ENGINES.indexOf(engine) >= 0) return darkestColor(p);
    var mean = 0;
    for (var i = 0; i < p.colors.length; i++) mean += lumOf(p.colors[i]);
    return (mean / p.colors.length > 140) ? darkestColor(p) : lightestColor(p);
  }

  // ---- overlays ------------------------------------------------------
  // A finishing layer applied after the engine: 0 = none, 1 = vignette,
  // 2 = light beam, 3 = soft circles, 4 = grain, 5 = frame. It changes
  // the look at a glance, so it multiplies the distinct looks.
  function applyOverlay(ctx, w, h, p, rng, overlay) {
    if (!overlay) return;
    if (overlay === 1) {
      var g = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.3, w / 2, h / 2, Math.max(w, h) * 0.75);
      g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(0,0,0,0.35)');
      ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
    } else if (overlay === 2) {
      var ang = rng() * Math.PI;
      var cx = w / 2, cy = h / 2, dx = Math.cos(ang), dy = Math.sin(ang);
      var g2 = ctx.createLinearGradient(cx - dx * w / 2, cy - dy * h / 2, cx + dx * w / 2, cy + dy * h / 2);
      g2.addColorStop(0, 'rgba(255,255,255,0)');
      g2.addColorStop(0.5, 'rgba(255,255,255,0.28)');
      g2.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g2; ctx.fillRect(0, 0, w, h);
    } else if (overlay === 3) {
      // Soft circles, clustered around ONE anchor point (size-graded)
      // instead of scattered over the whole frame.
      var ax = rng() * w, ay = rng() * h;
      for (var i = 0; i < 4; i++) {
        blob(ctx, ax + range(rng, -w * 0.12, w * 0.12), ay + range(rng, -h * 0.12, h * 0.12), Math.max(w, h) * range(rng, 0.08, 0.22), pick(p.colors, rng), range(rng, 0.15, 0.3));
      }
    } else if (overlay === 4) {
      var dots = Math.floor((w * h) / 4000);
      for (var j = 0; j < dots; j++) {
        ctx.globalAlpha = range(rng, 0.04, 0.14);
        ctx.fillStyle = rng() < 0.5 ? '#000000' : '#ffffff';
        var s = range(rng, 1, Math.max(2, w * 0.002));
        ctx.fillRect(rng() * w, rng() * h, s, s);
      }
      ctx.globalAlpha = 1;
    } else if (overlay === 5) {
      // Soft vignette (Dec 2026 v2): the old hard double frame
      // (strokeRect) drew two straight rectangle lines across the
      // design — the same seam family as the wash/zone defects.
      var vg = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.35, w / 2, h / 2, Math.max(w, h) * 0.75);
      vg.addColorStop(0, 'rgba(0,0,0,0)');
      vg.addColorStop(1, 'rgba(0,0,0,0.16)');
      ctx.fillStyle = vg; ctx.fillRect(0, 0, w, h);
    }
  }

  // ---- composition layouts -------------------------------------------
  // LAYOUTS: name -> focal point (relative coords) + quiet-zone rects
  // (relative coords) + fade direction. `fade` names the side where the
  // quiet wash is strongest (peak ~0.85 alpha); it always fades to
  // transparent toward the focal side — never a hard-edged rectangle.
  // `center` is a radial wash (strongest at the rect centre, fading
  // outward toward the focal edges). Corner layouts pick one of two
  // focal corners per design (deterministic from the layout rng); the
  // quiet zone is the opposite corner, selected by `forCorner`.
  var LAYOUT_NAMES = ['center', 'corner', 'diagonal', 'band', 'frame', 'split'];
  var LAYOUTS = {
    center: {
      focal: [0.5, 0.5],
      quiet: [
        { x: 0, y: 0, w: 1, h: 0.22, fade: 'top' },
        { x: 0, y: 0.78, w: 1, h: 0.22, fade: 'bottom' },
        { x: 0, y: 0, w: 0.14, h: 1, fade: 'left' },
        { x: 0.86, y: 0, w: 0.14, h: 1, fade: 'right' },
      ],
    },
    corner: {
      focal: [[0.85, 0.85], [0.85, 0.15]],
      quiet: [
        { x: 0, y: 0, w: 0.55, h: 0.55, fade: 'top-left', forCorner: 0 },
        { x: 0, y: 0.45, w: 0.55, h: 0.55, fade: 'bottom-left', forCorner: 1 },
      ],
    },
    diagonal: {
      focal: [0.5, 0.5],
      quiet: [
        { x: 0.62, y: 0, w: 0.38, h: 0.38, fade: 'top-right' },
        { x: 0, y: 0.62, w: 0.38, h: 0.38, fade: 'bottom-left' },
      ],
    },
    band: {
      focal: [0.5, 0.5],
      quiet: [
        { x: 0, y: 0, w: 1, h: 0.28, fade: 'top' },
        { x: 0, y: 0.72, w: 1, h: 0.28, fade: 'bottom' },
      ],
    },
    frame: {
      // Focal points pulled in from the edge (0.16/0.84, not 0.03/0.97
      // — and tighter than v2's 0.12/0.88, Dec 2026 round 3) so the
      // focal cluster sits inside the design, not half-clipped
      // against the frame edge reading as a stray edge mark.
      focal: [[0.5, 0.16], [0.5, 0.84], [0.16, 0.5], [0.84, 0.5]],
      quiet: [{ x: 0.18, y: 0.18, w: 0.64, h: 0.64, fade: 'center' }],
    },
    split: {
      focal: [0.75, 0.5],
      quiet: [{ x: 0, y: 0, w: 0.5, h: 1, fade: 'left' }],
    },
  };

  // Paint one quiet zone: a soft wash, strongest on the quiet side
  // and fading to transparent toward the focal side.
  // Dec 2026 v3 — THE COLOURED-BORDER FIX. The v2 wash painted a
  // PALETTE colour at 0.88 alpha along the frame edges, so the
  // `center` layout (top+bottom+left+right zones) drew a thick
  // coloured band on all four sides — the pink border the user
  // reported on the black neon image, and the pink halo on the
  // aurora image. The wash is now NEUTRAL (black or white, chosen
  // in applyLayout from the palette's overall lightness) and capped
  // at 0.36 alpha, so it only quiets detail — it can never read as
  // a coloured border. The `frame` layout's centre pool was the
  // smudged dark rectangle in the dots-grid sample; the same cap
  // keeps it a soft pool, never a visible box.
  function paintQuietZone(ctx, w, h, zone, color) {
    var x = zone.x * w, y = zone.y * h, zw = zone.w * w, zh = zone.h * h;
    var g;
    if (zone.fade === 'center') {
      // Quiet centre: one soft pool in the middle, fading to 0 just
      // before the frame edges (where the focal points sit).
      var cx = x + zw / 2, cy = y + zh / 2;
      var rad = Math.min(zw, zh) * 0.72;
      g = ctx.createRadialGradient(cx, cy, 0, cx, cy, rad);
      g.addColorStop(0, hexToRgba(color, 0.36));
      g.addColorStop(0.5, hexToRgba(color, 0.2));
      g.addColorStop(0.8, hexToRgba(color, 0.05));
      g.addColorStop(1, hexToRgba(color, 0));
      ctx.save();
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
      ctx.restore();
      return;
    }
    if (zone.fade === 'top-left' || zone.fade === 'top-right' ||
        zone.fade === 'bottom-left' || zone.fade === 'bottom-right') {
      // Quiet corner: a soft pool centred on the quiet corner, fading
      // to 0 well before the focal corner.
      var qx = zone.fade.indexOf('left') >= 0 ? x : x + zw;
      var qy = zone.fade.indexOf('top') >= 0 ? y : y + zh;
      var qrad = Math.min(w, h) * 0.85;
      g = ctx.createRadialGradient(qx, qy, 0, qx, qy, qrad);
      g.addColorStop(0, hexToRgba(color, 0.36));
      g.addColorStop(0.5, hexToRgba(color, 0.2));
      g.addColorStop(0.8, hexToRgba(color, 0.05));
      g.addColorStop(1, hexToRgba(color, 0));
      ctx.save();
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
      ctx.restore();
      return;
    }
    // Axis-aligned: linear gradient, alpha exactly 0 at the interior
    // (focal) edge. Strongest at the frame edge.
    if (zone.fade === 'top') {
      g = ctx.createLinearGradient(x, y, x, y + zh);
    } else if (zone.fade === 'bottom') {
      g = ctx.createLinearGradient(x, y + zh, x, y);
    } else if (zone.fade === 'left') {
      g = ctx.createLinearGradient(x, y, x + zw, y);
    } else { // 'right'
      g = ctx.createLinearGradient(x + zw, y, x, y);
    }
    g.addColorStop(0, hexToRgba(color, 0.36));
    g.addColorStop(0.5, hexToRgba(color, 0.2));
    g.addColorStop(0.8, hexToRgba(color, 0.05));
    g.addColorStop(1, hexToRgba(color, 0));
    ctx.save();
    ctx.fillStyle = g;
    ctx.fillRect(x, y, zw, zh);
    ctx.restore();
  }

  // Engine-agnostic composition step: quiet the copy-space zones with a
  // faded palette wash (genuinely quiet — holds ~0.55 alpha mid-zone),
  // then put 2-4 accent marks at the focal point(s): a solid core dot
  // + ring on the first point, softer blobs/rings on the rest
  // (alpha 0.3-0.5). The rng is the layout stream (seed + '|layout|'),
  // so the same seed renders identically at thumbnail and export size.
  // Dec 2026 quality round 2 — AMBIENT LIGHT, not a disc. The old
  // "soft glow only" focal (radius 0.28-0.38 minSide, alpha
  // 0.18-0.28, centred on the layout point) read as a big soft DISC
  // sitting in the middle of the design — on Paper it was the dark
  // central blob on ~9 of 20 designs. An ambient glow is instead
  // LARGE (0.5-0.7 minSide), FAINT (alpha 0.06-0.12, with a slow
  // two-stage falloff so there is no visible edge), and OFF-CENTRE:
  // its centre is pushed from the layout point toward a corner or
  // edge, so it reads as directional light falling across the frame,
  // never as an object sitting in it.
  function paintAmbientGlow(ctx, w, h, px, py, minSide, color, rng) {
    var dx = rng() < 0.5 ? -1 : 1, dy = rng() < 0.5 ? -1 : 1;
    var off = minSide * range(rng, 0.22, 0.38);
    var gx = Math.max(w * 0.08, Math.min(w * 0.92, px + dx * off));
    var gy = Math.max(h * 0.08, Math.min(h * 0.92, py + dy * off));
    var r = minSide * range(rng, 0.5, 0.7);
    var a = range(rng, 0.06, 0.12);
    var g = ctx.createRadialGradient(gx, gy, 0, gx, gy, r);
    g.addColorStop(0, hexToRgba(color, a));
    g.addColorStop(0.55, hexToRgba(color, a * 0.5));
    g.addColorStop(1, hexToRgba(color, 0));
    ctx.save();
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(gx, gy, r, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }

  function applyLayout(ctx, w, h, p, rng, layout, engine) {
    // Dec 2026 quality round 2 — material engines get NO layout
    // treatment at all: no wash, no focal. Measured cause of the
    // Paper batch's dark central blob: with the focal already
    // removed, the `frame` layout's quiet centre pool alone (black,
    // alpha up to 0.36, centred) still darkened the centre from
    // luminance ~140 to ~102 — the pool IS the blob. A copy-space
    // pool on a material surface reads as a stain, not as copy
    // space, so paper/plaster/quiet grounds skip the whole layout.
    if (NO_LAYOUT_TREATMENT_ENGINES.indexOf(engine) >= 0) return;
    var L = LAYOUTS[layout] || LAYOUTS.center;
    // Dec 2026 v3: the quiet wash is NEUTRAL, never a palette colour.
    // Average palette luminance decides the tone: a light palette
    // gets a white wash (lightens the copy space), a dark palette a
    // black wash (deepens it). A saturated palette colour at the
    // frame edge is exactly what drew the pink border in the user's
    // neon-noir sample, so no palette colour is ever used here.
    var tot = 0;
    for (var li = 0; li < p.colors.length; li++) tot += lumOf(p.colors[li]);
    var washColor = (tot / p.colors.length > 140) ? '#ffffff' : '#000000';
    var cornerIdx = 0;
    if (layout === 'corner') cornerIdx = rng() < 0.5 ? 0 : 1;
    // Quiet wash — SKIPPED on flat-solid grounds (round 3 rule): on a
    // flat ground the wash footprint itself reads as a soft-edged
    // rectangle, however well each zone fades. minimalQuiet's engine
    // now carries its own subtle structure instead.
    if (FLAT_GROUND_ENGINES.indexOf(engine) < 0) {
      for (var i = 0; i < L.quiet.length; i++) {
        var z = L.quiet[i];
        if (z.forCorner !== undefined && z.forCorner !== cornerIdx) continue;
        paintQuietZone(ctx, w, h, z, washColor);
      }
    }
    // Rule (c): never draw the layout focal where the engine already
    // has its own strong focal. natureSky's sun sits top-right and
    // is the design's focal; a second ring+dot at the layout point
    // floats mid-sky unrelated to sun, clouds or mountains.
    if (NO_LAYOUT_FOCAL_ENGINES.indexOf(engine) >= 0) return;
    // Focal point for this layout (computed before the focal-type
    // roll so the own-focal engines can reuse it for their faint
    // glow). Position varies: the focal may sit up to ±0.2 of the
    // frame away from the nominal layout point, so it is not
    // stamped in the same spot on every design.
    var fx, fy, t;
    if (layout === 'corner') {
      fx = L.focal[cornerIdx][0]; fy = L.focal[cornerIdx][1];
    } else if (layout === 'diagonal') {
      t = range(rng, 0.35, 0.65);
      fx = t; fy = t;
    } else if (layout === 'band') {
      fx = range(rng, 0.35, 0.65); fy = 0.5;
    } else if (layout === 'frame') {
      var e = L.focal[Math.floor(rng() * L.focal.length)];
      fx = e[0]; fy = e[1];
    } else if (layout === 'split') {
      fx = range(rng, 0.68, 0.88); fy = range(rng, 0.3, 0.7);
    } else { // center
      fx = 0.5; fy = 0.5;
    }
    var minSide = Math.min(w, h);
    var px = fx * w + range(rng, -0.2, 0.2) * w;
    var py = fy * h + range(rng, -0.2, 0.2) * h;
    px = Math.max(w * 0.08, Math.min(w * 0.92, px));
    py = Math.max(h * 0.08, Math.min(h * 0.92, py));
    // Focal colour — round 3 rules (a) and (b): the palette colour
    // farthest in luminance from the ground the cluster actually
    // sits on (see pickFocalColor), never near-black on a dark
    // ground. The old mean-threshold rule picked the darkest colour
    // for light-mean palettes even when the ground was dark — e.g.
    // palette 9 Mono (mean 156) gave near-black #111827 on the dark
    // aurora ground, a black hole at the frame edge. Gold engines
    // additionally only receive gold/warm palettes (paletteFor), so
    // the focal can never be bright blue on gold.
    var focalCol = pickFocalColor(p, engine);
    // Own-focal engines: at most a faint ambient glow, half the
    // time; never a ring or a dot — the engine's own focal is
    // already there. (Round 2: the old 0.35-radius / 0.18-alpha disc
    // at the layout point was the same disc defect, smaller.)
    if (OWN_FOCAL_ENGINES.indexOf(engine) >= 0) {
      if (rng() < 0.5) paintAmbientGlow(ctx, w, h, px, py, minSide, focalCol, rng);
      ctx.globalAlpha = 1;
      return;
    }
    // Dec 2026 quality round — VARIED focal treatment. The old
    // always-on glow + ring + dot cluster at the layout point is
    // what stamped the same thin ring + small dot on nearly every
    // design in the user's batches. Now the treatment is rolled
    // per design, and ring + dot are NEVER drawn together:
    //   ~40% no layout focal at all
    //   ~25% ambient light ONLY (large, faint, off-centre — never a disc)
    //   ~15% a single thin ring ONLY (no dot, no glow)
    //   ~10% a single small dot ONLY (no ring, no glow)
    //   ~10% ambient light again, or a small cluster of 2-3 tiny dots
    var roll = rng();
    if (roll < 0.40) {
      ctx.globalAlpha = 1;
      return; // no layout focal
    } else if (roll < 0.65) {
      // Ambient light ONLY — large, faint, off-centre (see
      // paintAmbientGlow). Never a centred disc.
      paintAmbientGlow(ctx, w, h, px, py, minSide, focalCol, rng);
    } else if (roll < 0.80) {
      // Single thin ring ONLY — varied radius, no dot, no glow.
      focalRing(ctx, px, py, minSide * range(rng, 0.07, 0.15), focalCol,
        range(rng, 0.5, 0.7), Math.max(2, minSide * 0.005));
    } else if (roll < 0.90) {
      // Single small dot ONLY — no ring, no glow.
      blob(ctx, px, py, minSide * range(rng, 0.025, 0.045), focalCol, 0.9);
    } else {
      // Ambient light again (round 2: the old "soft light pool"
      // was a 0.12-0.2-radius disc at alpha 0.2-0.3 — the same disc
      // defect, smaller — so it now follows the ambient-light rule),
      // or a small cluster of 2-3 tiny dots.
      if (rng() < 0.5) {
        paintAmbientGlow(ctx, w, h, px, py, minSide, focalCol, rng);
      } else {
        var nDots = rangeInt(rng, 2, 3);
        for (var di = 0; di < nDots; di++) {
          blob(ctx, px + range(rng, -minSide * 0.05, minSide * 0.05),
            py + range(rng, -minSide * 0.05, minSide * 0.05),
            minSide * range(rng, 0.012, 0.02), focalCol, range(rng, 0.6, 0.9));
        }
      }
    }
    ctx.globalAlpha = 1;
  }

  // Offscreen canvas for feathered compositing. Available in browsers
  // (document) and in node-canvas harnesses that provide a document
  // shim; returns null in minimal mock environments (Node unit tests),
  // where callers fall back to a plain hard clip.
  function makeOffscreen(w, h) {
    if (typeof document !== 'undefined' && document.createElement) {
      try {
        var c = document.createElement('canvas');
        c.width = Math.max(1, Math.round(w));
        c.height = Math.max(1, Math.round(h));
        return c;
      } catch (e) { return null; }
    }
    return null;
  }
  function releaseOffscreen(c) {
    if (c) { try { c.width = 0; c.height = 0; } catch (e) {} }
  }

  // Render the secondary engine over the primary. `zone` mode used to
  // clip to a hard rectangle/circle, which left a straight seam across
  // the design (the #1 defect in the user's samples — e.g. the vertical
  // line at 50% width in the teal geometric sample). Dec 2026 v2: the
  // secondary is drawn on an offscreen canvas that covers only the zone
  // + feather band, masked with a gradient (destination-in) that fades
  // across the zone boundary (~9% of the frame), so the secondary fades
  // in instead of starting at a hard line. The offscreen is released
  // immediately after compositing, to keep peak memory low at export
  // size. When no offscreen canvas exists (Node mock tests), the old
  // hard clip is used as a fallback.
  function drawSecondary(ctx, w, h, p, design, secRng) {
    if (!design.secondaryEngine || !ENGINES[design.secondaryEngine]) return;
    if (!design.blend) return;
    var zone = design.blend.zone || 'right';
    if (design.blend.mode !== 'zone') {
      ctx.save();
      ctx.globalAlpha = design.blend.alpha;
      ENGINES[design.secondaryEngine](ctx, w, h, p, secRng, (design.detail || 1) * 0.8);
      ctx.restore();
      ctx.globalAlpha = 1;
      return;
    }
    // Dec 2026 quality round 2 — feather widened 0.09 -> 0.16 of the
    // frame: at 0.09 the secondary's own dark ground still met the
    // primary along a near-straight line and read as two designs
    // glued together (abstract-spot #2/#4/#8). The fade now spans
    // ~32% of the frame, with eased stops so the seam is a slow
    // dissolve, not a line.
    var feather = Math.max(w, h) * 0.16;
    var R = Math.max(w, h) * 0.55;
    var zx0, zy0, zx1, zy1, radial;
    if (zone === 'left') { zx0 = 0; zy0 = 0; zx1 = w * 0.5; zy1 = h; radial = false; }
    else if (zone === 'top') { zx0 = 0; zy0 = 0; zx1 = w; zy1 = h * 0.35; radial = false; }
    else if (zone === 'bottom') { zx0 = 0; zy0 = h * 0.65; zx1 = w; zy1 = h; radial = false; }
    else if (zone === 'corner-br') { zx0 = w - R; zy0 = h - R; zx1 = w; zy1 = h; radial = true; }
    else if (zone === 'corner-tr') { zx0 = w - R; zy0 = 0; zx1 = w; zy1 = R; radial = true; }
    else if (zone === 'corner-bl') { zx0 = 0; zy0 = h - R; zx1 = R; zy1 = h; radial = true; }
    else if (zone === 'corner-tl') { zx0 = 0; zy0 = 0; zx1 = R; zy1 = R; radial = true; }
    else { zx0 = w * 0.5; zy0 = 0; zx1 = w; zy1 = h; radial = false; } // 'right'
    var ox = Math.max(0, zx0 - feather), oy = Math.max(0, zy0 - feather);
    var ow = Math.min(w, zx1 + feather) - ox, oh = Math.min(h, zy1 + feather) - oy;
    var off = makeOffscreen(ow, oh);
    if (!off) {
      // Fallback (mock environments): old hard clip.
      ctx.save();
      ctx.beginPath();
      if (zone === 'left') { ctx.moveTo(0, 0); ctx.lineTo(w * 0.5, 0); ctx.lineTo(w * 0.5, h); ctx.lineTo(0, h); ctx.closePath(); }
      else if (zone === 'top') { ctx.moveTo(0, 0); ctx.lineTo(w, 0); ctx.lineTo(w, h * 0.35); ctx.lineTo(0, h * 0.35); ctx.closePath(); }
      else if (zone === 'bottom') { ctx.moveTo(0, h * 0.65); ctx.lineTo(w, h * 0.65); ctx.lineTo(w, h); ctx.lineTo(0, h); ctx.closePath(); }
      else if (zone === 'corner-br') { ctx.arc(w, h, R, 0, Math.PI * 2); }
      else if (zone === 'corner-tr') { ctx.arc(w, 0, R, 0, Math.PI * 2); }
      else if (zone === 'corner-bl') { ctx.arc(0, h, R, 0, Math.PI * 2); }
      else if (zone === 'corner-tl') { ctx.arc(0, 0, R, 0, Math.PI * 2); }
      else { ctx.moveTo(w * 0.5, 0); ctx.lineTo(w, 0); ctx.lineTo(w, h); ctx.lineTo(w * 0.5, h); ctx.closePath(); }
      ctx.clip();
      ctx.globalAlpha = design.blend.alpha;
      ENGINES[design.secondaryEngine](ctx, w, h, p, secRng, (design.detail || 1) * 0.8);
      ctx.restore();
      ctx.globalAlpha = 1;
      return;
    }
    var octx = off.getContext('2d');
    octx.save();
    octx.translate(-ox, -oy);
    ENGINES[design.secondaryEngine](octx, w, h, p, secRng, (design.detail || 1) * 0.8);
    octx.restore();
    // Feather mask (local coords): keep the art deep inside the zone,
    // fade it to nothing across the band straddling the boundary.
    var mg;
    if (radial) {
      var ccx, ccy;
      if (zone === 'corner-br') { ccx = w - ox; ccy = h - oy; }
      else if (zone === 'corner-tr') { ccx = w - ox; ccy = 0 - oy; }
      else if (zone === 'corner-bl') { ccx = 0 - ox; ccy = h - oy; }
      else { ccx = 0 - ox; ccy = 0 - oy; }
      mg = octx.createRadialGradient(ccx, ccy, Math.max(0, R - feather), ccx, ccy, R + feather);
      mg.addColorStop(0, 'rgba(255,255,255,1)');
      mg.addColorStop(0.35, 'rgba(255,255,255,0.85)');
      mg.addColorStop(0.65, 'rgba(255,255,255,0.15)');
      mg.addColorStop(1, 'rgba(255,255,255,0)');
    } else {
      var gx0, gy0, gx1, gy1, first, last;
      if (zone === 'left') { gx0 = zx1 - feather - ox; gy0 = 0; gx1 = zx1 + feather - ox; gy1 = 0; first = 'rgba(255,255,255,1)'; last = 'rgba(255,255,255,0)'; }
      else if (zone === 'top') { gx0 = 0; gy0 = zy1 - feather - oy; gx1 = 0; gy1 = zy1 + feather - oy; first = 'rgba(255,255,255,1)'; last = 'rgba(255,255,255,0)'; }
      else if (zone === 'bottom') { gx0 = 0; gy0 = zy0 - feather - oy; gx1 = 0; gy1 = zy0 + feather - oy; first = 'rgba(255,255,255,0)'; last = 'rgba(255,255,255,1)'; }
      else { gx0 = zx0 - feather - ox; gy0 = 0; gx1 = zx0 + feather - ox; gy1 = 0; first = 'rgba(255,255,255,0)'; last = 'rgba(255,255,255,1)'; }
      mg = octx.createLinearGradient(gx0, gy0, gx1, gy1);
      mg.addColorStop(0, first);
      mg.addColorStop(0.35, first === 'rgba(255,255,255,1)' ? 'rgba(255,255,255,0.85)' : 'rgba(255,255,255,0.15)');
      mg.addColorStop(0.65, first === 'rgba(255,255,255,1)' ? 'rgba(255,255,255,0.15)' : 'rgba(255,255,255,0.85)');
      mg.addColorStop(1, last);
    }
    octx.save();
    octx.globalCompositeOperation = 'destination-in';
    octx.fillStyle = mg;
    octx.fillRect(0, 0, ow, oh);
    octx.restore();
    ctx.save();
    ctx.globalAlpha = design.blend.alpha;
    ctx.drawImage(off, ox, oy);
    ctx.restore();
    ctx.globalAlpha = 1;
    releaseOffscreen(off);
  }

  // ---- public API ----------------------------------------------------
  function drawDesign(canvas, design) {
    var ctx = canvas.getContext('2d');
    var w = canvas.width, h = canvas.height;
    var rng = mulberry32(hashString(design.seed + '|' + design.category.id));
    var palette = PALETTES[design.paletteIndex % PALETTES.length];
    var engine = ENGINES[design.engine] || ENGINES.linearGradient;
    ctx.save();
    ctx.clearRect(0, 0, w, h);
    engine(ctx, w, h, palette, rng, design.detail || 1);
    // Secondary engine (own rng stream, detail x0.8, alpha from the
    // design record) — skipped for single-engine designs and for
    // designs created before composites existed.
    if (design.secondaryEngine && design.blend) {
      var secRng = mulberry32(hashString(design.seed + '|sec|' + design.category.id));
      drawSecondary(ctx, w, h, palette, design, secRng);
    }
    // Composition layout (own rng stream, so the same seed renders
    // identically at thumbnail and export size) — after the secondary,
    // before the overlay.
    if (design.layout) {
      var layoutRng = mulberry32(hashString(design.seed + '|layout|' + design.category.id));
      applyLayout(ctx, w, h, palette, layoutRng, design.layout, design.engine);
    }
    applyOverlay(ctx, w, h, palette, rng, design.overlay || 0);
    // Dec 2026 v4 — designed frame line: a thin crisp stroke in a
    // palette-harmonious colour on ~30% of non-deco designs. Drawn
    // LAST (after the overlay) so it stays crisp. Deco/gold engines
    // draw their own frame line inside the engine and never get this
    // one (no double line). Never a band, never a soft fade.
    if (design.frame) drawFrameLine(ctx, w, h, frameColorFor(palette, design.engine), 0.6);
    ctx.restore();
    ctx.globalAlpha = 1;
    return canvas;
  }

  function createDesign(category, ratio, usedSet) {
    var seed = randomSeed();
    var size = pickUniqueSize(ratio, usedSet);
    var rng = mulberry32(hashString(seed));
    var primary = engineFor(category, rng);
    // Double-engine composite: ~50% stay single-engine; otherwise pick
    // a random compatible secondary for the primary. The blend (mode +
    // alpha, plus the zone for `zone` mode) is stored on the design so
    // drawing is deterministic from the record.
    var secondaryEngine = null, blend = null;
    if (rng() < 0.5) {
      var compat = SECONDARY_COMPAT[primary];
      if (compat && compat.length) {
        // Secondary discipline (category identity, v4): a secondary
        // must be in this group's allowed set (own engine family
        // minus other groups' signatures, plus the neutral set) AND
        // not blocked for the group. If that leaves nothing, the
        // design stays single-engine — in-character beats a
        // cross-group secondary (the old fallback to the full list
        // is gone).
        var blocked = GROUP_BLOCKED_SECONDARY[category.group] || [];
        var allowedSec = GROUP_ALLOWED_SECONDARY[category.group] || null;
        var allowed = compat.filter(function (e) {
          if (blocked.indexOf(e.engine) >= 0) return false;
          if (allowedSec && allowedSec.indexOf(e.engine) < 0) return false;
          return true;
        });
        if (allowed.length) {
          // Dec 2026 quality round 2 — geometricAbstract as a
          // secondary stamped the same hex+ring panel on ~40% of a
          // batch for linearGradient/meshGradient primaries. Two
          // brakes: (a) for those primaries it is dropped from the
          // choice half the time, so it is picked far less often;
          // (b) when it IS picked, its zone side is rolled per design
          // (left/right/top/bottom) instead of always 'right', so
          // panels do not all sit on the same side.
          if ((primary === 'linearGradient' || primary === 'meshGradient') && rng() < 0.5) {
            var nonGeo = allowed.filter(function (e) { return e.engine !== 'geometricAbstract'; });
            if (nonGeo.length) allowed = nonGeo;
          }
          var entry = pick(allowed, rng);
          secondaryEngine = entry.engine;
          blend = { mode: entry.mode, alpha: entry.alpha };
          if (entry.zone) {
            blend.zone = entry.zone;
            if (entry.engine === 'geometricAbstract') {
              blend.zone = pick(['left', 'right', 'top', 'bottom'], rng);
            }
          }
        }
      }
    }
    var layout = layoutFor(category.group, rng, category);
    // Designed frame line (v4): ~30% of non-deco designs get one thin
    // crisp frame line in a palette-harmonious colour (drawn last in
    // drawDesign). Deco/gold engines draw their own gold line, so
    // they never get this one too.
    var frame = GOLD_ENGINES.indexOf(primary) < 0 && rng() < 0.30;
    return {
      seed: seed,
      categoryId: category.id,
      category: { id: category.id, group: category.group, name: category.name },
      ratio: ratio,
      width: size.width,
      height: size.height,
      // A design's look = primary x secondary x palette x detail
      // x overlay x layout x frame. Per-category identity (Dec 2026):
      // engine varies per design inside the category's style family,
      // with the group's signature engine dominant (~72%) and the
      // variant order rotated per category, so each category's lead
      // variant differs from its group-mates'; palette comes ~80%
      // from the category's OWN 4-6 palette subset (top palette
      // weighted, so each category has a modal colour), ~10% from
      // the rest of the group family and ~10% from a small shared
      // pool (pool picks exclude palettes already in the family);
      // detail scales how dense the engine draws (sparse / normal /
      // dense); overlay adds a finishing layer (the category's
      // preferred overlay ~40% of the time; overlays that don't fit
      // the group are excluded); the secondary (when present) layers
      // a compatible accent engine from the group's own family or
      // the neutral set, never another group's signature engine;
      // and the layout sets the composition (copy-space wash +
      // focal accent), with the category's own rotated favoured
      // layout ~35% of the time and unfit layouts excluded.
      // Together: on the order of 10^5 distinct combinations.
      engine: primary,
      secondaryEngine: secondaryEngine,
      blend: blend,
      layout: layout,
      paletteIndex: paletteFor(category.group, rng, primary, category),
      detail: pick([0.6, 1, 1.6], rng),
      overlay: overlayFor(category.group, rng, category),
      frame: frame,
      createdAt: new Date().toISOString(),
    };
  }

  return {
    SIZE_RANGES: SIZE_RANGES,
    PALETTES: PALETTES,
    ENGINES: Object.keys(ENGINES),
    SECONDARY_COMPAT: SECONDARY_COMPAT,
    LAYOUTS: LAYOUTS,
    LAYOUT_NAMES: LAYOUT_NAMES,
    GROUP_PALETTES: GROUP_PALETTES,
    GOLD_SAFE_PALETTES: GOLD_SAFE_PALETTES,
    GOLD_ENGINES: GOLD_ENGINES,
    SHARED_PALETTE_POOL: SHARED_PALETTE_POOL,
    GROUP_BLOCKED_SECONDARY: GROUP_BLOCKED_SECONDARY,
    GROUP_ALLOWED_SECONDARY: GROUP_ALLOWED_SECONDARY,
    SIGNATURE_ENGINES: SIGNATURE_ENGINES,
    NEUTRAL_SECONDARY: NEUTRAL_SECONDARY,
    GROUP_BLOCKED_OVERLAYS: GROUP_BLOCKED_OVERLAYS,
    GROUP_BLOCKED_LAYOUTS: GROUP_BLOCKED_LAYOUTS,
    GROUP_LAYOUT_FAVOUR: GROUP_LAYOUT_FAVOUR,
    ENGINE_BY_GROUP: ENGINE_BY_GROUP,
    ENGINE_VARIANTS: ENGINE_VARIANTS,
    paletteFor: paletteFor,
    layoutFor: layoutFor,
    overlayFor: overlayFor,
    categorySlot: categorySlot,
    categoryPaletteSubset: categoryPaletteSubset,
    categoryLayoutFavour: categoryLayoutFavour,
    categoryOverlayPreference: categoryOverlayPreference,
    randomSeed: randomSeed,
    pickUniqueSize: pickUniqueSize,
    engineFor: engineFor,
    drawDesign: drawDesign,
    createDesign: createDesign,
  };
});
