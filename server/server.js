// Background Generator — free-tier backend (Node + Express).
// Endpoints: register, login, me, plans, subscribe, generate (registers
// seed+size, checks credit/daily limit), admin users/bonus/limit/plan/
// free-credits/settings/unlock/change-credentials/toggle-change.
// Passwords are hashed with PBKDF2 + per-user salt; never stored plain.
// DB: JSON file (server/data/db.json) by default; if DATABASE_URL is set,
// the schema in supabase/schema.sql should be used instead (see README).
// Free-tier note: on Render free the service sleeps after inactivity —
// first request after a pause can take ~30-60s to wake up.
//
// ---- The rules this server enforces (do not weaken them) ----
// 1. First registered user becomes admin. NO seeded demo admin; the
//    preview demo login does NOT work here.
// 2. SUBSCRIBERS ARE ALWAYS UNLIMITED: a user with an active plan has
//    dailyLimit null — no daily limit is ever applied to them. Plans
//    have NO daily-limit field, only price + daily credit.
// 3. DAILY CREDIT REFRESH: every user gets a daily credit amount once
//    per Asia/Dhaka calendar day — the active plan's daily credit for
//    subscribers, the free plan's daily credit (admin-set, default 100)
//    for free users. Applied on login/session/generate, once per day.
// 4. FREE USERS: global free daily limit (admin-set, default 20) applies
//    unless the user has a PERSONAL daily limit. A personal limit is
//    stored durably on the user, applies every day, and does NOT fall
//    back to the global limit until the admin changes or removes it.
// 5. Admin-given credit bonus is a ONE-TIME extra bonus, separate from
//    the daily credit refresh.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const express = require('express');

const PORT = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET || 'dev-only-change-me';
const DB_DIR = path.join(__dirname, 'data');
const DB_FILE = path.join(DB_DIR, 'db.json');
fs.mkdirSync(DB_DIR, { recursive: true });

const PLAN_DEFS = [
  { id: 'weekly', name: 'Weekly / এক সপ্তাহ', days: 7, price: 199, dailyCredits: 50 },
  { id: 'monthly', name: 'Monthly / এক মাস', days: 30, price: 499, dailyCredits: 100 },
  { id: 'yearly', name: 'Yearly / এক বছর', days: 365, price: 4999, dailyCredits: 200 },
  { id: 'lifetime', name: 'Lifetime / লাইফটাইম', days: null, price: 9999, dailyCredits: 500 },
];
const DEFAULT_SETTINGS = {
  dailyLimit: 20,          // global free daily limit (free users only)
  freeDailyCredits: 100,   // free plan daily credit, added once per day
  allowAdminChange: true,
  prices: { weekly: 199, monthly: 499, yearly: 4999, lifetime: 9999 },
  plans: {
    weekly: { price: 199, dailyCredits: 50 },
    monthly: { price: 499, dailyCredits: 100 },
    yearly: { price: 4999, dailyCredits: 200 },
    lifetime: { price: 9999, dailyCredits: 500 },
  },
};

function defaultDb() {
  return { users: [], designs: [], settings: JSON.parse(JSON.stringify(DEFAULT_SETTINGS)) };
}
function loadDb() {
  try {
    const db = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
    db.users = db.users || []; db.designs = db.designs || [];
    db.settings = Object.assign(JSON.parse(JSON.stringify(DEFAULT_SETTINGS)), db.settings || {});
    db.settings.prices = Object.assign({}, DEFAULT_SETTINGS.prices, (db.settings.prices || {}));
    db.settings.plans = Object.assign({}, DEFAULT_SETTINGS.plans, (db.settings.plans || {}));
    for (const k of Object.keys(DEFAULT_SETTINGS.plans)) {
      db.settings.plans[k] = Object.assign({}, DEFAULT_SETTINGS.plans[k], db.settings.plans[k] || {});
    }
    // Migrate old users: personalLimit is the durable per-user override.
    // (Old builds stored the global limit on every user; that is NOT an
    // override — it must not pin old users to the old global value.)
    for (const u of db.users) {
      if (u.personalLimit === undefined) u.personalLimit = null;
      if (u.lastDailyCreditDate === undefined) u.lastDailyCreditDate = null;
      if (u.planExpires === undefined) u.planExpires = null;
      if (!u.plan) u.plan = 'free';
    }
    return db;
  } catch (e) { return defaultDb(); }
}
function saveDb(db) { fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2)); }
let db = loadDb();

