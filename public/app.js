// Background Generator — web app logic.
// Works fully offline (localStorage) when BG_CONFIG.apiUrl is empty,
// and calls the backend (server/) when apiUrl is set. No credentials here.
//
// Rules shown in this UI:
// - Subscribers are ALWAYS unlimited (no daily limit). Plans show price
//   + DAILY CREDIT only — never a daily limit.
// - Daily credit refreshes once per day (Asia/Dhaka date).
// - Free users: global free daily limit, or a personal limit set by the
//   admin beside that user's email — it stays until the admin changes it.
// - Admin-given credit bonus is a one-time extra, separate from daily credit.
(function () {
  'use strict';
  var API = (window.BG_CONFIG && window.BG_CONFIG.apiUrl || '').replace(/\/$/, '');
  var store = {
    get: function (k, d) { try { var v = localStorage.getItem('bg_' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set: function (k, v) { try { localStorage.setItem('bg_' + k, JSON.stringify(v)); } catch (e) {} },
  };
  var state = {
    user: store.get('user', null),
    token: store.get('token', null),
    credits: store.get('credits', 100),
    dailyLimit: store.get('dailyLimit', 20), // null = আনলিমিটেড
    personalLimit: store.get('personalLimit', null),
    dailyCredits: store.get('dailyCredits', 100),
    plan: store.get('plan', 'free'),
    planActive: store.get('planActive', false),
    todayUsed: store.get('todayUsed', 0),
    todayDate: store.get('todayDate', new Date().toDateString()),
    designs: store.get('designs', []),
    usedSizes: new Set(store.get('usedSizes', [])),
    isAdmin: store.get('isAdmin', false),
    adminUnlocked: false,
    plans: null,
    freeDailyLimit: 20,
    freeDailyCredits: 100,
  };
  if (state.todayDate !== new Date().toDateString()) { state.todayUsed = 0; state.todayDate = new Date().toDateString(); }
  function save() {
    store.set('user', state.user); store.set('token', state.token);
    store.set('credits', state.credits); store.set('dailyLimit', state.dailyLimit);
    store.set('personalLimit', state.personalLimit); store.set('dailyCredits', state.dailyCredits);
    store.set('plan', state.plan); store.set('planActive', state.planActive);
    store.set('todayUsed', state.todayUsed); store.set('todayDate', state.todayDate);
    store.set('designs', state.designs); store.set('usedSizes', Array.from(state.usedSizes));
    store.set('isAdmin', state.isAdmin);
  }
  function $(id) { return document.getElementById(id); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function api(path, opts) {
    if (!API) return Promise.reject(new Error('no-api'));
    return fetch(API + path, Object.assign({ headers: { 'Content-Type': 'application/json', 'Authorization': state.token ? 'Bearer ' + state.token : '' } }, opts || {}))
      .then(function (r) { return r.json().then(function (j) { if (!r.ok) throw new Error(j.error || 'API error'); return j; }); });
  }
  function applyUser(u) {
    state.user = u; state.isAdmin = !!u.isAdmin;
    state.credits = u.credits; state.dailyLimit = (u.dailyLimit === undefined ? state.dailyLimit : u.dailyLimit);
    state.personalLimit = u.personalLimit != null ? u.personalLimit : null;
    state.dailyCredits = u.dailyCredits != null ? u.dailyCredits : state.dailyCredits;
    state.plan = u.plan || 'free'; state.planActive = !!u.planActive;
    state.todayUsed = u.usedToday || 0;
  }
  function refreshStats() {
    $('creditStat').textContent = state.credits;
    $('dailyCreditStat').textContent = '+' + state.dailyCredits + ' / দিন';
    $('todayStat').textContent = state.planActive ? (state.todayUsed + ' • আনলিমিটেড') : (state.todayUsed + ' / ' + state.dailyLimit);
    $('designStat').textContent = state.designs.length;
    $('syncStat').textContent = API ? 'সার্ভার / Server' : 'লোকাল / Local';
    $('modeBadge').textContent = API ? 'সার্ভার মোড / Server' : 'Demo / অফলাইন মোড';
    $('modeBadge').className = 'badge ' + (API ? 'online' : 'offline');
    $('userBadge').textContent = state.user ? state.user.name + (state.isAdmin ? ' (Admin)' : '') + (state.planActive ? ' • ' + state.plan + ' (আনলিমিটেড)' : '') : 'লগইন করা হয়নি';
    $('adminTabBtn').classList.toggle('hidden', !state.isAdmin);
    $('logoutBtn').classList.toggle('hidden', !state.user);
    $('demoWarn').classList.toggle('hidden', !!API);
  }
  function fillCategories(filter) {
    var sel = $('catSelect'); sel.innerHTML = '';
    var q = (filter || '').toLowerCase();
    BGCategories.groups.forEach(function (g) {
      var items = g.items.map(function (name, i) {
        return { id: BGCategories.categories.filter(function (c) { return c.group === g.letter; })[i].id, name: name };
      }).filter(function (it) { return !q || it.name.toLowerCase().indexOf(q) !== -1; });
      if (!items.length) return;
      var og = document.createElement('optgroup'); og.label = g.letter + ' — ' + g.name;
      items.forEach(function (it) { var o = document.createElement('option'); o.value = it.id; o.textContent = it.name; og.appendChild(o); });
      sel.appendChild(og);
    });
    if (!sel.options.length) { var o = document.createElement('option'); o.textContent = 'কোনো ক্যাটাগরি মেলেনি'; sel.appendChild(o); }
  }
  function exportDesign(d, fmt) {
    if (fmt === 'svg') {
      var p = BGGenerator.PALETTES[d.paletteIndex % BGGenerator.PALETTES.length];
      var svg = '<svg xmlns="http://www.w3.org/2000/svg" width="' + d.width + '" height="' + d.height + '" viewBox="0 0 ' + d.width + ' ' + d.height + '">' +
        '<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="' + p.colors[0] + '"/><stop offset="0.55" stop-color="' + p.colors[1] + '"/><stop offset="1" stop-color="' + p.colors[2] + '"/></linearGradient></defs>' +
        '<rect width="100%" height="100%" fill="url(#g)"/>' +
        '<circle cx="' + (d.width * 0.7) + '" cy="' + (d.height * 0.3) + '" r="' + (Math.min(d.width, d.height) * 0.2) + '" fill="' + p.colors[3] + '" opacity="0.55"/>' +
        '<circle cx="' + (d.width * 0.25) + '" cy="' + (d.height * 0.7) + '" r="' + (Math.min(d.width, d.height) * 0.14) + '" fill="#ffffff" opacity="0.25"/></svg>';
      var blob = new Blob([svg], { type: 'image/svg+xml' });
      var a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = d.seed + '.svg'; a.click();
      setTimeout(function () { URL.revokeObjectURL(a.href); }, 5000);
      return;
    }
    var cv = document.createElement('canvas'); cv.width = d.width; cv.height = d.height;
    BGGenerator.drawDesign(cv, d);
    var mime = fmt === 'jpg' ? 'image/jpeg' : fmt === 'webp' ? 'image/webp' : fmt === 'tiff' ? 'image/tiff' : 'image/png';
    cv.toBlob(function (blob) {
      if (!blob) { alert('এক্সপোর্ট করা যায়নি — এই ব্রাউজারে ' + fmt.toUpperCase() + ' সমর্থিত নয়। PNG ব্যবহার করুন।'); return; }
      var a = document.createElement('a'); a.href = URL.createObjectURL(blob);
      a.download = d.seed + '.' + fmt; a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); }, 5000);
    }, mime, 0.92);
  }
  function designCard(d) {
    var div = document.createElement('div'); div.className = 'design';
    var cv = document.createElement('canvas'); cv.width = 480; cv.height = 360;
    BGGenerator.drawDesign(cv, d);
    var body = document.createElement('div'); body.className = 'body';
    body.innerHTML = '<b>' + esc(d.category.name) + '</b><p>Seed: ' + esc(d.seed) + '</p><p>সাইজ / Size: <b>' + d.width + ' × ' + d.height + ' px</b> • ' + esc(d.ratio) + '</p>';
    var actions = document.createElement('div'); actions.className = 'actions';
    ['png', 'jpg', 'webp', 'tiff', 'svg'].forEach(function (fmt) {
      var b = document.createElement('button'); b.className = 'secondary'; b.textContent = fmt.toUpperCase();
      b.onclick = function () { exportDesign(d, fmt); };
      actions.appendChild(b);
    });
    body.appendChild(actions); div.appendChild(cv); div.appendChild(body);
    return div;
  }
  function renderMy() {
    var g = $('myGrid'); g.innerHTML = '';
    if (!state.designs.length) { g.innerHTML = '<p class="note">এখনো কোনো ডিজাইন তৈরি হয়নি।</p>'; return; }
    state.designs.slice().reverse().forEach(function (d) { g.appendChild(designCard(d)); });
  }
  function renderPlans() {
    var plans = state.plans || [
      { id: 'weekly', name: 'Weekly / সাপ্তাহিক', days: 7, price: 199, dailyCredits: 50 },
      { id: 'monthly', name: 'Monthly / মাসিক', days: 30, price: 499, dailyCredits: 100 },
      { id: 'yearly', name: 'Yearly / বাৎসরিক', days: 365, price: 4999, dailyCredits: 200 },
      { id: 'lifetime', name: 'Lifetime / লাইফটাইম', days: null, price: 9999, dailyCredits: 500 },
    ];
    var row = $('plansRow'); row.innerHTML = '';
    plans.forEach(function (p) {
      var div = document.createElement('div'); div.className = 'plan';
      var mine = state.planActive && state.plan === p.id;
      div.innerHTML = '<b>' + esc(p.name) + '</b>' +
        (mine ? ' <span class="badge unlimited">আপনার প্ল্যান</span>' : '') +
        '<p>৳' + p.price + (p.days ? ' / ' + p.days + ' দিন' : ' / চিরদিন') + '</p>' +
        '<p class="note">প্রতিদিনের ক্রেডিট: <b>+' + p.dailyCredits + ' ক্রেডিট / দিন</b> (প্রতিদিন রিফ্রেশ হয়)</p>' +
        '<p class="note"><span class="badge unlimited">আনলিমিটেড</span> কোনো ডেইলি লিমিট নেই</p>';
      var b = document.createElement('button'); b.className = 'secondary'; b.textContent = mine ? 'সক্রিয় আছে' : 'বেছে নিন';
      b.disabled = mine;
      b.onclick = function () {
        if (!state.user) { alert('আগে লগইন করুন।'); return; }
        if (!API) { alert(p.name + ' — Demo মোডে পেমেন্ট নেই। সার্ভারে পেমেন্ট যুক্ত করতে হবে।'); return; }
        api('/api/subscribe', { method: 'POST', body: JSON.stringify({ plan: p.id }) })
          .then(function (j) { applyUser(j.user); save(); refreshStats(); renderPlans(); alert('প্ল্যান সক্রিয় হয়েছে — আনলিমিটেড! প্রতিদিন +' + j.user.dailyCredits + ' ক্রেডিট রিফ্রেশ হবে।'); })
          .catch(function (e) { alert('ত্রুটি: ' + e.message); });
      };
      div.appendChild(b); row.appendChild(div);
    });
    var free = document.createElement('div'); free.className = 'plan';
    free.innerHTML = '<b>Free / ফ্রি প্ল্যান</b><p>৳0</p>' +
      '<p class="note">প্রতিদিনের ক্রেডিট: <b>+' + state.freeDailyCredits + ' ক্রেডিট / দিন</b></p>' +
      '<p class="note">ডেইলি লিমিট: <b>' + state.freeDailyLimit + 'টি / দিন</b> (এডমিন সেট করেন; ব্যক্তিগত লিমিট থাকলে সেটাই প্রযোজ্য)</p>';
    row.appendChild(free);
  }
  function userCard(u) {
    var div = document.createElement('div'); div.className = 'user-card';
    var isSub = !!u.planActive;
    var limitText = isSub ? '<span class="badge unlimited">আনলিমিটেড</span>'
      : (u.hasPersonalLimit
        ? '<b>' + u.dailyLimit + ' / দিন</b> <span class="note">(ব্যক্তিগত — প্রতিদিন এটাই প্রযোজ্য)</span>'
        : '<b>' + u.dailyLimit + ' / দিন</b> <span class="note">(সবার লিমিট)</span>');
    div.innerHTML =
      '<div class="user-head"><b>' + esc(u.name) + '</b> ' + (u.isAdmin ? '<span class="badge">Admin</span>' : '') + '</div>' +
      '<div class="user-email">✉️ ' + esc(u.email) + '</div>' +
      '<p class="note">প্ল্যান: ' + esc(u.plan) + (isSub ? ' (সক্রিয়)' : ' (ফ্রি)') + ' • ক্রেডিট: <b>' + u.credits + '</b> • প্রতিদিনের ক্রেডিট: +' + u.dailyCredits + ' • আজ ব্যবহার: ' + (u.usedToday || 0) + '</p>' +
      '<p>ডেইলি লিমিট: ' + limitText + '</p>';
    // (a) একবারের বোনাস — ইমেইলের পাশেই
    var bonusRow = document.createElement('div'); bonusRow.className = 'inline-controls';
    var bonusInput = document.createElement('input'); bonusInput.type = 'number'; bonusInput.min = '1'; bonusInput.placeholder = 'বোনাস ক্রেডিট (যেমন 100)'; bonusInput.value = '100';
    var bonusBtn = document.createElement('button'); bonusBtn.className = 'secondary'; bonusBtn.textContent = 'বোনাস দিন';
    bonusBtn.onclick = function () {
      var amt = parseInt(bonusInput.value, 10);
      if (!(amt > 0)) { $('adminMsg').textContent = 'বোনাসের পরিমাণ দিন।'; return; }
      if (!API) { $('adminMsg').textContent = 'Demo মোডে বোনাস সেভ হয় না — সার্ভার চালু করুন।'; return; }
      api('/api/admin/bonus', { method: 'POST', body: JSON.stringify({ userId: u.id, amount: amt }) })
        .then(function () { $('adminMsg').textContent = u.name + ' (' + u.email + ') কে +' + amt + ' বোনাস দেওয়া হয়েছে (একবারের বোনাস)।'; renderAdmin(); })
        .catch(function (e) { $('adminMsg').textContent = 'ত্রুটি: ' + e.message; });
    };
    bonusRow.appendChild(bonusInput); bonusRow.appendChild(bonusBtn);
    div.appendChild(bonusRow);
    // (b) ব্যক্তিগত ডেইলি লিমিট — ইমেইলের পাশেই (সাবস্ক্রাইবারদের জন্য নয়)
    if (!isSub) {
      var limitRow = document.createElement('div'); limitRow.className = 'inline-controls';
      var limitInput = document.createElement('input'); limitInput.type = 'number'; limitInput.min = '1'; limitInput.placeholder = 'ব্যক্তিগত লিমিট (যেমন 50 বা 100)'; limitInput.value = u.hasPersonalLimit ? u.dailyLimit : '';
      var limitBtn = document.createElement('button'); limitBtn.className = 'secondary'; limitBtn.textContent = 'লিমিট সেভ করুন';
      limitBtn.onclick = function () {
        var v = parseInt(limitInput.value, 10);
        if (!(v > 0)) { $('adminMsg').textContent = 'লিমিটের সংখ্যা দিন (যেমন 50 বা 100)।'; return; }
        if (!API) { $('adminMsg').textContent = 'Demo মোডে লিমিট সেভ হয় না — সার্ভার চালু করুন।'; return; }
        api('/api/admin/limit', { method: 'POST', body: JSON.stringify({ userId: u.id, limit: v }) })
          .then(function () { $('adminMsg').textContent = u.name + ' (' + u.email + ')-এর ব্যক্তিগত লিমিট ' + v + ' সেভ হয়েছে — প্রতিদিন এটাই প্রযোজ্য হবে, যতদিন না আপনি বদলাবেন।'; renderAdmin(); })
          .catch(function (e) { $('adminMsg').textContent = 'ত্রুটি: ' + e.message; });
      };
      limitRow.appendChild(limitInput); limitRow.appendChild(limitBtn);
      if (u.hasPersonalLimit) {
        var clearBtn = document.createElement('button'); clearBtn.className = 'secondary'; clearBtn.textContent = 'ব্যক্তিগত লিমিট মুছুন';
        clearBtn.onclick = function () {
          if (!API) return;
          api('/api/admin/limit', { method: 'POST', body: JSON.stringify({ userId: u.id, remove: true }) })
            .then(function () { $('adminMsg').textContent = u.name + '-এর ব্যক্তিগত লিমিট মোছা হয়েছে — এখন সবার লিমিট প্রযোজ্য হবে।'; renderAdmin(); })
            .catch(function (e) { $('adminMsg').textContent = 'ত্রুটি: ' + e.message; });
        };
        limitRow.appendChild(clearBtn);
      }
      div.appendChild(limitRow);
    }
    return div;
  }
  function renderAdmin() {
    var wrap = $('adminUsers'); wrap.innerHTML = '';
    if (!state.adminUnlocked) { $('adminBody').classList.add('hidden'); return; }
    $('adminBody').classList.remove('hidden');
    if (!API) { wrap.innerHTML = '<p class="note">Demo মোডে ব্যবহারকারীর তালিকা দেখা যায় না — সার্ভার চালু করে (apiUrl বসিয়ে) এডমিন পাসওয়ার্ড দিয়ে আনলক করুন।</p>'; return; }
    api('/api/admin/users')
      .then(function (j) {
        if (!j.users.length) { wrap.innerHTML = '<p class="note">এখনো কোনো ইউজার নেই।</p>'; return; }
        j.users.forEach(function (u) { wrap.appendChild(userCard(u)); });
      })
      .catch(function (e) { wrap.innerHTML = '<p class="note">ত্রুটি: ' + esc(e.message) + '</p>'; });
    api('/api/admin/settings')
      .then(function (j) {
        state.freeDailyLimit = j.settings.dailyLimit; state.freeDailyCredits = j.settings.freeDailyCredits;
        $('globalLimitInput').value = j.settings.dailyLimit;
        $('freeCreditsInput').value = j.settings.freeDailyCredits;
        renderPlans();
      })
      .catch(function () {});
  }
  function loadPlans() {
    if (!API) { renderPlans(); return; }
    api('/api/plans')
      .then(function (j) { state.plans = j.plans; state.freeDailyLimit = j.freeDailyLimit; state.freeDailyCredits = j.freeDailyCredits; renderPlans(); })
      .catch(function () { renderPlans(); });
  }
  function doLogin(isRegister) {
    var name = $('nameInput').value.trim() || 'User';
    var email = $('emailInput').value.trim();
    var pw = $('passwordInput').value;
    if (!email || !pw) { $('authMsg').textContent = 'ইমেইল ও পাসওয়ার্ড দিন।'; return; }
    if (API) {
      api(isRegister ? '/api/register' : '/api/login', { method: 'POST', body: JSON.stringify({ name: name, email: email, password: pw }) })
        .then(function (j) {
          applyUser(j.user); state.token = j.token; state.adminUnlocked = false; save(); refreshStats();
          $('authMsg').textContent = 'স্বাগতম, ' + j.user.name + '! আজকের প্রতিদিনের ক্রেডিট: +' + j.user.dailyCredits + '।' + (j.user.planActive ? ' আপনার প্ল্যান আনলিমিটেড।' : '');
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
  $('logoutBtn').onclick = function () { state.user = null; state.token = null; state.isAdmin = false; state.adminUnlocked = false; save(); refreshStats(); $('authMsg').textContent = 'লগআউট হয়েছে।'; };
  $('catSearch').oninput = function () { fillCategories(this.value); };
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
  $('saveFreeCreditsBtn').onclick = function () {
    var v = parseInt($('freeCreditsInput').value, 10);
    if (!(v >= 0)) { $('adminMsg').textContent = 'সঠিক সংখ্যা দিন।'; return; }
    if (!API) { $('adminMsg').textContent = 'Demo মোডে এটা সেভ হয় না — সার্ভার চালু করুন।'; return; }
    api('/api/admin/free-credits', { method: 'POST', body: JSON.stringify({ amount: v }) })
      .then(function () { state.freeDailyCredits = v; $('adminMsg').textContent = 'ফ্রি প্ল্যানের প্রতিদিনের ক্রেডিট ' + v + ' সেট হয়েছে — প্রতিদিন ফ্রি ইউজাররা +' + v + ' ক্রেডিট পাবে।'; renderPlans(); })
      .catch(function (e) { $('adminMsg').textContent = 'ত্রুটি: ' + e.message; });
  };
  $('savePlanBtn').onclick = function () {
    var plan = $('planSelect').value;
    var price = parseInt($('planPriceInput').value, 10);
    var dc = parseInt($('planDailyInput').value, 10);
    if (!(price >= 0) || !(dc >= 0)) { $('adminMsg').textContent = 'দাম ও প্রতিদিনের ক্রেডিট সঠিকভাবে দিন।'; return; }
    if (!API) { $('adminMsg').textContent = 'Demo মোডে এটা সেভ হয় না — সার্ভার চালু করুন।'; return; }
    api('/api/admin/plan', { method: 'POST', body: JSON.stringify({ plan: plan, price: price, dailyCredits: dc }) })
      .then(function (j) { state.plans = j.plans; renderPlans(); $('adminMsg').textContent = 'প্ল্যান সেভ হয়েছে — দাম ৳' + price + ', প্রতিদিনের ক্রেডিট +' + dc + '। সাবস্ক্রাইবাররা আনলিমিটেডই থাকবে।'; })
      .catch(function (e) { $('adminMsg').textContent = 'ত্রুটি: ' + e.message; });
  };
  $('showPwCheck').onchange = function () {
    var t = this.checked ? 'text' : 'password';
    ['curPwInput', 'newPwInput', 'confirmPwInput'].forEach(function (id) { $(id).type = t; });
  };
  $('changeCredsBtn').onclick = function () {
    var cur = $('curPwInput').value, em = $('newEmailInput').value.trim(), np = $('newPwInput').value, cf = $('confirmPwInput').value;
    if (!cur) { $('credsMsg').textContent = 'বর্তমান পাসওয়ার্ড দিন।'; return; }
    if (np && np !== cf) { $('credsMsg').textContent = 'নতুন পাসওয়ার্ড দুবার একই হয়নি।'; return; }
    if (!em && !np) { $('credsMsg').textContent = 'নতুন মেইল বা নতুন পাসওয়ার্ড — একটা দিন।'; return; }
    if (!API) { $('credsMsg').textContent = 'Demo মোডে এটা সেভ হয় না — সার্ভার চালু করে (apiUrl বসিয়ে) আবার করুন।'; return; }
    api('/api/admin/change-credentials', { method: 'POST', body: JSON.stringify({ currentPassword: cur, newEmail: em || undefined, newPassword: np || undefined }) })
      .then(function (j) { applyUser(j.user); save(); refreshStats(); $('credsMsg').textContent = 'সেভ হয়েছে — এখন থেকে ' + j.user.email + ' দিয়ে লগইন করুন।'; $('curPwInput').value = ''; $('newPwInput').value = ''; $('confirmPwInput').value = ''; })
      .catch(function (e) { $('credsMsg').textContent = 'ত্রুটি: ' + e.message; });
  };
  $('disableChangeBtn').onclick = function () {
    if (!API) { $('adminMsg').textContent = 'Demo মোডে এটা কাজ করে না — সার্ভার চালু করে আবার করুন।'; return; }
    if (!confirm('চেঞ্জের অপশন বন্ধ করবেন? এরপর সার্ভার থেকে সরাসরি না বদলালে আর মেইল/পাসওয়ার্ড বদলানো যাবে না।')) return;
    api('/api/admin/toggle-change', { method: 'POST', body: JSON.stringify({ enabled: false }) })
      .then(function () { $('adminMsg').textContent = 'চেঞ্জের অপশন বন্ধ হয়েছে — এখন আর কেউ এডমিন মেইল/পাসওয়ার্ড বদলাতে পারবে না।'; })
      .catch(function (e) { $('adminMsg').textContent = 'ত্রুটি: ' + e.message; });
  };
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
  $('generateBtn').onclick = function () {
    if (!state.user) { $('genMsg').textContent = 'আগে লগইন করুন — লগইন ছাড়া ডিজাইন বানানো যাবে না।'; return; }
    var catId = parseInt($('catSelect').value, 10);
    var cat = BGCategories.categories.find(function (c) { return c.id === catId; });
    var qty = Math.max(1, Math.min(50, parseInt($('qtyInput').value, 10) || 5));
    var ratio = $('ratioSelect').value;
    if (!cat) { $('genMsg').textContent = 'একটি ক্যাটাগরি বেছে নিন।'; return; }
    if (state.dailyLimit != null && state.todayUsed + qty > state.dailyLimit) { $('genMsg').textContent = 'ডেইলি লিমিট শেষ — আজ আর ' + (state.dailyLimit - state.todayUsed) + 'টির বেশি বানানো যাবে না।'; return; }
    if (state.credits < qty) { $('genMsg').textContent = 'ক্রেডিট কম — ' + qty + 'টি বানাতে ' + qty + ' ক্রেডিট লাগবে।'; return; }
    var grid = $('resultsGrid'); grid.innerHTML = '';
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
      made.push(d); grid.appendChild(designCard(d));
    }
    if (API) {
      api('/api/generate', { method: 'POST', body: JSON.stringify({ designs: made }) })
        .then(function (j) { state.credits = j.credits; state.todayUsed = j.usedToday; if (j.dailyLimit !== undefined) state.dailyLimit = j.dailyLimit; save(); refreshStats(); })
        .catch(function (e) { $('genMsg').textContent = qty + 'টি ডিজাইন তৈরি হয়েছে (লোকাল); সার্ভার বলছে: ' + e.message; return; });
    }
    state.designs = state.designs.concat(made);
    state.credits -= qty; state.todayUsed += qty;
    save(); refreshStats();
    $('genMsg').textContent = qty + 'টি ইউনিক ডিজাইন তৈরি হয়েছে — প্রতিটির সাইজ আলাদা।';
  };
  fillCategories('');
  loadPlans(); renderAdmin(); refreshStats(); renderMy();
  if (API && state.token) {
    api('/api/me').then(function (j) { applyUser(j.user); save(); refreshStats(); }).catch(function () {});
  }
})();
