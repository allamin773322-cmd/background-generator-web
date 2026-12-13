// Background Generator — web app logic.
// Works fully offline (localStorage) when BG_CONFIG.apiUrl is empty,
// and calls the backend (server/) when apiUrl is set. No credentials here.
//
// Rules shown in this UI:
// - Subscribers are ALWAYS unlimited (no daily limit, no credits).
//   Plans show price only.
// - NO credit system: generation is gated ONLY by the daily limit.
// - Free users: global free daily limit, or a personal limit set by the
//   admin beside that user's email — it stays until the admin changes it.
//   To give one user more, the admin raises that user's personal limit.
(function () {
  'use strict';
  console.log('Background Generator v2026.12.13a');
  var API = (window.BG_CONFIG && window.BG_CONFIG.apiUrl || '').replace(/\/$/, '');
  var store = {
    get: function (k, d) { try { var v = localStorage.getItem('bg_' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    // Returns true on success, false when the browser storage is full /
    // unavailable — callers (save) surface that instead of crashing.
    set: function (k, v) { try { localStorage.setItem('bg_' + k, JSON.stringify(v)); return true; } catch (e) { return false; } },
  };
  var state = {
    user: store.get('user', null),
    token: store.get('token', null),
    dailyLimit: store.get('dailyLimit', 20), // null = আনলিমিটেড
    personalLimit: store.get('personalLimit', null),
    plan: store.get('plan', 'free'),
    planActive: store.get('planActive', false),
    todayUsed: store.get('todayUsed', 0),
    todayDate: store.get('todayDate', new Date().toDateString()),
    designs: store.get('designs', []),
    usedSizes: new Set(store.get('usedSizes', [])),
    isAdmin: store.get('isAdmin', false),
    isOwner: false, // set from /api/me — never persisted locally
    ownerToken: null, // 15-minute owner token, memory only (NOT localStorage)
    usersUnlocked: false, // owner has unlocked the user list this session
    adminUnlocked: false,
    plans: null,
    freeDailyLimit: 20,
    bkashNumber: '',
    currency: '৳',
    myRequests: [],
    payPlan: null,
    customCategories: [],
  };
  if (state.todayDate !== new Date().toDateString()) { state.todayUsed = 0; state.todayDate = new Date().toDateString(); }
  // Shown once per session if the browser storage fills up. Never caps or
  // deletes the user's saved designs — it only tells them what to do.
  var saveWarned = false;
  function warnStorageFull() {
    if (saveWarned) return; saveWarned = true;
    var msg = 'ব্রাউজার স্টোরেজ ভরেছে — পুরোনো ডিজাইন মুছে ফেলুন।';
    var m = $('storageMsg'); if (m) m.textContent = msg;
    var g = $('genMsg');
    if (g && g.textContent.indexOf('স্টোরেজ') === -1) g.textContent = (g.textContent ? g.textContent + ' ' : '') + msg;
  }
  function save() {
    var ok = true;
    ok = store.set('user', state.user) && ok; ok = store.set('token', state.token) && ok;
    ok = store.set('dailyLimit', state.dailyLimit) && ok;
    ok = store.set('personalLimit', state.personalLimit) && ok;
    ok = store.set('plan', state.plan) && ok; ok = store.set('planActive', state.planActive) && ok;
    ok = store.set('todayUsed', state.todayUsed) && ok; ok = store.set('todayDate', state.todayDate) && ok;
    ok = store.set('designs', state.designs) && ok; ok = store.set('usedSizes', Array.from(state.usedSizes)) && ok;
    ok = store.set('isAdmin', state.isAdmin) && ok;
    if (!ok) warnStorageFull();
  }
  function $(id) { return document.getElementById(id); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function bn(n) { return String(n).replace(/[0-9]/g, function (ch) { return '০১২৩৪৫৬৭৮৯'[+ch]; }); }
  function api(path, opts) {
    if (!API) return Promise.reject(new Error('no-api'));
    opts = opts || {};
    // Extra headers (e.g. X-Owner-Token) merge with the defaults — they must
    // not wipe out Content-Type / Authorization.
    var headers = Object.assign({ 'Content-Type': 'application/json', 'Authorization': state.token ? 'Bearer ' + state.token : '' }, opts.headers || {});
    return fetch(API + path, Object.assign({}, opts, { headers: headers }))
      .then(function (r) { return r.json().then(function (j) { if (!r.ok) throw new Error(j.error || 'API error'); return j; }); });
  }
  function applyUser(u) {
    state.user = u; state.isAdmin = !!u.isAdmin; state.isOwner = !!u.isOwner;
    state.dailyLimit = (u.dailyLimit === undefined ? state.dailyLimit : u.dailyLimit);
    state.personalLimit = u.personalLimit != null ? u.personalLimit : null;
    state.plan = u.plan || 'free'; state.planActive = !!u.planActive;
    state.todayUsed = u.usedToday || 0;
  }
  function refreshStats() {
    $('todayStat').textContent = state.planActive ? (state.todayUsed + ' • আনলিমিটেড') : (state.todayUsed + ' / ' + state.dailyLimit);
    $('designStat').textContent = state.designs.length;
    // Login gating: the whole app (stats, tabs, all tab sections) stays
    // hidden until login; only the auth card + public note show.
    var appArea = $('appArea'); if (appArea) appArea.classList.toggle('hidden', !state.user);
    var pubNote = $('publicNote'); if (pubNote) pubNote.classList.toggle('hidden', !!state.user);
    $('modeBadge').textContent = API ? 'সার্ভার মোড / Server' : 'Demo / অফলাইন মোড';
    $('modeBadge').className = 'badge ' + (API ? 'online' : 'offline');
    $('userBadge').textContent = state.user ? state.user.name + (state.isOwner ? ' (Owner)' : state.isAdmin ? ' (Admin)' : '') + (state.planActive ? ' • ' + state.plan + ' (আনলিমিটেড)' : '') : 'লগইন করা হয়নি';
    $('adminTabBtn').classList.toggle('hidden', !state.isAdmin);
    $('logoutBtn').classList.toggle('hidden', !state.user);
    $('authCard').classList.toggle('hidden', !!state.user);
    $('cornerLogoutBtn').classList.toggle('hidden', !state.user);
    $('demoWarn').classList.toggle('hidden', !!API);
  }
  // Two-level category selection: MAIN = the 20 groups A–T (+ Custom),
  // SUB = the categories inside the selected main group, numbered
  // "N. Name" exactly as before.
  // - catSelect KEEPS its id and stays the SUB dropdown, so the generate
  //   handler and every other reference keep working unchanged.
  // - mainCatSelect is the new MAIN dropdown (20 groups; a "Custom"
  //   option appears only when admin-added custom categories exist).
  // - Choosing a main group clears the search box and shows that
  //   group's categories, selecting the first one.
  // - The search box still matches sub-category names AND numbers
  //   across ALL groups; picking a search match jumps the main
  //   dropdown to that category's group (see syncMainToSub).
  var CUSTOM_MAIN_VALUE = 'custom';
  function mainValue() { var m = $('mainCatSelect'); return m ? m.value : 'A'; }
  function fillMainCategories() {
    var sel = $('mainCatSelect'); if (!sel) return;
    var prev = sel.value;
    sel.innerHTML = '';
    BGCategories.groups.forEach(function (g) {
      var o = document.createElement('option'); o.value = g.letter;
      o.textContent = g.letter + ' — ' + g.name; sel.appendChild(o);
    });
    // Admin-added custom categories live under their own main option.
    if ((state.customCategories || []).length) {
      var oc = document.createElement('option'); oc.value = CUSTOM_MAIN_VALUE;
      oc.textContent = '★ নিজের ক্যাটাগরি — Custom'; sel.appendChild(oc);
    }
    // Keep the previous main selection when it still exists.
    var ok = false;
    for (var i = 0; i < sel.options.length; i++) if (sel.options[i].value === prev) ok = true;
    sel.value = ok ? prev : 'A';
  }
  function fillSubCategories(mainVal, filter) {
    var sel = $('catSelect'); sel.innerHTML = '';
    var q = (filter || '').toLowerCase().trim();
    function addCustomOptgroup(list) {
      if (!list.length) return;
      var og = document.createElement('optgroup'); og.label = '★ নিজের ক্যাটাগরি — Custom';
      list.forEach(function (c) { var o = document.createElement('option'); o.value = 'custom-' + c.id; o.textContent = c.name; og.appendChild(o); });
      sel.appendChild(og);
    }
    if (q) {
      // Search mode: matches across ALL groups, grouped by main group.
      var byGroup = {};
      BGCategories.categories.forEach(function (c) {
        var label = c.id + '. ' + c.name;
        if (label.toLowerCase().indexOf(q) === -1) return;
        (byGroup[c.group] = byGroup[c.group] || []).push(c);
      });
      BGCategories.groups.forEach(function (g) {
        var items = byGroup[g.letter];
        if (!items || !items.length) return;
        var og = document.createElement('optgroup'); og.label = g.letter + ' — ' + g.name;
        items.forEach(function (c) { var o = document.createElement('option'); o.value = c.id; o.textContent = c.id + '. ' + c.name; og.appendChild(o); });
        sel.appendChild(og);
      });
      addCustomOptgroup((state.customCategories || []).filter(function (c) { return c.name.toLowerCase().indexOf(q) !== -1; }));
    } else if (mainVal === CUSTOM_MAIN_VALUE) {
      addCustomOptgroup(state.customCategories || []);
    } else {
      BGCategories.categories.forEach(function (c) {
        if (c.group !== mainVal) return;
        var o = document.createElement('option'); o.value = c.id; o.textContent = c.id + '. ' + c.name; sel.appendChild(o);
      });
    }
    if (!sel.options.length) { var o = document.createElement('option'); o.textContent = 'কোনো ক্যাটাগরি মেলেনি'; sel.appendChild(o); }
  }
  function fillCategories(filter) {
    fillMainCategories();
    fillSubCategories(mainValue(), filter);
  }
  // After the user picks a sub-category (e.g. a search match from
  // another group), jump the main dropdown to that category's group
  // and rebuild the sub list for that group, keeping the selection.
  function syncMainToSub() {
    var v = $('catSelect').value;
    if (!v) return;
    var targetMain, targetVal = v;
    if (v.indexOf('custom-') === 0) { targetMain = CUSTOM_MAIN_VALUE; }
    else {
      var cat = BGCategories.categories.find(function (c) { return c.id === parseInt(v, 10); });
      if (!cat) return;
      targetMain = cat.group;
    }
    if (targetMain === mainValue() && !$('catSearch').value) return;
    $('mainCatSelect').value = targetMain;
    $('catSearch').value = '';
    fillSubCategories(targetMain, '');
    $('catSelect').value = targetVal;
  }
  // SVG version of a design (gradient + shapes from its palette).
  function makeSvg(d) {
    var p = BGGenerator.PALETTES[d.paletteIndex % BGGenerator.PALETTES.length];
    return '<svg xmlns="http://www.w3.org/2000/svg" width="' + d.width + '" height="' + d.height + '" viewBox="0 0 ' + d.width + ' ' + d.height + '">' +
      '<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="' + p.colors[0] + '"/><stop offset="0.55" stop-color="' + p.colors[1] + '"/><stop offset="1" stop-color="' + p.colors[2] + '"/></linearGradient></defs>' +
      '<rect width="100%" height="100%" fill="url(#g)"/>' +
      '<circle cx="' + (d.width * 0.7) + '" cy="' + (d.height * 0.3) + '" r="' + (Math.min(d.width, d.height) * 0.2) + '" fill="' + p.colors[3] + '" opacity="0.55"/>' +
      '<circle cx="' + (d.width * 0.25) + '" cy="' + (d.height * 0.7) + '" r="' + (Math.min(d.width, d.height) * 0.14) + '" fill="#ffffff" opacity="0.25"/></svg>';
  }
  // Real uncompressed TIFF from a canvas. Browsers cannot make TIFF
  // themselves (canvas.toBlob('image/tiff') returns null), so we write
  // the TIFF file directly: little-endian header + one strip of RGB data.
  function canvasToTiffBlob(cv) {
    var w = cv.width, h = cv.height;
    var img = cv.getContext('2d').getImageData(0, 0, w, h).data;
    // RGB bytes are written straight into the TIFF buffer below — no
    // second RGB copy in memory (a full-size canvas is already ~90MB of
    // RGBA; a copy would add another ~70MB and risk an out-of-memory crash).
    var entries = 9;
    var ifdSize = 2 + entries * 12 + 4;
    var bitsOffset = 8 + ifdSize;
    var pixelOffset = bitsOffset + 6;
    var rgbLen = w * h * 3;
    var buf = new ArrayBuffer(pixelOffset + rgbLen);
    var dv = new DataView(buf);
    dv.setUint8(0, 0x49); dv.setUint8(1, 0x49); // 'II' little-endian
    dv.setUint16(2, 42, true);
    dv.setUint32(4, 8, true); // IFD starts at byte 8
    dv.setUint16(8, entries, true);
    var p = 10;
    function tag(id, type, count, value) {
      dv.setUint16(p, id, true); dv.setUint16(p + 2, type, true);
      dv.setUint32(p + 4, count, true); dv.setUint32(p + 8, value, true); p += 12;
    }
    tag(256, 4, 1, w);            // ImageWidth
    tag(257, 4, 1, h);            // ImageLength
    tag(258, 3, 3, bitsOffset);   // BitsPerSample (8,8,8) — stored after IFD
    tag(259, 3, 1, 1);            // Compression: none
    tag(262, 3, 1, 2);            // Photometric: RGB
    tag(273, 4, 1, pixelOffset);  // StripOffsets
    tag(277, 3, 1, 3);            // SamplesPerPixel
    tag(278, 4, 1, h);            // RowsPerStrip
    tag(279, 4, 1, rgbLen);       // StripByteCounts
    dv.setUint32(p, 0, true);     // no next IFD
    dv.setUint16(bitsOffset, 8, true); dv.setUint16(bitsOffset + 2, 8, true); dv.setUint16(bitsOffset + 4, 8, true);
    var out = new Uint8Array(buf);
    for (var i = 0, j = pixelOffset; i < img.length; i += 4, j += 3) {
      out[j] = img[i]; out[j + 1] = img[i + 1]; out[j + 2] = img[i + 2];
    }
    return new Blob([buf], { type: 'image/tiff' });
  }
  // Free a full-size export canvas immediately after use: a 6000×3500
  // canvas holds ~80MB+ of pixels, so it must not linger while the next
  // design is rendered, or the tab runs out of memory.
  function releaseCanvas(cv) { cv.width = 0; cv.height = 0; }
  function downloadBlob(blob, filename) {
    var a = document.createElement('a'); a.href = URL.createObjectURL(blob);
    a.download = filename; a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); }, 5000);
  }
  function exportDesign(d, fmt) {
    if (fmt === 'svg') { downloadBlob(new Blob([makeSvg(d)], { type: 'image/svg+xml' }), d.seed + '.svg'); return; }
    var cv = document.createElement('canvas'); cv.width = d.width; cv.height = d.height;
    BGGenerator.drawDesign(cv, d);
    if (fmt === 'tiff') { var tiffBlob = canvasToTiffBlob(cv); releaseCanvas(cv); downloadBlob(tiffBlob, d.seed + '.tiff'); return; }
    var mime = fmt === 'jpg' ? 'image/jpeg' : fmt === 'webp' ? 'image/webp' : 'image/png';
    cv.toBlob(function (blob) {
      releaseCanvas(cv);
      if (!blob) { alert('এক্সপোর্ট করা যায়নি — এই ব্রাউজারে ' + fmt.toUpperCase() + ' সমর্থিত নয়। PNG ব্যবহার করুন।'); return; }
      downloadBlob(blob, d.seed + '.' + fmt);
    }, mime, 0.92);
  }
  function selectedDesigns() {
    return (state.designs || []).filter(function (d) { return d._selected; });
  }
  function updateBulkBar() {
    var n = selectedDesigns().length;
    $('selCount').textContent = n + 'টি সিলেক্ট করা হয়েছে';
    $('bulkDownloadBtn').disabled = n === 0;
  }
  // Lazy thumbnails: a card's canvas is drawn only when it scrolls into
  // view (IntersectionObserver), so opening My Designs with hundreds of
  // saved designs stays fast. Falls back to drawing at once where the
  // observer is unavailable.
  var thumbObserver = null;
  function getThumbObserver() {
    if (thumbObserver) return thumbObserver;
    if (typeof IntersectionObserver === 'undefined') return null;
    thumbObserver = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) {
        if (!en.isIntersecting) return;
        var cv = en.target; thumbObserver.unobserve(cv);
        if (cv._design && !cv._drawn) { cv._drawn = true; BGGenerator.drawDesign(cv, cv._design); }
      });
    }, { rootMargin: '200px' });
    return thumbObserver;
  }
  function designCard(d, selectable, lazy) {
    var div = document.createElement('div'); div.className = 'design';
    var cv = document.createElement('canvas'); cv.width = 480; cv.height = 360;
    if (lazy) {
      cv._design = d; cv.style.background = '#0f172a';
      var obs = getThumbObserver();
      if (obs) obs.observe(cv); else { cv._drawn = true; BGGenerator.drawDesign(cv, d); }
    } else {
      BGGenerator.drawDesign(cv, d);
    }
    var body = document.createElement('div'); body.className = 'body';
    body.innerHTML = '<b>' + esc(d.category.name) + '</b><p>Seed: ' + esc(d.seed) + '</p><p>সাইজ / Size: <b>' + d.width + ' × ' + d.height + ' px</b> • ' + esc(d.ratio) + '</p>';
    if (selectable) {
      var selRow = document.createElement('label'); selRow.className = 'note';
      var cb = document.createElement('input'); cb.type = 'checkbox'; cb.checked = !!d._selected;
      cb.onchange = function () { d._selected = cb.checked; updateBulkBar(); };
      selRow.appendChild(cb); selRow.appendChild(document.createTextNode(' সিলেক্ট করুন'));
      body.appendChild(selRow);
    }
    var actions = document.createElement('div'); actions.className = 'actions';
    ['png', 'jpg', 'webp', 'tiff', 'svg'].forEach(function (fmt) {
      var b = document.createElement('button'); b.type = 'button'; b.className = 'secondary'; b.textContent = fmt.toUpperCase();
      b.onclick = function () { exportDesign(d, fmt); };
      actions.appendChild(b);
    });
    body.appendChild(actions); div.appendChild(cv); div.appendChild(body);
    return div;
  }
  // My Designs: 24 cards per page + lazy thumbnails (see designCard).
  var MY_PAGE_SIZE = 24;
  var myShown = 0;
  function appendMyPage() {
    var list = state.designs.slice().reverse();
    var next = list.slice(myShown, myShown + MY_PAGE_SIZE);
    var g = $('myGrid');
    next.forEach(function (d) { g.appendChild(designCard(d, false, true)); });
    myShown += next.length;
    $('loadMoreMyBtn').classList.toggle('hidden', myShown >= list.length);
  }
  function renderMy() {
    var g = $('myGrid'); g.innerHTML = '';
    myShown = 0;
    var countEl = $('myCount');
    if (countEl) countEl.textContent = 'মোট ডিজাইন: ' + state.designs.length;
    $('loadMoreMyBtn').classList.add('hidden');
    if (!state.designs.length) { g.innerHTML = '<p class="note">এখনো কোনো ডিজাইন তৈরি হয়নি।</p>'; return; }
    appendMyPage();
  }
  function renderPlans() {
    var plans = state.plans || [
      { id: 'weekly', name: 'Weekly / সাপ্তাহিক', days: 7, price: 199 },
      { id: 'monthly', name: 'Monthly / মাসিক', days: 30, price: 499 },
      { id: 'yearly', name: 'Yearly / বাৎসরিক', days: 365, price: 4999 },
      { id: 'lifetime', name: 'Lifetime / লাইফটাইম', days: null, price: 9999 },
    ];
    var row = $('plansRow'); row.innerHTML = '';
    plans.forEach(function (p) {
      var div = document.createElement('div'); div.className = 'plan';
      var mine = state.planActive && state.plan === p.id;
      div.innerHTML = '<b>' + esc(p.name) + '</b>' +
        (mine ? ' <span class="badge unlimited">আপনার প্ল্যান</span>' : '') +
        '<p>' + esc(state.currency || '৳') + p.price + (p.days ? ' / ' + p.days + ' দিন' : ' / চিরদিন') + '</p>' +
        '<p class="note"><span class="badge unlimited">আনলিমিটেড</span> কোনো ডেইলি লিমিট নেই, যত খুশি বানান</p>';
      var pending = state.myRequests.some(function (r) { return r.plan === p.id && r.status === 'pending'; });
      var b = document.createElement('button'); b.type = 'button'; b.className = 'secondary';
      b.textContent = mine ? 'সক্রিয় আছে' : (pending ? 'পেন্ডিং — এডমিনের অপেক্ষায়' : 'বেছে নিন');
      b.disabled = mine || pending;
      b.onclick = function () {
        if (!state.user) { alert('আগে লগইন করুন।'); return; }
        if (!API) { alert(p.name + ' — Demo মোডে পেমেন্ট নেই। সার্ভার চালু করুন।'); return; }
        openPayForm(p);
      };
      div.appendChild(b); row.appendChild(div);
    });
    var free = document.createElement('div'); free.className = 'plan';
    free.innerHTML = '<b>Free / ফ্রি প্ল্যান</b><p>৳0</p>' +
      '<p class="note">ডেইলি লিমিট: <b>' + state.freeDailyLimit + 'টি / দিন</b> (এডমিন সেট করেন; ব্যক্তিগত লিমিট থাকলে সেটাই প্রযোজ্য)</p>';
    row.appendChild(free);
  }
  function mkBtn(text, fn) {
    var b = document.createElement('button'); b.type = 'button'; b.className = 'secondary'; b.textContent = text;
    b.onclick = fn; return b;
  }
  // One user = one table row (like the reference admin panel):
  // Email | Role | Plan (+admin activate) | Blocked | Daily limit | Actions
  function userRow(u) {
    var tr = document.createElement('tr');
    var isSub = !!u.planActive;
    var isSelf = state.user && state.user.id === u.id;
    // Email
    var tdEmail = document.createElement('td');
    tdEmail.innerHTML = '<b>' + esc(u.name) + '</b><br><span class="note">' + esc(u.email) + '</span>' +
      '<br><span class="note">আজ ব্যবহার: ' + (u.usedToday || 0) + '</span>';
    tr.appendChild(tdEmail);
    // Role
    var tdRole = document.createElement('td');
    tdRole.innerHTML = u.isOwner ? '<span class="badge unlimited">owner</span>' : u.isAdmin ? '<span class="badge">admin</span>' : 'user';
    tr.appendChild(tdRole);
    // Plan + admin direct activate (admit)
    var tdPlan = document.createElement('td');
    tdPlan.innerHTML = '<b>' + esc(u.plan) + '</b>' + (isSub ? ' <span class="badge unlimited">সক্রিয়</span>' : ' <span class="note">(trial)</span>') + '<br>';
    var planSel = document.createElement('select');
    [['free', 'Free'], ['weekly', 'Weekly'], ['monthly', 'Monthly'], ['yearly', 'Yearly'], ['lifetime', 'Lifetime']].forEach(function (opt) {
      var o = document.createElement('option'); o.value = opt[0]; o.textContent = opt[1];
      if (u.plan === opt[0]) o.selected = true; planSel.appendChild(o);
    });
    var actBtn = mkBtn('চালু করুন', function () {
      if (!API) { $('adminMsg').textContent = 'Demo মোডে প্ল্যান চালু করা যায় না — সার্ভার চালু করুন।'; return; }
      api('/api/admin/activate-plan', { method: 'POST', body: JSON.stringify({ userId: u.id, plan: planSel.value }) })
        .then(function () {
          $('adminMsg').textContent = planSel.value === 'free'
            ? u.name + ' (' + u.email + ')-এর প্ল্যান ফ্রি করা হয়েছে।'
            : u.name + ' (' + u.email + ')-এর ' + planSel.value + ' প্ল্যান চালু হয়েছে — এখন আনলিমিটেড।';
          renderAdmin();
        })
        .catch(function (e) { $('adminMsg').textContent = 'ত্রুটি: ' + e.message; });
    });
    actBtn.title = 'এডমিন নিজে এই ইউজারের প্ল্যান চালু/বদলাতে পারবে — পেমেন্ট আবেদন ছাড়াই';
    tdPlan.appendChild(planSel); tdPlan.appendChild(document.createTextNode(' ')); tdPlan.appendChild(actBtn);
    tr.appendChild(tdPlan);
    // Blocked
    var tdBlocked = document.createElement('td'); tdBlocked.textContent = u.blocked ? 'হ্যাঁ' : 'no';
    tr.appendChild(tdBlocked);
    // (No bonus/credit column — to give a user more, set their personal
    // daily limit in the Daily limit column; it applies every day.)
    // Daily limit (free users only)
    var tdLimit = document.createElement('td');
    if (isSub) {
      tdLimit.innerHTML = '<span class="badge unlimited">আনলিমিটেড</span>';
    } else {
      tdLimit.innerHTML = '<b>' + u.dailyLimit + '</b> <span class="note">প্রতিদিন / Per day</span><br>';
      var limitInput = document.createElement('input'); limitInput.type = 'number'; limitInput.min = '1'; limitInput.placeholder = 'যেমন 50 বা 100'; limitInput.value = u.hasPersonalLimit ? u.dailyLimit : ''; limitInput.style.width = '110px';
      var setBtn = mkBtn('সেট করুন / Set', function () {
        var v = parseInt(limitInput.value, 10);
        if (!(v > 0)) { $('adminMsg').textContent = 'লিমিটের সংখ্যা দিন (যেমন 50 বা 100)।'; return; }
        if (!API) { $('adminMsg').textContent = 'Demo মোডে লিমিট সেভ হয় না — সার্ভার চালু করুন।'; return; }
        api('/api/admin/limit', { method: 'POST', body: JSON.stringify({ userId: u.id, limit: v }) })
          .then(function () { $('adminMsg').textContent = u.name + ' (' + u.email + ')-এর ব্যক্তিগত লিমিট ' + v + ' সেভ হয়েছে — প্রতিদিন এটাই প্রযোজ্য হবে।'; renderAdmin(); })
          .catch(function (e) { $('adminMsg').textContent = 'ত্রুটি: ' + e.message; });
      });
      tdLimit.appendChild(limitInput); tdLimit.appendChild(document.createTextNode(' ')); tdLimit.appendChild(setBtn);
      if (u.hasPersonalLimit) {
        tdLimit.appendChild(document.createTextNode(' '));
        tdLimit.appendChild(mkBtn('মুছুন', function () {
          if (!API) return;
          api('/api/admin/limit', { method: 'POST', body: JSON.stringify({ userId: u.id, remove: true }) })
            .then(function () { $('adminMsg').textContent = u.name + '-এর ব্যক্তিগত লিমিট মোছা হয়েছে — এখন সবার লিমিট প্রযোজ্য হবে।'; renderAdmin(); })
            .catch(function (e) { $('adminMsg').textContent = 'ত্রুটি: ' + e.message; });
        }));
      }
    }
    tr.appendChild(tdLimit);
    // Actions: Block / Admin toggle / Remove
    var tdAct = document.createElement('td');
    var blockBtn = mkBtn(u.blocked ? 'Unblock' : 'Block', function () {
      if (!API) { $('adminMsg').textContent = 'Demo মোডে ব্লক করা যায় না — সার্ভার চালু করুন।'; return; }
      api('/api/admin/block', { method: 'POST', body: JSON.stringify({ userId: u.id, blocked: !u.blocked }) })
        .then(function () { $('adminMsg').textContent = u.name + ' (' + u.email + ') ' + (!u.blocked ? 'ব্লক করা হয়েছে — সে আর লগইন/জেনারেট করতে পারবে না।' : 'আনব্লক করা হয়েছে।'); renderAdmin(); })
        .catch(function (e) { $('adminMsg').textContent = 'ত্রুটি: ' + e.message; });
    });
    blockBtn.disabled = !!isSelf;
    var adminBtn = mkBtn(u.isAdmin ? 'এডমিন সরান' : 'এডমিন করুন', function () {
      if (!API) { $('adminMsg').textContent = 'Demo মোডে এডমিন বদলানো যায় না — সার্ভার চালু করুন।'; return; }
      api('/api/admin/make-admin', { method: 'POST', body: JSON.stringify({ userId: u.id, isAdmin: !u.isAdmin }) })
        .then(function () { $('adminMsg').textContent = u.name + ' (' + u.email + ') ' + (!u.isAdmin ? 'এখন এডমিন।' : 'আর এডমিন নয়।'); renderAdmin(); })
        .catch(function (e) { $('adminMsg').textContent = 'ত্রুটি: ' + e.message; });
    });
    adminBtn.disabled = !!isSelf; adminBtn.title = isSelf ? 'নিজের এডমিন সরানো যায় না' : '';
    var removeBtn = mkBtn('Remove', function () {
      if (!API) { $('adminMsg').textContent = 'Demo মোডে মোছা যায় না — সার্ভার চালু করুন।'; return; }
      if (!confirm('সত্যিই ' + u.name + ' (' + u.email + ') কে মুছে ফেলবেন?')) return;
      api('/api/admin/remove-user', { method: 'POST', body: JSON.stringify({ userId: u.id }) })
        .then(function () { $('adminMsg').textContent = u.name + ' (' + u.email + ') কে মোছা হয়েছে।'; renderAdmin(); })
        .catch(function (e) { $('adminMsg').textContent = 'ত্রুটি: ' + e.message; });
    });
    removeBtn.disabled = !!isSelf;
    tdAct.appendChild(blockBtn); tdAct.appendChild(document.createTextNode(' '));
    tdAct.appendChild(adminBtn); tdAct.appendChild(document.createTextNode(' '));
    tdAct.appendChild(removeBtn);
    // Transfer ownership: only the owner sees this, only on other ADMINS'
    // rows (never on non-admins, never on self).
    if (state.isOwner && u.isAdmin && !isSelf) {
      tdAct.appendChild(document.createTextNode(' '));
      tdAct.appendChild(mkBtn('মালিকানা দিন', function () {
        if (!API) { $('adminMsg').textContent = 'Demo মোডে মালিকানা বদলানো যায় না — সার্ভার চালু করুন।'; return; }
        if (!confirm(u.name + ' (' + u.email + ') কে মালিকানা দেবেন? আপনি আর মালিক থাকবেন না — উনি মালিক হবেন।')) return;
        api('/api/admin/transfer-ownership', { method: 'POST', body: JSON.stringify({ userId: u.id }) })
          .then(function () {
            $('adminMsg').textContent = 'মালিকানা ' + u.name + ' (' + u.email + ')-কে দেওয়া হয়েছে — আপনি এখন সাব-এডমিন।';
            state.ownerToken = null; state.usersUnlocked = false;
            // My own role changed — refresh it from the server.
            return api('/api/me').then(function (j) { applyUser(j.user); save(); refreshStats(); });
          })
          .then(function () { renderAdmin(); })
          .catch(function (e) { $('adminMsg').textContent = 'ত্রুটি: ' + e.message; });
      }));
    }
    tr.appendChild(tdAct);
    return tr;
  }
  // Owner-only: the user list is NOT loaded automatically. The owner
  // unlocks it with their password (POST /api/admin/owner-unlock), the
  // 15-minute token lives in memory only, and the list is then fetched
  // with the X-Owner-Token header.
  function loadUsers() {
    var wrap = $('adminUsers');
    if (!state.ownerToken) {
      wrap.innerHTML = '<p class="note">ইউজার তালিকা দেখতে উপরে মালিকের পাসওয়ার্ড দিয়ে "ইউজার তালিকা খুলুন" চাপুন।</p>';
      $('usersCount').textContent = '';
      $('refreshUsersBtn').classList.add('hidden');
      return;
    }
    wrap.innerHTML = '<p class="note">লোড হচ্ছে…</p>';
    api('/api/admin/users', { headers: { 'X-Owner-Token': state.ownerToken } })
      .then(function (j) {
        var users = j.users || [];
        var admins = users.filter(function (u) { return u.isAdmin; }).length;
        $('usersCount').textContent = 'মোট ইউজার: ' + users.length + ', এডমিন: ' + admins;
        $('refreshUsersBtn').classList.remove('hidden');
        if (!users.length) { wrap.innerHTML = '<p class="note">এখনো কোনো ইউজার নেই।</p>'; return; }
        wrap.innerHTML = '';
        var scroll = document.createElement('div'); scroll.style.overflowX = 'auto';
        var table = document.createElement('table'); table.className = 'admin-table';
        table.innerHTML = '<thead><tr><th>Email</th><th>Role</th><th>Plan</th><th>Blocked</th><th>দৈনিক লিমিট / Daily limit</th><th>Actions</th></tr></thead>';
        var tbody = document.createElement('tbody');
        users.forEach(function (u) { tbody.appendChild(userRow(u)); });
        table.appendChild(tbody); scroll.appendChild(table); wrap.appendChild(scroll);
      })
      .catch(function (e) {
        // Token expired / not allowed any more — ask for the password again.
        state.ownerToken = null; state.usersUnlocked = false;
        $('usersCount').textContent = '';
        $('refreshUsersBtn').classList.add('hidden');
        $('ownerUnlockMsg').textContent = 'আবার পাসওয়ার্ড দিন — ইউজার তালিকার অনুমতি শেষ হয়েছে।';
        wrap.innerHTML = '<p class="note">ইউজার তালিকা দেখতে উপরে মালিকের পাসওয়ার্ড দিয়ে "ইউজার তালিকা খুলুন" চাপুন।</p>';
      });
  }
  // Any admin (owner or sub-admin) may see payment requests.
  function loadPaymentRequests() {
    var prWrap = $('payRequests'); prWrap.innerHTML = '<p class="note">লোড হচ্ছে…</p>';
    api('/api/admin/payment-requests')
      .then(function (j) {
        prWrap.innerHTML = '';
        if (!j.requests.length) { prWrap.innerHTML = '<p class="note">কোনো পেমেন্ট আবেদন নেই।</p>'; return; }
        var scroll = document.createElement('div'); scroll.style.overflowX = 'auto';
        var table = document.createElement('table'); table.className = 'admin-table';
        table.innerHTML = '<thead><tr><th>User</th><th>Plan</th><th>Price / দাম</th><th>Txn</th><th>Status</th><th>Actions</th></tr></thead>';
        var tbody = document.createElement('tbody');
        j.requests.forEach(function (r) {
          var tr = document.createElement('tr');
          var st = r.status === 'pending' ? '<span class="badge">pending</span>'
            : r.status === 'approved' ? '<span class="badge unlimited">approved</span>' : '<span class="badge">rejected</span>';
          var td = document.createElement('td'); td.innerHTML = esc(r.email) + '<br><span class="note">' + esc(r.name) + '</span>'; tr.appendChild(td);
          td = document.createElement('td'); td.textContent = r.plan; tr.appendChild(td);
          td = document.createElement('td'); td.textContent = (state.currency || '৳') + r.price; tr.appendChild(td);
          td = document.createElement('td'); td.textContent = r.txnId; tr.appendChild(td);
          td = document.createElement('td'); td.innerHTML = st; tr.appendChild(td);
          td = document.createElement('td');
          if (r.status === 'pending') {
            td.appendChild(mkBtn('অ্যাপ্রুভ করুন', function () {
              api('/api/admin/payment-requests/' + r.id + '/approve', { method: 'POST' })
                .then(function () { $('adminMsg').textContent = r.name + ' (' + r.email + ')-এর ' + r.plan + ' প্ল্যান চালু হয়েছে — এখন আনলিমিটেড।'; renderAdmin(); })
                .catch(function (e) { $('adminMsg').textContent = 'ত্রুটি: ' + e.message; });
            }));
            td.appendChild(document.createTextNode(' '));
            td.appendChild(mkBtn('রিজেক্ট করুন', function () {
              api('/api/admin/payment-requests/' + r.id + '/reject', { method: 'POST' })
                .then(function () { $('adminMsg').textContent = r.name + '-এর আবেদন রিজেক্ট করা হয়েছে — প্ল্যান ফ্রিই থাকবে।'; renderAdmin(); })
                .catch(function (e) { $('adminMsg').textContent = 'ত্রুটি: ' + e.message; });
            }));
          } else { td.textContent = '—'; }
          tr.appendChild(td);
          tbody.appendChild(tr);
        });
        table.appendChild(tbody); scroll.appendChild(table); prWrap.appendChild(scroll);
      })
      .catch(function (e) { prWrap.innerHTML = '<p class="note">ত্রুটি: ' + esc(e.message) + '</p>'; });
  }
  // Owner-only: prices / free limit / bKash settings.
  function loadAdminSettings() {
    api('/api/admin/settings')
      .then(function (j) {
        state.freeDailyLimit = j.settings.dailyLimit;
        state.bkashNumber = j.settings.bkashNumber || ''; state.currency = j.settings.currency || '৳';
        $('globalLimitInput').value = j.settings.dailyLimit;
        $('adminBkashInput').value = state.bkashNumber;
        $('priceCurrency').value = state.currency;
        var plans = j.settings.plans || {};
        [['Weekly', 'weekly'], ['Monthly', 'monthly'], ['Yearly', 'yearly'], ['Lifetime', 'lifetime']].forEach(function (pair) {
          var p = plans[pair[1]] || {};
          $('price' + pair[0]).value = p.price != null ? p.price : '';
        });
        renderPlans();
      })
      .catch(function () {});
  }
  function renderAdmin() {
    if (!state.adminUnlocked) { $('adminBody').classList.add('hidden'); return; }
    $('adminBody').classList.remove('hidden');
    var isSubAdmin = state.isAdmin && !state.isOwner;
    // Sub-admins see ONLY the Subscription Requests section.
    $('subAdminNote').classList.toggle('hidden', !isSubAdmin);
    ['pricesSection', 'freeSettingsSection', 'usersSection', 'addCatSection', 'multiAdminSection'].forEach(function (id) {
      $(id).classList.toggle('hidden', isSubAdmin);
    });
    $('payRequestsSection').classList.remove('hidden');
    if (!API) {
      $('adminUsers').innerHTML = '<p class="note">Demo মোডে ব্যবহারকারীর তালিকা দেখা যায় না — সার্ভার চালু করে (apiUrl বসিয়ে) এডমিন পাসওয়ার্ড দিয়ে আনলক করুন।</p>';
      return;
    }
    // Any admin: payment requests only.
    loadPaymentRequests();
    if (isSubAdmin) return; // Never call owner-only endpoints for a sub-admin.
    // Owner-only from here.
    loadAdminSettings();
    loadUsers(); // shows the password gate until the owner unlocks it
    renderCustomCatList();
  }
  function renderCustomCatList() {
    var list = $('customCatList'); if (!list) return;
    list.innerHTML = '';
    if (!state.customCategories.length) { list.innerHTML = '<p class="note">এখনো কোনো নিজের ক্যাটাগরি যোগ করা হয়নি।</p>'; return; }
    state.customCategories.forEach(function (c) {
      var row = document.createElement('div'); row.className = 'inline-controls';
      var span = document.createElement('span'); span.textContent = c.name;
      var del = mkBtn('মুছুন', function () {
        api('/api/admin/custom-category/' + c.id, { method: 'DELETE' })
          .then(function () { $('adminMsg').textContent = 'ক্যাটাগরি "' + c.name + '" মোছা হয়েছে।'; loadCustomCategories(); renderAdmin(); })
          .catch(function (e) { $('adminMsg').textContent = 'ত্রুটি: ' + e.message; });
      });
      row.appendChild(span); row.appendChild(del); list.appendChild(row);
    });
  }
  function loadCustomCategories() {
    if (!API) return;
    api('/api/custom-categories')
      .then(function (j) { state.customCategories = j.categories || []; fillCategories($('catSearch') ? $('catSearch').value : ''); })
      .catch(function () {});
  }
  function loadPlans() {
    if (!API) { renderPlans(); return; }
    api('/api/plans')
      .then(function (j) { state.plans = j.plans; state.freeDailyLimit = j.freeDailyLimit; state.bkashNumber = j.bkashNumber || ''; state.currency = j.currency || '৳'; renderPlans(); loadMyRequests(); })
      .catch(function () { renderPlans(); });
  }
  function loadMyRequests() {
    if (!API || !state.user) { state.myRequests = []; return; }
    api('/api/payment-requests/me')
      .then(function (j) { state.myRequests = j.requests || []; renderPlans(); })
      .catch(function () { state.myRequests = []; });
  }
  function openPayForm(p) {
    state.payPlan = p;
    $('payPlanInfo').textContent = p.name + ' — ' + esc(state.currency || '৳') + p.price + (p.days ? ' / ' + p.days + ' দিন' : ' / চিরদিন') + ' • আনলিমিটেড';
    $('payToInfo').textContent = state.bkashNumber
      ? 'এই নম্বরে ' + esc(state.currency || '৳') + p.price + ' পাঠান: ' + state.bkashNumber + ' (bKash — Send Money)'
      : 'এডমিন এখনো বিকাশ নম্বর বসাননি — আবেদন পাঠান, এডমিন নম্বর জানাবেন।';
    $('payTxnInput').value = ''; $('payMsg').textContent = '';
    $('payForm').classList.remove('hidden');
    $('payForm').scrollIntoView({ behavior: 'smooth', block: 'center' });
  }
  function doLogin(isRegister) {
    var name = $('nameInput').value.trim() || 'User';
    var email = $('emailInput').value.trim();
    var pw = $('passwordInput').value;
    if (!email || !pw) { $('authMsg').textContent = 'ইমেইল ও পাসওয়ার্ড দিন।'; return; }
    if (API) {
      var setupCode = isRegister ? $('setupCodeInput').value : '';
      api(isRegister ? '/api/register' : '/api/login', { method: 'POST', body: JSON.stringify({ name: name, email: email, password: pw, setupCode: setupCode }) })
        .then(function (j) {
          applyUser(j.user); state.token = j.token; $('setupCodeInput').value = ''; state.adminUnlocked = false; save(); refreshStats(); loadMyRequests();
          $('authMsg').textContent = 'স্বাগতম, ' + j.user.name + '!' + (j.user.planActive ? ' আপনার প্ল্যান আনলিমিটেড।' : ' আজ আপনি ' + (j.user.dailyLimit || 0) + 'টি পর্যন্ত বানাতে পারবেন।');
        }).catch(function (e) { $('authMsg').textContent = 'ত্রুটি: ' + e.message; });
      return;
    }
    // Demo/অফলাইন মোড: লোকাল লগইন। Demo মোডে কোনো এডমিন প্যানেল নেই।
    state.user = { name: name, email: email };
    state.isAdmin = false; state.adminUnlocked = false;
    save(); refreshStats(); $('authMsg').textContent = 'Demo লগইন সফল — স্বাগতম, ' + name + '! (Demo মোডে এডমিন প্যানেল দেখা যায় না।)';
  }
  $('loginBtn').onclick = function () { doLogin(false); };
  $('registerBtn').onclick = function () { doLogin(true); };
  function doLogout() { state.user = null; state.token = null; state.isAdmin = false; state.isOwner = false; state.ownerToken = null; state.usersUnlocked = false; state.adminUnlocked = false; state.myRequests = []; state.payPlan = null; save(); refreshStats(); renderPlans(); $('authMsg').textContent = 'লগআউট হয়েছে।'; }
  $('logoutBtn').onclick = doLogout;
  $('cornerLogoutBtn').onclick = doLogout;
  // Show/hide password (eye button) — login form + admin unlock.
  function bindPwToggle(btnId, inputId) {
    var b = $(btnId); if (!b) return;
    b.onclick = function () {
      var inp = $(inputId);
      var show = inp.type === 'password';
      inp.type = show ? 'text' : 'password';
      b.textContent = show ? '🙈' : '👁';
      b.title = show ? 'পাসওয়ার্ড লুকান' : 'পাসওয়ার্ড দেখান';
    };
  }
  bindPwToggle('togglePwBtn', 'passwordInput');
  bindPwToggle('toggleAdminPwBtn', 'adminPwInput');
  bindPwToggle('toggleOwnerPwBtn', 'ownerPwInput');
  bindPwToggle('toggleNewAdminPwBtn', 'newAdminPwInput');
  bindPwToggle('toggleCurAdminPwBtn', 'curAdminPwInput');
  bindPwToggle('toggleNewOwnerPwBtn', 'newOwnerPwInput');
  bindPwToggle('toggleCurOwnerPwBtn', 'curOwnerPwInput');
  // Set/change the SEPARATE admin-panel password (must differ from the
  // login password and from the owner password — the server rejects a
  // match). First-time set needs no current password; changing needs it.
  $('setAdminPwBtn').onclick = function () {
    var pw = $('newAdminPwInput').value;
    var cur = $('curAdminPwInput').value;
    if (!pw) { $('setAdminPwMsg').textContent = 'নতুন এডমিন পাসওয়ার্ড লিখুন।'; return; }
    if (!API) { $('setAdminPwMsg').textContent = 'Demo মোডে এডমিন পাসওয়ার্ড সেট হয় না — সার্ভার চালু করুন।'; return; }
    api('/api/admin/set-admin-password', { method: 'POST', body: JSON.stringify({ password: pw, currentPassword: cur || undefined }) })
      .then(function () { $('newAdminPwInput').value = ''; $('curAdminPwInput').value = ''; $('setAdminPwMsg').textContent = 'এডমিন পাসওয়ার্ড সেট হয়েছে — এখন থেকে এই পাসওয়ার্ড দিয়ে প্যানেল আনলক করবেন, লগইন পাসওয়ার্ড দিয়ে নয়। লিখে রাখুন।'; })
      .catch(function (e) { $('setAdminPwMsg').textContent = 'ত্রুটি: ' + e.message; });
  };
  // Set/change the SEPARATE owner password (owner only; must differ
  // from the login password and from the admin-panel password).
  $('setOwnerPwBtn').onclick = function () {
    var pw = $('newOwnerPwInput').value;
    var cur = $('curOwnerPwInput').value;
    if (!pw) { $('setOwnerPwMsg').textContent = 'নতুন মালিকের পাসওয়ার্ড লিখুন।'; return; }
    if (!API) { $('setOwnerPwMsg').textContent = 'Demo মোডে মালিকের পাসওয়ার্ড সেট হয় না — সার্ভার চালু করুন।'; return; }
    api('/api/admin/set-owner-password', { method: 'POST', body: JSON.stringify({ password: pw, currentPassword: cur || undefined }) })
      .then(function () { $('newOwnerPwInput').value = ''; $('curOwnerPwInput').value = ''; $('setOwnerPwMsg').textContent = 'মালিকের পাসওয়ার্ড সেট হয়েছে — এখন থেকে এই পাসওয়ার্ড দিয়ে ইউজার তালিকা খুলবেন। লিখে রাখুন।'; })
      .catch(function (e) { $('setOwnerPwMsg').textContent = 'ত্রুটি: ' + e.message; });
  };
  // My Designs: show the next 24 cards.
  $('loadMoreMyBtn').onclick = function () { appendMyPage(); };
  // Owner unlock for the user list (owner only, token kept in memory).
  $('openUsersBtn').onclick = function () {
    var pw = $('ownerPwInput').value;
    if (!pw) { $('ownerUnlockMsg').textContent = 'মালিকের পাসওয়ার্ড দিন।'; return; }
    if (!API) { $('ownerUnlockMsg').textContent = 'Demo মোডে ইউজার তালিকা খোলে না — সার্ভার চালু করুন।'; return; }
    api('/api/admin/owner-unlock', { method: 'POST', body: JSON.stringify({ password: pw }) })
      .then(function (j) {
        state.ownerToken = j.ownerToken; state.usersUnlocked = true;
        $('ownerPwInput').value = '';
        $('ownerUnlockMsg').textContent = 'ইউজার তালিকা খোলা হয়েছে (১৫ মিনিটের জন্য)।';
        loadUsers();
      })
      .catch(function (e) { $('ownerUnlockMsg').textContent = 'ত্রুটি: ' + e.message; });
  };
  $('refreshUsersBtn').onclick = function () { loadUsers(); };
  // Two-level selection wiring: main change clears the search and
  // shows that group's sub-categories; search matches across ALL
  // groups; picking a sub-category syncs the main dropdown to its group.
  $('mainCatSelect').onchange = function () {
    $('catSearch').value = '';
    fillSubCategories(this.value, '');
  };
  $('catSearch').oninput = function () { fillSubCategories(mainValue(), this.value); };
  $('catSelect').onchange = function () { syncMainToSub(); };
  $('ratioSelect').onchange = function () {
    $('customSizeRow').classList.toggle('hidden', this.value !== 'custom');
  };
  $('unlockAdminBtn').onclick = function () {
    var pw = $('adminPwInput').value;
    if (!pw) { $('unlockMsg').textContent = 'এডমিন পাসওয়ার্ড দিন।'; return; }
    if (!API) { $('unlockMsg').textContent = 'Demo মোডে এডমিন প্যানেল খোলে না — সার্ভার চালু করুন।'; return; }
    api('/api/admin/unlock', { method: 'POST', body: JSON.stringify({ password: pw }) })
      .then(function () { state.adminUnlocked = true; $('unlockMsg').textContent = 'এডমিন প্যানেল আনলক হয়েছে।'; $('adminPwInput').value = ''; renderAdmin(); })
      .catch(function (e) { $('unlockMsg').textContent = 'ত্রুটি: ' + e.message; });
  };
  $('saveLimitBtn').onclick = function () {
    var v = parseInt($('globalLimitInput').value, 10);
    if (!(v > 0)) { $('adminMsg').textContent = 'সঠিক লিমিট দিন।'; return; }
    if (!API) { state.dailyLimit = v; save(); refreshStats(); $('adminMsg').textContent = 'গ্লোবাল ডেইলি লিমিট ' + v + ' সেট হয়েছে (Demo)।'; return; }
    api('/api/admin/limit', { method: 'POST', body: JSON.stringify({ limit: v }) })
      .then(function () { state.freeDailyLimit = v; $('adminMsg').textContent = 'সবার জন্য ফ্রি ডেইলি লিমিট ' + v + ' সেট হয়েছে। ব্যক্তিগত লিমিট যাদের আছে, তাদেরটা আগের মতোই থাকবে।'; renderPlans(); })
      .catch(function (e) { $('adminMsg').textContent = 'ত্রুটি: ' + e.message; });
  };
  // ---- Save all subscription prices at once ----
  $('savePricesBtn').onclick = function () {
    var prices = {
      weekly: parseInt($('priceWeekly').value, 10),
      monthly: parseInt($('priceMonthly').value, 10),
      yearly: parseInt($('priceYearly').value, 10),
      lifetime: parseInt($('priceLifetime').value, 10),
    };
    var cur = $('priceCurrency').value.trim() || '৳';
    if (Object.keys(prices).some(function (k) { return !(prices[k] >= 0); })) {
      $('adminMsg').textContent = 'সব দাম সঠিকভাবে দিন (০ বা তার বেশি)।'; return;
    }
    if (!API) { $('adminMsg').textContent = 'Demo মোডে দাম সেভ হয় না — সার্ভার চালু করুন।'; return; }
    api('/api/admin/prices', { method: 'POST', body: JSON.stringify({ prices: prices, currency: cur }) })
      .then(function (j) {
        state.plans = j.plans; state.currency = j.currency;
        renderPlans(); $('adminMsg').textContent = 'দাম সেভ হয়েছে — ইউজাররা Subscription ট্যাবে নতুন দাম দেখবে। সাবস্ক্রাইবাররা আনলিমিটেডই থাকবে।';
      })
      .catch(function (e) { $('adminMsg').textContent = 'ত্রুটি: ' + e.message; });
  };
  // ---- Add a custom category (no code change) ----
  $('addCatBtn').onclick = function () {
    var name = $('customCatInput').value.trim();
    if (!name) { $('adminMsg').textContent = 'ক্যাটাগরির নাম লিখুন।'; return; }
    if (!API) { $('adminMsg').textContent = 'Demo মোডে ক্যাটাগরি যোগ করা যায় না — সার্ভার চালু করুন।'; return; }
    api('/api/admin/custom-category', { method: 'POST', body: JSON.stringify({ name: name }) })
      .then(function () { $('customCatInput').value = ''; $('adminMsg').textContent = 'ক্যাটাগরি "' + name + '" যোগ হয়েছে — ক্যাটাগরি লিস্টে চলে এসেছে।'; loadCustomCategories(); renderAdmin(); })
      .catch(function (e) { $('adminMsg').textContent = 'ত্রুটি: ' + e.message; });
  };
  // ---- bKash payment form (plans tab) ----
  $('payCancelBtn').onclick = function () { $('payForm').classList.add('hidden'); state.payPlan = null; };
  $('paySubmitBtn').onclick = function () {
    var p = state.payPlan;
    if (!p) { $('payMsg').textContent = 'আগে একটি প্ল্যান বেছে নিন।'; return; }
    var txn = $('payTxnInput').value.trim();
    if (!/^[A-Za-z0-9]{4,30}$/.test(txn)) { $('payMsg').textContent = 'ট্রানজেকশন আইডি অথবা বিকাশ নম্বরের শেষ ৪ সংখ্যা দিন।'; return; }
    if (!API) { $('payMsg').textContent = 'Demo মোডে আবেদন পাঠানো যায় না — সার্ভার চালু করুন।'; return; }
    api('/api/payment-request', { method: 'POST', body: JSON.stringify({ plan: p.id, txnId: txn }) })
      .then(function () {
        $('payMsg').textContent = 'আবেদন পাঠানো হয়েছে — এডমিন অ্যাপ্রুভ করলে প্ল্যান চালু হবে।';
        $('payForm').classList.add('hidden'); state.payPlan = null; loadMyRequests();
      })
      .catch(function (e) { $('payMsg').textContent = 'ত্রুটি: ' + e.message; });
  };
  // ---- Admin: save receiving bKash number ----
  $('saveBkashBtn').onclick = function () {
    var n = $('adminBkashInput').value.replace(/[\s-]/g, '');
    if (n && !/^01[3-9]\d{8}$/.test(n)) { $('adminMsg').textContent = 'সঠিক বিকাশ নম্বর দিন (11 সংখ্যা, 01 দিয়ে শুরু)।'; return; }
    if (!API) { $('adminMsg').textContent = 'Demo মোডে এটা সেভ হয় না — সার্ভার চালু করুন।'; return; }
    api('/api/admin/bkash', { method: 'POST', body: JSON.stringify({ bkashNumber: n }) })
      .then(function (j) { state.bkashNumber = j.bkashNumber; $('adminMsg').textContent = n ? 'বিকাশ নম্বর ' + n + ' সেভ হয়েছে — ইউজাররা এই নম্বরে টাকা পাঠাবে।' : 'বিকাশ নম্বর মোছা হয়েছে।'; })
      .catch(function (e) { $('adminMsg').textContent = 'ত্রুটি: ' + e.message; });
  };
  // Note: admin email/password change was removed — multiple admins are used
  // instead (see the "এডমিন করুন" button on each user card).
  document.querySelectorAll('.tabs button').forEach(function (btn) {
    btn.onclick = function () {
      document.querySelectorAll('.tabs button').forEach(function (b) { b.classList.remove('active'); });
      btn.classList.add('active');
      ['generate', 'my', 'plans', 'admin'].forEach(function (t) { $('tab-' + t).classList.toggle('hidden', t !== btn.dataset.tab); });
      if (btn.dataset.tab === 'my') renderMy();
      if (btn.dataset.tab === 'plans') renderPlans();
      if (btn.dataset.tab === 'admin') renderAdmin();
    };
  });
  // Build qty design records for one category (no rendering, no
  // server sync). Shared by the single Generate button and the
  // text-file batch flow, so both use the same sizes and the same
  // per-category identity (the full category object is passed to
  // createDesign, so auto-selected categories get their own looks).
  function makeDesigns(cat, qty, ratio) {
    var made = [];
    for (var i = 0; i < qty; i++) {
      var d;
      if (ratio === 'custom') {
        var cw = Math.max(100, parseInt($('customWInput').value, 10) || 5000);
        var ch = Math.max(100, parseInt($('customHInput').value, 10) || 5000);
        var key = cw + 'x' + ch;
        if (state.usedSizes.has(key)) { cw += 10; ch += 10; }
        d = BGGenerator.createDesign(cat, '1:1', new Set());
        d.width = cw; d.height = ch; d.ratio = 'custom';
        state.usedSizes.add(cw + 'x' + ch);
      } else {
        d = BGGenerator.createDesign(cat, ratio, state.usedSizes);
      }
      made.push(d);
    }
    return made;
  }
  // Server registration in chunks of 50 (the server takes max 50 per
  // request). Non-blocking: onDone(status, errMsg) with status 'local'
  // (no API configured), 'done', or 'error'. Shared by single generate
  // and the batch flow.
  function registerChunks(made, onDone) {
    if (!API) { onDone('local'); return; }
    var chunks = [];
    for (var ci = 0; ci < made.length; ci += 50) chunks.push(made.slice(ci, ci + 50));
    (function sendChunk(i) {
      if (i >= chunks.length) { onDone('done'); return; }
      api('/api/generate', { method: 'POST', body: JSON.stringify({ designs: chunks[i] }) })
        .then(function (j) { state.todayUsed = j.usedToday; if (j.dailyLimit !== undefined) state.dailyLimit = j.dailyLimit; save(); refreshStats(); sendChunk(i + 1); })
        .catch(function (e) { onDone('error', e.message); });
    })(0);
  }
  $('generateBtn').onclick = function () {
    if (!state.user) { $('genMsg').textContent = 'আগে লগইন করুন — লগইন ছাড়া ডিজাইন বানানো যাবে না।'; return; }
    var catVal = $('catSelect').value;
    var cat = BGCategories.categories.find(function (c) { return c.id === parseInt(catVal, 10); });
    if (!cat && catVal.indexOf('custom-') === 0) {
      var cc = (state.customCategories || []).find(function (x) { return 'custom-' + x.id === catVal; });
      if (cc) cat = { id: cc.id, group: 'Custom', name: cc.name };
    }
    var qty = Math.max(1, Math.min(500, parseInt($('qtyInput').value, 10) || 5));
    var ratio = $('ratioSelect').value;
    if (!cat) { $('genMsg').textContent = 'একটি ক্যাটাগরি বেছে নিন।'; return; }
    if (state.dailyLimit != null && state.todayUsed + qty > state.dailyLimit) { $('genMsg').textContent = 'ডেইলি লিমিট শেষ — আজ আর ' + (state.dailyLimit - state.todayUsed) + 'টির বেশি বানানো যাবে না।'; return; }
    var grid = $('resultsGrid'); grid.innerHTML = '';
    state.designs.forEach(function (d) { d._selected = false; });
    var made = makeDesigns(cat, qty, ratio);
    state.currentGrid = made;
    $('bulkBar').classList.remove('hidden');
    $('selectAllBox').checked = false; updateBulkBar();
    // Designs are visible immediately; the server sync below runs in the
    // background and never blocks the cards.
    var syncStatus = API ? 'syncing' : 'local'; // syncing | done | error | local
    var syncError = '';
    var renderDone = false;
    function finalGenMsg() {
      var base = bn(qty) + 'টি ইউনিক ডিজাইন তৈরি হয়েছে — প্রতিটির সাইজ আলাদা।';
      if (syncStatus === 'local') return base;
      if (syncStatus === 'syncing') return base + ' সার্ভারে সিঙ্ক হচ্ছে…';
      if (syncStatus === 'done') return base + ' সার্ভারে সিঙ্ক হয়েছে ✓';
      return base + ' (লোকাল); সার্ভার বলছে: ' + syncError;
    }
    registerChunks(made, function (status, err) {
      syncStatus = status; syncError = err || '';
      if (renderDone) $('genMsg').textContent = finalGenMsg();
    });
    state.designs = state.designs.concat(made);
    state.todayUsed += qty;
    save(); refreshStats();
    // Render the cards in small batches (10 per animation frame) so the
    // page never freezes, even for 500 designs.
    var raf = window.requestAnimationFrame || function (f) { return setTimeout(f, 16); };
    var rendered = 0;
    (function renderBatch() {
      var end = Math.min(made.length, rendered + 10);
      for (; rendered < end; rendered++) grid.appendChild(designCard(made[rendered], true));
      if (rendered < made.length) {
        $('genMsg').textContent = bn(rendered) + '/' + bn(made.length) + ' তৈরি হচ্ছে…';
        raf(renderBatch);
      } else {
        renderDone = true;
        $('genMsg').textContent = finalGenMsg();
      }
    })();
  };
  // ---- Text-file batch generation (public/batch.js) ----
  // Preview rows live here (NOT in state — they hold DOM refs and must
  // never be persisted by save()): { line, tr, sel, qtyInput, statusEl }.
  var batchRows = [];
  // All 360 categories grouped by main group, + admin-added customs.
  // A blank first option means "not chosen yet", so an unmatched line
  // can never silently fall back to category 1.
  function batchCategoryOptions(sel, selectedValue) {
    sel.innerHTML = '';
    var ph = document.createElement('option'); ph.value = ''; ph.textContent = '— ক্যাটাগরি বেছে নিন —'; sel.appendChild(ph);
    BGCategories.groups.forEach(function (g) {
      var og = document.createElement('optgroup'); og.label = g.letter + ' — ' + g.name;
      BGCategories.categories.forEach(function (c) {
        if (c.group !== g.letter) return;
        var o = document.createElement('option'); o.value = c.id; o.textContent = c.id + '. ' + c.name; og.appendChild(o);
      });
      sel.appendChild(og);
    });
    var customs = state.customCategories || [];
    if (customs.length) {
      var og2 = document.createElement('optgroup'); og2.label = '★ নিজের ক্যাটাগরি — Custom';
      customs.forEach(function (c) { var o = document.createElement('option'); o.value = 'custom-' + c.id; o.textContent = c.name; og2.appendChild(o); });
      sel.appendChild(og2);
    }
    if (selectedValue != null && selectedValue !== '') sel.value = selectedValue;
  }
  // Resolve a batch row dropdown value ('91' or 'custom-123') to the
  // full category object createDesign needs (per-category identity).
  // Note: batch MATCHING covers the 360 built-in categories only —
  // a custom category can still be picked by hand from the dropdown.
  function resolveBatchCategory(value) {
    if (value == null || value === '') return null;
    if (String(value).indexOf('custom-') === 0) {
      var cc = (state.customCategories || []).find(function (x) { return 'custom-' + x.id === String(value); });
      return cc ? { id: cc.id, group: 'Custom', name: cc.name } : null;
    }
    return BGCategories.categories.find(function (c) { return c.id === parseInt(value, 10); }) || null;
  }
  function updateBatchRowStatus(row) {
    var cat = resolveBatchCategory(row.sel.value);
    var m = row.line.match;
    var el = row.statusEl; if (!el) return;
    if (cat) {
      el.textContent = '✓ ' + cat.id + '. ' + cat.name + (m.confident ? ' — ' + m.reason : ' — হাতে ঠিক করা হয়েছে');
      el.style.color = '#4ade80';
    } else {
      el.textContent = '⚠ মেলেনি' + (m.suggestion ? ' — কাছাকাছি: ' + m.suggestion.id + '. ' + m.suggestion.name : ' — ড্রপডাউন থেকে বেছে নিন');
      el.style.color = '#f87171';
    }
  }
  function updateBatchGenerateBtn() {
    var btn = $('batchGenerateBtn'); if (!btn) return;
    var ok = batchRows.length > 0 && batchRows.every(function (r) { return resolveBatchCategory(r.sel.value) != null; });
    btn.disabled = !ok;
    if (!ok && batchRows.length) {
      var bad = batchRows.filter(function (r) { return resolveBatchCategory(r.sel.value) == null; }).length;
      $('batchMsg').textContent = '⚠ ' + bn(bad) + 'টি লাইনের ক্যাটাগরি মেলেনি — প্রিভিউতে ড্রপডাউন থেকে ঠিক করুন, অথবা ✕ দিয়ে লাইনটি মুছে ফেলুন। ততক্ষণ ব্যাচ জেনারেট হবে না।';
    }
  }
  function renderBatchPreview() {
    var wrap = $('batchPreview'); if (!wrap) return;
    wrap.innerHTML = '';
    var parsed = BGBatch.parseBatchText($('batchTextInput').value);
    batchRows = [];
    var items = parsed.items;
    var comments = parsed.lines.filter(function (l) { return l.type === 'comment'; });
    if (!items.length) {
      wrap.innerHTML = '<p class="note">কোনো লাইন পাওয়া যায়নি — উপরে নাম লিখুন (যেমন: Mountain Background x10)।</p>';
      $('batchMsg').textContent = '';
      updateBatchGenerateBtn();
      return;
    }
    var head = document.createElement('p'); head.className = 'note';
    head.textContent = 'মোট ' + bn(items.length) + 'টি লাইন • ' + bn(parsed.totalQty) + 'টি ডিজাইন হবে' +
      (parsed.matched ? ' • ' + bn(parsed.matched) + 'টি মিলেছে' : '') +
      (parsed.unmatched ? ' • ' + bn(parsed.unmatched) + 'টি মেলেনি' : '') +
      (comments.length ? ' • ' + bn(comments.length) + 'টি কমেন্ট বাদ যাবে' : '');
    wrap.appendChild(head);
    var scroll = document.createElement('div'); scroll.style.overflowX = 'auto';
    var table = document.createElement('table'); table.className = 'admin-table';
    table.innerHTML = '<thead><tr><th>লাইন / Line</th><th>ক্যাটাগরি / Category</th><th>সংখ্যা / Qty</th><th>অবস্থা / Status</th><th></th></tr></thead>';
    var tbody = document.createElement('tbody');
    items.forEach(function (line) {
      var tr = document.createElement('tr');
      var row = { line: line, tr: tr, sel: null, qtyInput: null, statusEl: null };
      var tdLine = document.createElement('td'); tdLine.textContent = line.raw; tr.appendChild(tdLine);
      var tdCat = document.createElement('td');
      var sel = document.createElement('select'); sel.style.width = '220px';
      batchCategoryOptions(sel, null);
      if (line.match.category) sel.value = String(line.match.category.id);
      sel.onchange = function () { updateBatchRowStatus(row); updateBatchGenerateBtn(); };
      row.sel = sel; tdCat.appendChild(sel); tr.appendChild(tdCat);
      var tdQty = document.createElement('td');
      var qi = document.createElement('input'); qi.type = 'number'; qi.min = '1'; qi.max = '500'; qi.value = line.qty; qi.style.width = '80px';
      qi.onchange = function () { var v = parseInt(qi.value, 10); qi.value = Math.max(1, Math.min(500, v || BGBatch.DEFAULT_QTY)); };
      row.qtyInput = qi; tdQty.appendChild(qi); tr.appendChild(tdQty);
      var tdStatus = document.createElement('td'); row.statusEl = tdStatus; tr.appendChild(tdStatus);
      var tdX = document.createElement('td');
      var rm = document.createElement('button'); rm.type = 'button'; rm.className = 'secondary'; rm.textContent = '✕';
      rm.title = 'লাইনটি মুছুন';
      rm.onclick = function () {
        batchRows = batchRows.filter(function (r) { return r !== row; });
        if (tr.parentNode) tr.parentNode.removeChild(tr);
        updateBatchGenerateBtn();
      };
      tdX.appendChild(rm); tr.appendChild(tdX);
      tbody.appendChild(tr);
      batchRows.push(row);
      updateBatchRowStatus(row);
    });
    table.appendChild(tbody); scroll.appendChild(table); wrap.appendChild(scroll);
    updateBatchGenerateBtn();
  }
  $('batchParseBtn').onclick = function () { renderBatchPreview(); };
  $('batchFileInput').onchange = function () {
    var f = this.files && this.files[0];
    if (!f) return;
    var reader = new FileReader();
    reader.onload = function () { $('batchTextInput').value = String(reader.result || ''); renderBatchPreview(); };
    reader.onerror = function () { $('batchMsg').textContent = 'ফাইল পড়া যায়নি — আবার চেষ্টা করুন।'; };
    reader.readAsText(f);
  };
  $('batchGenerateBtn').onclick = function () {
    if (!state.user) { $('batchMsg').textContent = 'আগে লগইন করুন — লগইন ছাড়া ডিজাইন বানানো যাবে না।'; return; }
    var jobs = [];
    batchRows.forEach(function (r) {
      var cat = resolveBatchCategory(r.sel.value);
      var qty = Math.max(1, Math.min(500, parseInt(r.qtyInput.value, 10) || BGBatch.DEFAULT_QTY));
      if (cat) jobs.push({ label: r.line.raw, cat: cat, qty: qty });
    });
    if (!jobs.length) { $('batchMsg').textContent = 'কোনো সঠিক লাইন নেই — আগে প্রিভিউতে ক্যাটাগরি ঠিক করুন।'; return; }
    var total = jobs.reduce(function (s, j) { return s + j.qty; }, 0);
    var ratio = $('ratioSelect').value;
    // Daily limit gates the TOTAL across all lines. If the batch is
    // bigger than what is left today, show the limit message and make
    // only up to the limit (lines in order, last line partial) — never
    // silently more than the limit.
    var remaining = state.dailyLimit == null ? Infinity : state.dailyLimit - state.todayUsed;
    var capped = false;
    if (remaining <= 0) { $('batchMsg').textContent = 'ডেইলি লিমিট শেষ — আজ আর বানানো যাবে না।'; return; }
    if (total > remaining) {
      capped = true;
      var left = remaining;
      jobs = jobs.map(function (j) {
        var take = Math.min(j.qty, left); left -= take;
        return { label: j.label, cat: j.cat, qty: take };
      }).filter(function (j) { return j.qty > 0; });
      total = remaining;
    }
    // Generate per line (same makeDesigns as the single button, so the
    // ratio/custom-size controls above apply to the whole batch too),
    // then render grouped under each line's original text.
    var sections = [];
    var allMade = [];
    jobs.forEach(function (j) {
      var made = makeDesigns(j.cat, j.qty, ratio);
      sections.push({ label: j.label, cat: j.cat, designs: made });
      allMade = allMade.concat(made);
    });
    var grid = $('resultsGrid'); grid.innerHTML = '';
    state.designs.forEach(function (d) { d._selected = false; });
    state.designs = state.designs.concat(allMade);
    state.todayUsed += allMade.length;
    save(); refreshStats();
    state.currentGrid = allMade;
    $('bulkBar').classList.remove('hidden');
    $('selectAllBox').checked = false; updateBulkBar();
    var syncStatus = API ? 'syncing' : 'local';
    var syncError = '';
    var renderDone = false;
    var cardsRendered = 0;
    function finalBatchMsg() {
      var base = bn(allMade.length) + 'টি ইউনিক ডিজাইন তৈরি হয়েছে — প্রতিটির সাইজ আলাদা।' +
        (capped ? ' (ডেইলি লিমিটের কারণে শুধু এতটুকু বানানো হয়েছে।)' : '');
      if (syncStatus === 'local') return base;
      if (syncStatus === 'syncing') return base + ' সার্ভারে সিঙ্ক হচ্ছে…';
      if (syncStatus === 'done') return base + ' সার্ভারে সিঙ্ক হয়েছে ✓';
      return base + ' (লোকাল); সার্ভার বলছে: ' + syncError;
    }
    registerChunks(allMade, function (status, err) {
      syncStatus = status; syncError = err || '';
      if (renderDone) $('batchMsg').textContent = finalBatchMsg();
    });
    // Render grouped by line, 10 cards per frame (same as single generate).
    var flat = [];
    sections.forEach(function (s) {
      flat.push({ header: s });
      s.designs.forEach(function (d) { flat.push({ design: d }); });
    });
    var raf = window.requestAnimationFrame || function (f) { return setTimeout(f, 16); };
    var rendered = 0;
    (function renderBatch() {
      var end = Math.min(flat.length, rendered + 10);
      for (; rendered < end; rendered++) {
        var item = flat[rendered];
        if (item.header) {
          var h = document.createElement('h4');
          h.textContent = item.header.label + ' — ' + item.header.cat.name + ' (' + bn(item.header.designs.length) + 'টি)';
          h.style.gridColumn = '1 / -1';
          grid.appendChild(h);
        } else {
          grid.appendChild(designCard(item.design, true));
          cardsRendered++;
        }
      }
      if (rendered < flat.length) {
        $('batchMsg').textContent = bn(cardsRendered) + '/' + bn(allMade.length) + ' তৈরি হচ্ছে…';
        raf(renderBatch);
      } else {
        renderDone = true;
        $('batchMsg').textContent = finalBatchMsg();
      }
    })();
  };
  // ---- Bulk download (select + ZIP) ----
  $('selectAllBox').onchange = function () {
    var on = this.checked;
    document.querySelectorAll('#resultsGrid .design input[type="checkbox"]').forEach(function (cb) { cb.checked = on; });
    (state.currentGrid || []).forEach(function (d) { d._selected = on; });
    updateBulkBar();
  };
  $('bulkDownloadBtn').onclick = function () {
    var list = selectedDesigns();
    if (!list.length) { $('bulkMsg').textContent = 'আগে কার্ডের চেকবক্স দিয়ে ডিজাইন সিলেক্ট করুন।'; return; }
    var fmt = $('bulkFmtSelect').value;
    var btn = $('bulkDownloadBtn');
    var btnLabel = btn.textContent;
    btn.disabled = true;
    btn.textContent = 'ডাউনলোড হচ্ছে…';
    function finish(msg) {
      btn.disabled = false; btn.textContent = btnLabel;
      if (msg) $('bulkMsg').textContent = msg;
    }
    // TIFF is uncompressed (width×height×3 bytes each): 50 full-size
    // TIFFs are ~3GB, which no tab can hold in one ZIP. Split into
    // smaller ZIPs automatically instead of crashing.
    var TIFF_SPLIT_BYTES = 300 * 1024 * 1024;
    var TIFF_PER_ZIP = 10;
    var chunks = [list];
    if (fmt === 'tiff') {
      var estBytes = 0;
      list.forEach(function (d) { estBytes += d.width * d.height * 3; });
      if (estBytes > TIFF_SPLIT_BYTES) {
        chunks = [];
        for (var ci = 0; ci < list.length; ci += TIFF_PER_ZIP) chunks.push(list.slice(ci, ci + TIFF_PER_ZIP));
        $('bulkMsg').textContent = 'TIFF ফাইল অনেক বড় — ' + bn(list.length) + 'টি ডিজাইন ' + bn(chunks.length) + 'টি ZIP-এ ভাগ করে ডাউনলোড হচ্ছে।';
      }
    }
    if (typeof JSZip === 'undefined') {
      // Fallback: download one by one, sequentially, so only one
      // full-size canvas exists at a time.
      $('bulkMsg').textContent = 'ZIP লাইব্রেরি লোড হয়নি — একটা একটা করে ডাউনলোড হচ্ছে।';
      var fi = 0;
      (function nextOne() {
        if (fi >= list.length) { finish(bn(list.length) + 'টি ডিজাইন ডাউনলোড হয়েছে।'); return; }
        $('bulkMsg').textContent = bn(fi + 1) + '/' + bn(list.length) + ' ডাউনলোড হচ্ছে…';
        exportDesign(list[fi++], fmt);
        setTimeout(nextOne, 600);
      })();
      return;
    }
    var total = list.length, done = 0;
    function processChunk(cIdx) {
      if (cIdx >= chunks.length) { finish(bn(total) + 'টি ডিজাইন ZIP ডাউনলোড হয়েছে' + (chunks.length > 1 ? ' (' + bn(chunks.length) + 'টি ZIP)' : '') + '।'); return; }
      var chunk = chunks[cIdx];
      var zip = new JSZip();
      var i = 0;
      (function next() {
        if (i >= chunk.length) {
          zip.generateAsync({ type: 'blob' }).then(function (blob) {
            var a = document.createElement('a'); a.href = URL.createObjectURL(blob);
            a.download = 'backgrounds-' + (chunks.length > 1 ? ('part' + (cIdx + 1) + '-') : '') + chunk.length + '.zip'; a.click();
            setTimeout(function () { URL.revokeObjectURL(a.href); }, 10000);
            processChunk(cIdx + 1);
          });
          return;
        }
        var d = chunk[i++];
        done++;
        $('bulkMsg').textContent = bn(done) + '/' + bn(total) + ' ডাউনলোড হচ্ছে…' + (chunks.length > 1 ? ' (ZIP ' + bn(cIdx + 1) + '/' + bn(chunks.length) + ')' : '');
        if (fmt === 'svg') { zip.file(d.seed + '.svg', makeSvg(d)); next(); return; }
        var cv = document.createElement('canvas'); cv.width = d.width; cv.height = d.height;
        BGGenerator.drawDesign(cv, d);
        if (fmt === 'tiff') { zip.file(d.seed + '.tiff', canvasToTiffBlob(cv)); releaseCanvas(cv); next(); return; }
        var mime = fmt === 'jpg' ? 'image/jpeg' : fmt === 'webp' ? 'image/webp' : 'image/png';
        cv.toBlob(function (blob) { releaseCanvas(cv); if (blob) zip.file(d.seed + '.' + fmt, blob); next(); }, mime, 0.92);
      })();
    }
    if (fmt !== 'tiff') $('bulkMsg').textContent = bn(total) + 'টি ডিজাইন ZIP হচ্ছে… একটু অপেক্ষা করুন।';
    processChunk(0);
  };
  fillCategories('');
  loadPlans(); loadCustomCategories(); renderAdmin(); refreshStats(); renderMy();
  if (API && state.token) {
    api('/api/me').then(function (j) { applyUser(j.user); save(); refreshStats(); }).catch(function () {});
  }
})();