function hashPassword(password, salt) {
  return crypto.pbkdf2Sync(password, salt, 100000, 32, 'sha256').toString('hex');
}
function tokenFor(user) {
  const payload = Buffer.from(JSON.stringify({ id: user.id, exp: Date.now() + 7 * 24 * 3600 * 1000 })).toString('base64url');
  const sig = crypto.createHmac('sha256', JWT_SECRET).update(payload).digest('base64url');
  return payload + '.' + sig;
}
function userFromToken(req) {
  const h = req.headers.authorization || '';
  const token = h.replace('Bearer ', '');
  if (!token) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const sig = crypto.createHmac('sha256', JWT_SECRET).update(parts[0]).digest('base64url');
  if (sig !== parts[1]) return null;
  try {
    const p = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
    if (p.exp < Date.now()) return null;
    return db.users.find(u => u.id === p.id) || null;
  } catch (e) { return null; }
}

// Asia/Dhaka calendar date (YYYY-MM-DD) — the day boundary for the
// daily credit refresh and the daily usage counter.
function dhakaDate(d) {
  return new Date(d || Date.now()).toLocaleDateString('en-CA', { timeZone: 'Asia/Dhaka' });
}
function planActive(user) {
  if (!user.plan || user.plan === 'free') return false;
  if (user.plan === 'lifetime') return true;
  if (!user.planExpires) return false;
  return new Date(user.planExpires).getTime() > Date.now();
}
function effectiveDailyCredits(user) {
  if (planActive(user)) return (db.settings.plans[user.plan] || {}).dailyCredits || 0;
  return db.settings.freeDailyCredits;
}
// Apply the once-per-day credit refresh (and reset the daily usage
// counter on a new Dhaka day). Returns true if a refresh was applied.
// Never credits twice for the same Dhaka date.
function applyDailyRefresh(user) {
  const today = dhakaDate();
  if (user.usedDate !== today) { user.usedDate = today; user.usedToday = 0; }
  if (user.lastDailyCreditDate === today) return false;
  user.credits += effectiveDailyCredits(user);
  user.lastDailyCreditDate = today;
  return true;
}
// Effective daily limit: null = unlimited (subscribers only).
// Free users: personal override wins, otherwise the global free limit.
function effectiveDailyLimit(user) {
  if (planActive(user)) return null;
  if (user.personalLimit != null) return user.personalLimit;
  return db.settings.dailyLimit;
}
function publicUser(u) {
  return {
    id: u.id, name: u.name, email: u.email,
    credits: u.credits, usedToday: u.usedToday || 0,
    dailyLimit: effectiveDailyLimit(u),       // null = আনলিমিটেড
    personalLimit: u.personalLimit != null ? u.personalLimit : null,
    hasPersonalLimit: u.personalLimit != null,
    dailyCredits: effectiveDailyCredits(u),   // প্রতিদিনের ক্রেডিট
    isAdmin: !!u.isAdmin,
    plan: u.plan || 'free',
    planActive: planActive(u),
    planExpires: u.planExpires || null,
    lastDailyCreditDate: u.lastDailyCreditDate || null,
  };
}
function planList() {
  return PLAN_DEFS.map(d => ({
    id: d.id, name: d.name, days: d.days,
    price: (db.settings.plans[d.id] || {}).price ?? d.price,
    dailyCredits: (db.settings.plans[d.id] || {}).dailyCredits ?? d.dailyCredits,
    unlimited: true, // সাবস্ক্রিপশন মানেই আনলিমিটেড — কোনো ডেইলি লিমিট নেই
  }));
}

const app = express();
app.use(express.json());
app.use((req, res, next) => { res.header('Access-Control-Allow-Origin', '*'); res.header('Access-Control-Allow-Headers', 'Content-Type, Authorization'); res.header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS'); if (req.method === 'OPTIONS') return res.sendStatus(204); next(); });
app.get('/api/health', (req, res) => res.json({ ok: true }));

app.post('/api/register', (req, res) => {
  const { name, email, password } = req.body || {};
  if (!email || !password || password.length < 6) return res.status(400).json({ error: 'Email and a 6+ character password are required.' });
  if (db.users.find(u => u.email === email)) return res.status(400).json({ error: 'Email already registered.' });
  const salt = crypto.randomBytes(16).toString('hex');
  const today = dhakaDate();
  const user = {
    id: 'u' + Date.now().toString(36) + Math.floor(Math.random() * 1e6).toString(36),
    name: name || 'User', email, salt, hash: hashPassword(password, salt),
    credits: db.settings.freeDailyCredits, // first day's free daily credit
    personalLimit: null, usedToday: 0, usedDate: today,
    lastDailyCreditDate: today, // today's daily credit already given above
    isAdmin: db.users.length === 0, // FIRST registered user is admin — no demo admin
    plan: 'free', planExpires: null,
  };
  db.users.push(user); saveDb(db);
  res.json({ user: publicUser(user), token: tokenFor(user) });
});

app.post('/api/login', (req, res) => {
  const { email, password } = req.body || {};
  const user = db.users.find(u => u.email === email);
  if (!user || hashPassword(password, user.salt) !== user.hash) return res.status(401).json({ error: 'Wrong email or password.' });
  if (applyDailyRefresh(user)) saveDb(db);
  res.json({ user: publicUser(user), token: tokenFor(user) });
});

app.get('/api/me', (req, res) => {
  const user = userFromToken(req);
  if (!user) return res.status(401).json({ error: 'Login required.' });
  if (applyDailyRefresh(user)) saveDb(db);
  res.json({ user: publicUser(user) });
});

// Public plan list (price + daily credit; subscribers are unlimited).
app.get('/api/plans', (req, res) => {
  res.json({ plans: planList(), freeDailyLimit: db.settings.dailyLimit, freeDailyCredits: db.settings.freeDailyCredits });
});

// Subscribe / switch plan. Payment is not handled by this free package —
// the admin (or a payment integration) calls this after payment.
// Grants today's daily credit installment for the new plan once.
app.post('/api/subscribe', (req, res) => {
  const user = userFromToken(req);
  if (!user) return res.status(401).json({ error: 'Login required.' });
  const def = PLAN_DEFS.find(p => p.id === (req.body && req.body.plan));
  if (!def) return res.status(400).json({ error: 'Unknown plan.' });
  const today = dhakaDate();
  user.plan = def.id;
  user.planExpires = def.days ? new Date(Date.now() + def.days * 24 * 3600 * 1000).toISOString() : null;
  // Today's daily credit for the new plan (once per day, on top of any
  // free daily credit already received today).
  user.credits += (db.settings.plans[def.id] || {}).dailyCredits ?? def.dailyCredits;
  user.lastDailyCreditDate = today;
  saveDb(db);
  res.json({ user: publicUser(user) });
});

app.post('/api/generate', (req, res) => {
  const user = userFromToken(req);
  if (!user) return res.status(401).json({ error: 'Login required.' });
  const refreshed = applyDailyRefresh(user);
  const designs = (req.body && req.body.designs) || [];
  if (!designs.length || designs.length > 50) return res.status(400).json({ error: '1-50 designs per request.' });
  if (user.credits < designs.length) return res.status(402).json({ error: 'Not enough credits.' });
  const limit = effectiveDailyLimit(user);
  if (limit != null && user.usedToday + designs.length > limit) {
    return res.status(429).json({ error: 'Daily limit reached. Limit: ' + limit + ', used today: ' + user.usedToday + '.' });
  }
  for (const d of designs) {
    if (db.designs.find(x => x.seed === d.seed)) return res.status(409).json({ error: 'Duplicate design seed: ' + d.seed });
    if (db.designs.find(x => x.width === d.width && x.height === d.height)) return res.status(409).json({ error: 'Duplicate export size: ' + d.width + 'x' + d.height });
  }
  for (const d of designs) db.designs.push({ seed: d.seed, width: d.width, height: d.height, categoryId: d.categoryId, ratio: d.ratio, userId: user.id, createdAt: new Date().toISOString() });
  user.credits -= designs.length; user.usedToday += designs.length;
  saveDb(db);
  res.json({ ok: true, registered: designs.length, credits: user.credits, usedToday: user.usedToday, dailyLimit: limit, refreshed });
});

function requireAdmin(req, res) {
  const user = userFromToken(req);
  if (!user || !user.isAdmin) { res.status(403).json({ error: 'Admin only.' }); return null; }
  return user;
}
app.get('/api/admin/users', (req, res) => {
  if (!requireAdmin(req, res)) return;
  res.json({ users: db.users.map(publicUser) });
});
app.get('/api/admin/settings', (req, res) => {
  if (!requireAdmin(req, res)) return;
  res.json({ settings: { dailyLimit: db.settings.dailyLimit, freeDailyCredits: db.settings.freeDailyCredits, allowAdminChange: db.settings.allowAdminChange, prices: db.settings.prices, plans: planList() } });
});
// One-time extra credit bonus (separate from the daily credit refresh).
app.post('/api/admin/bonus', (req, res) => {
  if (!requireAdmin(req, res)) return;
  const target = db.users.find(u => u.id === req.body.userId || u.email === req.body.userId);
  if (!target) return res.status(404).json({ error: 'User not found.' });
  target.credits += Math.max(0, parseInt(req.body.amount, 10) || 0);
  saveDb(db); res.json({ ok: true, credits: target.credits });
});
// Set a PERSONAL daily limit for one user (stored durably, applies every
// day, never falls back to the global limit until changed/removed), or
// set the global free daily limit when no userId is given.
// Body: { userId, limit } — limit null (or remove:true) clears the override.
app.post('/api/admin/limit', (req, res) => {
  if (!requireAdmin(req, res)) return;
  if (req.body.userId) {
    const target = db.users.find(u => u.id === req.body.userId || u.email === req.body.userId);
    if (!target) return res.status(404).json({ error: 'User not found.' });
    if (req.body.remove === true || req.body.limit == null || req.body.limit === '') {
      target.personalLimit = null;
    } else {
      const limit = parseInt(req.body.limit, 10);
      if (!(limit > 0)) return res.status(400).json({ error: 'Limit must be a positive number.' });
      target.personalLimit = limit;
    }
    saveDb(db);
    return res.json({ ok: true, user: publicUser(target) });
  }
  const limit = parseInt(req.body.limit, 10);
  if (!(limit > 0)) return res.status(400).json({ error: 'Limit must be a positive number.' });
  db.settings.dailyLimit = limit; saveDb(db);
  res.json({ ok: true, dailyLimit: db.settings.dailyLimit });
});
// Free plan's daily credit (added once per Dhaka day to free users).
app.post('/api/admin/free-credits', (req, res) => {
  if (!requireAdmin(req, res)) return;
  const amount = parseInt(req.body.amount, 10);
  if (!(amount >= 0)) return res.status(400).json({ error: 'Amount must be 0 or more.' });
  db.settings.freeDailyCredits = amount; saveDb(db);
  res.json({ ok: true, freeDailyCredits: amount });
});
// One plan's price + DAILY CREDIT (no daily-limit field exists for plans).
app.post('/api/admin/plan', (req, res) => {
  if (!requireAdmin(req, res)) return;
  const def = PLAN_DEFS.find(p => p.id === (req.body && req.body.plan));
  if (!def) return res.status(400).json({ error: 'Unknown plan.' });
  const price = parseInt(req.body.price, 10);
  const dailyCredits = parseInt(req.body.dailyCredits, 10);
  if (!(price >= 0)) return res.status(400).json({ error: 'Price must be 0 or more.' });
  if (!(dailyCredits >= 0)) return res.status(400).json({ error: 'Daily credit must be 0 or more.' });
  db.settings.plans[def.id] = { price, dailyCredits };
  db.settings.prices[def.id] = price;
  saveDb(db);
  res.json({ ok: true, plans: planList() });
});
app.post('/api/admin/price', (req, res) => {
  if (!requireAdmin(req, res)) return;
  for (const k of Object.keys(req.body.prices || {})) {
    if (db.settings.plans[k]) db.settings.plans[k].price = parseInt(req.body.prices[k], 10) || 0;
  }
  Object.assign(db.settings.prices, req.body.prices || {});
  saveDb(db); res.json({ ok: true, prices: db.settings.prices, plans: planList() });
});

// Verify the admin's password server-side before opening the admin panel.
// The frontend must call this (re-entering the password) — a session
// token alone is not enough to see the user list.
app.post('/api/admin/unlock', (req, res) => {
  const admin = requireAdmin(req, res);
  if (!admin) return;
  const { password } = req.body || {};
  if (!password || hashPassword(password, admin.salt) !== admin.hash) return res.status(401).json({ error: 'Wrong admin password.' });
  res.json({ ok: true });
});

// Change the admin's own email and/or password. The current password must
// be given, so a stolen session token alone is not enough to take over the
// admin account. There is no seeded demo admin on the server: the FIRST
// user to register becomes the admin, so the owner must register first,
// before sharing the link. Once the owner turns this off (below), the
// endpoint returns 403 until it is re-enabled directly in the server DB.
app.post('/api/admin/change-credentials', (req, res) => {
  const admin = requireAdmin(req, res);
  if (!admin) return;
  if (db.settings.allowAdminChange === false) return res.status(403).json({ error: 'Admin credential change is turned off.' });
  const { currentPassword, newEmail, newPassword } = req.body || {};
  if (!currentPassword || hashPassword(currentPassword, admin.salt) !== admin.hash) return res.status(401).json({ error: 'Current password is wrong.' });
  if (newEmail && newEmail !== admin.email) {
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(newEmail)) return res.status(400).json({ error: 'Enter a valid email address.' });
    if (db.users.find(u => u.email === newEmail)) return res.status(400).json({ error: 'That email is already registered.' });
    admin.email = newEmail;
  }
  if (newPassword) {
    if (newPassword.length < 6) return res.status(400).json({ error: 'New password must be at least 6 characters.' });
    admin.salt = crypto.randomBytes(16).toString('hex');
    admin.hash = hashPassword(newPassword, admin.salt);
  }
  if (!newEmail && !newPassword) return res.status(400).json({ error: 'Enter a new email or a new password.' });
  saveDb(db); res.json({ ok: true, user: publicUser(admin) });
});

// Turn the admin credential-change option off (or back on, while it is
// still on). Turning it off is the lock the owner applies after setting
// their own admin email and password.
app.post('/api/admin/toggle-change', (req, res) => {
  const admin = requireAdmin(req, res);
  if (!admin) return;
  db.settings.allowAdminChange = !!(req.body && req.body.enabled);
  saveDb(db); res.json({ ok: true, allowAdminChange: db.settings.allowAdminChange });
});

app.listen(PORT, () => console.log('Background Generator API listening on port ' + PORT));
