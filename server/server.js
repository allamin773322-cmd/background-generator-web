// Background Generator — free-tier backend (Node + Express).
// Endpoints: register, login, me, plans, payment-request, generate
// (registers seed+size, checks daily limit), admin users/limit/prices/
// settings/unlock/make-admin/block/remove-user/activate-plan.
// Passwords are hashed with PBKDF2 + per-user salt; never stored plain.
// DB: JSON file (server/data/db.json) by default; if DATABASE_URL is set,
// the schema in supabase/schema.sql should be used instead (see README).
// Free-tier note: on Render free the service sleeps after inactivity —
// first request after a pause can take ~30-60s to wake up.
//
// ---- The rules this server enforces (do not weaken them) ----
// 1. OWNER CLAIM (v2026.12.13a): registering first does NOT make anyone
//    admin/owner. The one owner is claimed by registering with the secret
//    OWNER_SETUP_CODE (Render Environment, 12+ chars, never in code/GitHub)
//    in the setup-code field while no owner exists yet. A wrong code is
//    rejected and creates no account; no code = normal free user. If the
//    env var is missing/short, nobody can claim owner until it is set and
//    the service redeployed — fail-closed, and recoverable. NO demo admin.
// 2. SUBSCRIBERS AND THE OWNER ARE ALWAYS UNLIMITED: a user with an
//    active plan, and the one owner (isOwner), have dailyLimit null —
//    no daily limit is ever applied to them, and they generate without
//    any credit system. Plans have only a price.
// 3. NO CREDIT SYSTEM: there is no credit balance and no daily credit.
//    Generation is gated ONLY by the daily limit below.
// 4. FREE USERS: global free daily limit (admin-set, default 20) applies
//    unless the user has a PERSONAL daily limit. A personal limit is
//    stored durably on the user, applies every day, and does NOT fall
//    back to the global limit until the admin changes or removes it.
//    To give one user more, the admin sets that user's personal limit.
// 5. PAYMENT: a plan activates only after the admin approves the user's
//    bKash payment request (transaction ID / last 4 digits), or after
//    the admin directly activates it from the admin panel.
// 6. ROLES: there is exactly one OWNER (claimed with OWNER_SETUP_CODE;
//    isOwner=true) plus any number of sub-admins (isAdmin=true,
//    isOwner=false). Sub-admins may approve/reject payment requests and
//    unlock the panel with their own password; every other
//    /api/admin/* endpoint is owner-only, and GET /api/admin/users
//    additionally needs a short-lived (15 min) owner token from
//    POST /api/admin/owner-unlock. The owner can never be demoted or
//    removed — transfer ownership first.
// 7. THREE SEPARATE PASSWORDS (v2026.12.10d): each admin has a login
//    password, a separate admin-panel password and (owner only) a
//    separate owner password. The panel/owner unlocks NEVER accept the
//    login password. Setting an admin/owner password that equals the
//    login password — or the other separate password — is rejected
//    server-side. Each is stored as its own PBKDF2 hash + salt on the
//    user record (adminSalt/adminHash, ownerSalt/ownerHash); a user
//    with no separate password set must set one before unlocking.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const express = require('express');

const PORT = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET || JWT_SECRET.length < 32) {
  throw new Error('JWT_SECRET is not set (or too short) — set a long random secret (32+ characters) in Render Environment and redeploy.');
}
const DB_DIR = path.join(__dirname, 'data');
const DB_FILE = path.join(DB_DIR, 'db-fresh-20261211.json'); // fresh start 2026-12-11: old db.json is ignored (Render free has no Shell)
const OWNER_SETUP_CODE = process.env.OWNER_SETUP_CODE || '';
function setupCodeMatches(input) {
  if (!OWNER_SETUP_CODE || OWNER_SETUP_CODE.length < 12 || typeof input !== 'string' || !input) return false;
  const a = Buffer.from(input), b = Buffer.from(OWNER_SETUP_CODE);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
fs.mkdirSync(DB_DIR, { recursive: true });

const PLAN_DEFS = [
  { id: 'weekly', name: 'Weekly / এক সপ্তাহ', days: 7, price: 199 },
  { id: 'monthly', name: 'Monthly / এক মাস', days: 30, price: 499 },
  { id: 'yearly', name: 'Yearly / এক বছর', days: 365, price: 4999 },
  { id: 'lifetime', name: 'Lifetime / লাইফটাইম', days: null, price: 9999 },
];
const DEFAULT_SETTINGS = {
  dailyLimit: 20,          // global free daily limit (free users only)
  bkashNumber: '',         // admin's bKash number where users send payment
  currency: '৳',            // currency symbol shown with prices
  prices: { weekly: 199, monthly: 499, yearly: 4999, lifetime: 9999 },
  plans: {
    weekly: { price: 199 },
    monthly: { price: 499 },
    yearly: { price: 4999 },
    lifetime: { price: 9999 },
  },
};

function defaultDb() {
  return { users: [], designs: [], paymentRequests: [], customCategories: [], settings: JSON.parse(JSON.stringify(DEFAULT_SETTINGS)) };
}
function loadDb() {
  try {
    const db = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
    db.users = db.users || []; db.designs = db.designs || []; db.paymentRequests = db.paymentRequests || [];
    db.customCategories = db.customCategories || [];
    if (db.settings && db.settings.bkashNumber === undefined) db.settings.bkashNumber = '';
    if (db.settings && db.settings.currency === undefined) db.settings.currency = '৳';
    db.settings = Object.assign(JSON.parse(JSON.stringify(DEFAULT_SETTINGS)), db.settings || {});
    db.settings.prices = Object.assign({}, DEFAULT_SETTINGS.prices, (db.settings.prices || {}));
    db.settings.plans = Object.assign({}, DEFAULT_SETTINGS.plans, (db.settings.plans || {}));
    for (const k of Object.keys(DEFAULT_SETTINGS.plans)) {
      // Plans have only a price now (no daily credit) — normalize old data.
      const old = db.settings.plans[k] || {};
      db.settings.plans[k] = { price: (old.price != null ? old.price : DEFAULT_SETTINGS.plans[k].price) };
    }
    // Migrate old users: personalLimit is the durable per-user override.
    // (Old builds stored the global limit on every user; that is NOT an
    // override — it must not pin old users to the old global value.)
    for (const u of db.users) {
      if (u.personalLimit === undefined) u.personalLimit = null;
      if (u.lastDailyCreditDate === undefined) u.lastDailyCreditDate = null;
      if (u.planExpires === undefined) u.planExpires = null;
      if (u.blocked === undefined) u.blocked = false;
      if (u.isOwner === undefined) u.isOwner = false;
      if (u.adminSalt === undefined) u.adminSalt = null;
      if (u.adminHash === undefined) u.adminHash = null;
      if (u.ownerSalt === undefined) u.ownerSalt = null;
      if (u.ownerHash === undefined) u.ownerHash = null;
      if (!u.plan) u.plan = 'free';
    }
    // Owner migration: exactly one owner. If no user has isOwner yet
    // (DBs created before roles existed), the earliest-registered admin
    // (first admin in db.users order) becomes the owner.
    if (db.users.length && !db.users.some(u => u.isOwner)) {
      const firstAdmin = db.users.find(u => u.isAdmin);
      if (firstAdmin) { firstAdmin.isOwner = true; saveDb(db); }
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

// Short-lived OWNER token (15 min) — required together with the owner
// role to list users (GET /api/admin/users). Same HMAC scheme as the
// session token: base64url JSON payload + HMAC-SHA256 signature.
const OWNER_TOKEN_TTL_MS = 15 * 60 * 1000; // 900 seconds
function ownerTokenFor(user) {
  const payload = Buffer.from(JSON.stringify({ owner: true, userId: user.id, exp: Date.now() + OWNER_TOKEN_TTL_MS })).toString('base64url');
  const sig = crypto.createHmac('sha256', JWT_SECRET).update(payload).digest('base64url');
  return payload + '.' + sig;
}
function ownerFromToken(req) {
  const token = req.headers['x-owner-token'] || '';
  if (!token) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const sig = crypto.createHmac('sha256', JWT_SECRET).update(parts[0]).digest('base64url');
  if (sig !== parts[1]) return null;
  try {
    const p = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
    if (!p.owner || p.exp < Date.now()) return null;
    const owner = db.users.find(u => u.isOwner);
    if (!owner || owner.id !== p.userId) return null;
    return owner;
  } catch (e) { return null; }
}

// Asia/Dhaka calendar date (YYYY-MM-DD) — the day boundary for the
// the daily usage counter (resets each Dhaka day).
function dhakaDate(d) {
  return new Date(d || Date.now()).toLocaleDateString('en-CA', { timeZone: 'Asia/Dhaka' });
}
function planActive(user) {
  if (!user.plan || user.plan === 'free') return false;
  if (user.plan === 'lifetime') return true;
  if (!user.planExpires) return false;
  return new Date(user.planExpires).getTime() > Date.now();
}
// Reset the daily usage counter on a new Asia/Dhaka day.
// Returns true if the day changed (usage was reset).
function applyDailyRefresh(user) {
  const today = dhakaDate();
  if (user.usedDate !== today) { user.usedDate = today; user.usedToday = 0; return true; }
  return false;
}
// Effective daily limit: null = unlimited (subscribers AND the owner).
// Free users: personal override wins, otherwise the global free limit.
// The owner is always unlimited — even if a personal limit was set on
// the owner account, it never applies (the owner check comes first).
function effectiveDailyLimit(user) {
  if (user.isOwner) return null;
  if (planActive(user)) return null;
  if (user.personalLimit != null) return user.personalLimit;
  return db.settings.dailyLimit;
}
function publicUser(u) {
  return {
    id: u.id, name: u.name, email: u.email,
    usedToday: u.usedToday || 0,
    dailyLimit: effectiveDailyLimit(u),       // null = আনলিমিটেড
    personalLimit: u.personalLimit != null ? u.personalLimit : null,
    hasPersonalLimit: u.personalLimit != null,
    isAdmin: !!u.isAdmin,
    isOwner: !!u.isOwner,
    hasAdminPassword: !!u.adminHash, // a separate admin-panel password is set
    hasOwnerPassword: !!u.ownerHash, // a separate owner password is set
    plan: u.plan || 'free',
    planActive: planActive(u),
    planExpires: u.planExpires || null,
    blocked: !!u.blocked,
  };
}
function planList() {
  return PLAN_DEFS.map(d => ({
    id: d.id, name: d.name, days: d.days,
    price: (db.settings.plans[d.id] || {}).price ?? d.price,
    unlimited: true, // সাবস্ক্রিপশন মানেই আনলিমিটেড — কোনো ডেইলি লিমিট নেই
  }));
}

const app = express();
app.use(express.json());

// Minimal in-memory rate limit: 5 attempts per IP per 15 minutes on
// login/register (no new dependency). Applied as route middleware below.
const loginAttempts = new Map();
function authRateLimit(req, res, next) {
  const key = req.ip || 'unknown';
  const now = Date.now();
  const list = (loginAttempts.get(key) || []).filter(t => now - t < 15 * 60 * 1000);
  if (list.length >= 5) return res.status(429).json({ error: 'Too many attempts — try again in 15 minutes.' });
  list.push(now); loginAttempts.set(key, list);
  next();
}
// Separate budget for the panel/owner unlock + set-password endpoints:
// 10 FAILED attempts per IP per 15 minutes. Only failures count —
// a successful call never consumes the budget — so the legitimate
// fresh-setup sequence (set admin password, unlock, set owner
// password, owner-unlock) can never lock the owner out, while
// guessing panel passwords is still throttled. Kept apart from the
// login budget so panel tries and login tries do not eat each other.
const panelAttempts = new Map();
function panelRateLimit(req, res, next) {
  const key = req.ip || 'unknown';
  const now = Date.now();
  const list = (panelAttempts.get(key) || []).filter(t => now - t < 15 * 60 * 1000);
  if (list.length >= 10) return res.status(429).json({ error: 'Too many attempts — try again in 15 minutes.' });
  res.on('finish', () => {
    if (res.statusCode >= 400 && res.statusCode !== 429) {
      const l = (panelAttempts.get(key) || []).filter(t => Date.now() - t < 15 * 60 * 1000);
      l.push(Date.now()); panelAttempts.set(key, l);
    }
  });
  next();
}
app.use((req, res, next) => { res.header('Access-Control-Allow-Origin', '*'); res.header('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Owner-Token'); res.header('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS'); if (req.method === 'OPTIONS') return res.sendStatus(204); next(); });
app.get('/api/health', (req, res) => res.json({ ok: true }));

app.post('/api/register', authRateLimit, (req, res) => {
  const { name, email, password, setupCode } = req.body || {};
  if (!email || !password || password.length < 6) return res.status(400).json({ error: 'Email and a 6+ character password are required.' });
  if (db.users.find(u => u.email === email)) return res.status(400).json({ error: 'Email already registered.' });
  // Owner claim: only with the secret setup code, only while no owner exists.
  // Registering first alone gives nothing — a normal free account.
  const hasOwner = db.users.some(u => u.isOwner);
  const wantsOwner = typeof setupCode === 'string' && setupCode.length > 0;
  if (wantsOwner && !hasOwner && !setupCodeMatches(setupCode)) {
    return res.status(400).json({ error: 'মালিক সেটআপ কোড ভুল — অ্যাকাউন্ট তৈরি হয়নি। কোডটা ঠিক করে আবার রেজিস্টার করুন।' });
  }
  const claimOwner = wantsOwner && !hasOwner && setupCodeMatches(setupCode);
  const salt = crypto.randomBytes(16).toString('hex');
  const today = dhakaDate();
  const user = {
    id: 'u' + Date.now().toString(36) + Math.floor(Math.random() * 1e6).toString(36),
    name: name || 'User', email, salt, hash: hashPassword(password, salt),
    adminSalt: null, adminHash: null, // separate admin-panel password (set later, must differ from login)
    ownerSalt: null, ownerHash: null, // separate owner password (owner only, set later)
    personalLimit: null, usedToday: 0, usedDate: today,
    isAdmin: claimOwner, // admin only via owner claim (setup code) or owner promotion
    isOwner: claimOwner, // exactly one owner, claimed with OWNER_SETUP_CODE
    plan: 'free', planExpires: null, blocked: false,
  };
  db.users.push(user); saveDb(db);
  res.json({ user: publicUser(user), token: tokenFor(user) });
});

app.post('/api/login', authRateLimit, (req, res) => {
  const { email, password } = req.body || {};
  const user = db.users.find(u => u.email === email);
  if (!user || hashPassword(password, user.salt) !== user.hash) return res.status(401).json({ error: 'Wrong email or password.' });
  if (user.blocked) return res.status(403).json({ error: 'এই অ্যাকাউন্ট ব্লক করা হয়েছে — এডমিনের সাথে যোগাযোগ করুন।' });
  if (applyDailyRefresh(user)) saveDb(db);
  res.json({ user: publicUser(user), token: tokenFor(user) });
});

app.get('/api/me', (req, res) => {
  const user = userFromToken(req);
  if (!user) return res.status(401).json({ error: 'Login required.' });
  if (applyDailyRefresh(user)) saveDb(db);
  res.json({ user: publicUser(user) });
});

// Public plan list (price only; subscribers are unlimited).
app.get('/api/plans', (req, res) => {
  res.json({ plans: planList(), freeDailyLimit: db.settings.dailyLimit, bkashNumber: db.settings.bkashNumber || '', currency: db.settings.currency || '৳' });
});
// Admin-added categories (no code change) — shown in the category list.
app.get('/api/custom-categories', (req, res) => {
  res.json({ categories: db.customCategories });
});
app.post('/api/admin/custom-category', (req, res) => {
  if (!requireOwner(req, res)) return;
  const name = String((req.body && req.body.name) || '').trim();
  if (!name || name.length > 60) return res.status(400).json({ error: 'ক্যাটাগরির নাম দিন (সর্বোচ্চ ৬০ অক্ষর)।' });
  if (db.customCategories.find(c => c.name.toLowerCase() === name.toLowerCase())) return res.status(400).json({ error: 'এই নামে ক্যাটাগরি ইতিমধ্যে আছে।' });
  const cat = { id: 'c' + Date.now().toString(36), name, createdAt: new Date().toISOString() };
  db.customCategories.push(cat); saveDb(db);
  res.json({ ok: true, category: cat });
});
app.delete('/api/admin/custom-category/:id', (req, res) => {
  if (!requireOwner(req, res)) return;
  const i = db.customCategories.findIndex(c => c.id === req.params.id);
  if (i < 0) return res.status(404).json({ error: 'Category not found.' });
  db.customCategories.splice(i, 1); saveDb(db);
  res.json({ ok: true });
});

// ---- Manual bKash payment + admin approval --------------------------
// Self-serve activation is CLOSED: clicking a plan no longer activates
// it. The user pays via bKash and submits the transaction ID (or the
// last 4 digits of the bKash number), and an admin approves the request
// — only then the plan becomes active (unlimited).
function isValidBkash(n) { return /^01[3-9]\d{8}$/.test(String(n || '').replace(/[\s-]/g, '')); }
function isValidTxn(t) { return /^[A-Za-z0-9]{4,30}$/.test(String(t || '').trim()); }
function activatePlan(user, def) {
  user.plan = def.id;
  user.planExpires = def.days ? new Date(Date.now() + def.days * 24 * 3600 * 1000).toISOString() : null;
}
// Old self-serve endpoint: kept only to refuse it clearly. Nobody can
// activate a plan by calling it — admin approval is required.
app.post('/api/subscribe', (req, res) => {
  res.status(403).json({ error: 'পেমেন্ট আবেদন করুন — বিকাশে টাকা পাঠিয়ে ট্রানজেকশন আইডি (অথবা শেষ ৪ সংখ্যা) দিন। এডমিন অ্যাপ্রুভ করলে প্ল্যান চালু হবে।' });
});
// Submit a payment request — only the transaction ID (or the last 4
// digits of the bKash number). No bKash-number field from the user.
app.post('/api/payment-request', (req, res) => {
  const user = userFromToken(req);
  if (!user) return res.status(401).json({ error: 'Login required.' });
  if (user.blocked) return res.status(403).json({ error: 'এই অ্যাকাউন্ট ব্লক করা হয়েছে।' });
  const body = req.body || {};
  const def = PLAN_DEFS.find(p => p.id === body.plan);
  if (!def) return res.status(400).json({ error: 'Unknown plan.' });
  const txnId = String(body.txnId || '').trim();
  if (!isValidTxn(txnId)) return res.status(400).json({ error: 'ট্রানজেকশন আইডি অথবা বিকাশ নম্বরের শেষ ৪ সংখ্যা দিন।' });
  if (planActive(user) && user.plan === def.id) return res.status(400).json({ error: 'এই প্ল্যানটি আপনার ইতিমধ্যে সক্রিয় আছে।' });
  if (db.paymentRequests.find(r => r.userId === user.id && r.status === 'pending')) {
    return res.status(400).json({ error: 'আপনার একটি আবেদন ইতিমধ্যে পেন্ডিং আছে — এডমিনের উত্তরের অপেক্ষা করুন।' });
  }
  const req2 = {
    id: 'pr_' + Math.random().toString(36).slice(2, 10),
    userId: user.id, name: user.name, email: user.email,
    plan: def.id, price: (db.settings.plans[def.id] || {}).price ?? def.price,
    txnId, status: 'pending', createdAt: new Date().toISOString(),
  };
  db.paymentRequests.push(req2); saveDb(db);
  res.json({ ok: true, request: req2 });
});
// The logged-in user's own payment requests (newest first).
app.get('/api/payment-requests/me', (req, res) => {
  const user = userFromToken(req);
  if (!user) return res.status(401).json({ error: 'Login required.' });
  res.json({ requests: db.paymentRequests.filter(r => r.userId === user.id).slice().reverse() });
});

app.post('/api/generate', (req, res) => {
  const user = userFromToken(req);
  if (!user) return res.status(401).json({ error: 'Login required.' });
  if (user.blocked) return res.status(403).json({ error: 'এই অ্যাকাউন্ট ব্লক করা হয়েছে।' });
  const refreshed = applyDailyRefresh(user);
  const designs = (req.body && req.body.designs) || [];
  if (!designs.length || designs.length > 50) return res.status(400).json({ error: '1-50 designs per request.' });
  // No credit system: only the daily limit gates generation.
  // Subscribers and the owner (limit null) are unlimited; free users
  // get their global or personal daily limit, reset each Dhaka day.
  const limit = effectiveDailyLimit(user);
  if (limit != null && user.usedToday + designs.length > limit) {
    return res.status(429).json({ error: 'Daily limit reached. Limit: ' + limit + ', used today: ' + user.usedToday + '.' });
  }
  for (const d of designs) {
    if (db.designs.find(x => x.seed === d.seed)) return res.status(409).json({ error: 'Duplicate design seed: ' + d.seed });
    if (db.designs.find(x => x.width === d.width && x.height === d.height)) return res.status(409).json({ error: 'Duplicate export size: ' + d.width + 'x' + d.height });
  }
  for (const d of designs) db.designs.push({ seed: d.seed, width: d.width, height: d.height, categoryId: d.categoryId, ratio: d.ratio, userId: user.id, createdAt: new Date().toISOString() });
  user.usedToday += designs.length;
  saveDb(db);
  res.json({ ok: true, registered: designs.length, usedToday: user.usedToday, dailyLimit: limit, refreshed });
});

function requireAdmin(req, res) {
  const user = userFromToken(req);
  if (!user || !user.isAdmin) { res.status(403).json({ error: 'Admin only.' }); return null; }
  return user;
}
// Owner-only guard: the caller must be an admin AND the owner.
function requireOwner(req, res) {
  const user = userFromToken(req);
  if (!user || !user.isAdmin || !user.isOwner) { res.status(403).json({ error: 'Owner only.' }); return null; }
  return user;
}
app.get('/api/admin/users', (req, res) => {
  if (!requireOwner(req, res)) return;
  // The user list needs a second factor: a short-lived owner token from
  // POST /api/admin/owner-unlock (owner password, 15 min expiry).
  if (!ownerFromToken(req)) return res.status(403).json({ error: 'Owner unlock required — call POST /api/admin/owner-unlock with the owner password first (token valid 15 minutes).' });
  res.json({ users: db.users.map(publicUser) });
});
app.get('/api/admin/settings', (req, res) => {
  if (!requireOwner(req, res)) return;
  res.json({ settings: { dailyLimit: db.settings.dailyLimit, bkashNumber: db.settings.bkashNumber || '', currency: db.settings.currency || '৳', prices: db.settings.prices, plans: planList() } });
});
// Save all subscription prices + currency in one go (the Subscription
// Prices form in the admin panel). Plans have only a price — no credit.
app.post('/api/admin/prices', (req, res) => {
  if (!requireOwner(req, res)) return;
  const body = req.body || {};
  const prices = body.prices || {};
  for (const k of Object.keys(DEFAULT_SETTINGS.plans)) {
    const price = parseInt(prices[k], 10);
    if (!(price >= 0)) return res.status(400).json({ error: 'সব দাম সঠিকভাবে দিন (০ বা তার বেশি)।' });
    db.settings.plans[k] = { price };
    db.settings.prices[k] = price;
  }
  if (body.currency !== undefined) db.settings.currency = String(body.currency).slice(0, 8) || '৳';
  saveDb(db);
  res.json({ ok: true, plans: planList(), currency: db.settings.currency });
});
// Admin directly activates (admits) a plan for a user — no payment
// request needed. plan 'free' removes the subscription again.
app.post('/api/admin/activate-plan', (req, res) => {
  if (!requireOwner(req, res)) return;
  const target = db.users.find(u => u.id === req.body.userId);
  if (!target) return res.status(404).json({ error: 'User not found.' });
  const planId = req.body.plan;
  if (planId === 'free') {
    target.plan = 'free'; target.planExpires = null; saveDb(db);
    return res.json({ ok: true, user: publicUser(target) });
  }
  const def = PLAN_DEFS.find(p => p.id === planId);
  if (!def) return res.status(400).json({ error: 'Unknown plan.' });
  activatePlan(target, def);
  saveDb(db);
  res.json({ ok: true, user: publicUser(target) });
});
// Block / unblock a user (blocked users cannot log in or generate).
app.post('/api/admin/block', (req, res) => {
  const admin = requireOwner(req, res);
  if (!admin) return;
  const target = db.users.find(u => u.id === req.body.userId);
  if (!target) return res.status(404).json({ error: 'User not found.' });
  if (target.id === admin.id) return res.status(400).json({ error: 'নিজেকে ব্লক করা যায় না।' });
  target.blocked = !!req.body.blocked; saveDb(db);
  res.json({ ok: true, blocked: target.blocked });
});
// Remove a user (not yourself, never the last admin).
app.post('/api/admin/remove-user', (req, res) => {
  const admin = requireOwner(req, res);
  if (!admin) return;
  const i = db.users.findIndex(u => u.id === req.body.userId);
  if (i < 0) return res.status(404).json({ error: 'User not found.' });
  const target = db.users[i];
  if (target.id === admin.id) return res.status(400).json({ error: 'নিজেকে মোছা যায় না।' });
  if (target.isOwner) return res.status(400).json({ error: 'The owner cannot be removed. Transfer ownership first.' });
  if (target.isAdmin && db.users.filter(u => u.isAdmin).length <= 1) return res.status(400).json({ error: 'শেষ এডমিনকে মোছা যায় না।' });
  db.users.splice(i, 1);
  db.paymentRequests = db.paymentRequests.filter(r => r.userId !== target.id);
  saveDb(db);
  res.json({ ok: true });
});
// Admin's receiving bKash number (shown on the payment form).
app.post('/api/admin/bkash', (req, res) => {
  if (!requireOwner(req, res)) return;
  const n = String((req.body && req.body.bkashNumber) || '').replace(/[\s-]/g, '');
  if (n && !isValidBkash(n)) return res.status(400).json({ error: 'সঠিক বিকাশ নম্বর দিন (11 সংখ্যা, 01 দিয়ে শুরু)।' });
  db.settings.bkashNumber = n; saveDb(db);
  res.json({ ok: true, bkashNumber: n });
});
// Payment requests for the admin panel (newest first).
app.get('/api/admin/payment-requests', (req, res) => {
  if (!requireAdmin(req, res)) return;
  res.json({ requests: db.paymentRequests.slice().reverse() });
});
// Approve a payment request: the plan becomes active (unlimited).
// A sub-admin may approve other people's requests, never their own.
app.post('/api/admin/payment-requests/:id/approve', (req, res) => {
  const admin = requireAdmin(req, res);
  if (!admin) return;
  const r = db.paymentRequests.find(x => x.id === req.params.id);
  if (!r) return res.status(404).json({ error: 'Request not found.' });
  if (r.userId === admin.id) return res.status(403).json({ error: 'You cannot approve your own payment request — the owner must approve it.' });
  if (r.status !== 'pending') return res.status(400).json({ error: 'এই আবেদনটি ইতিমধ্যে ' + r.status + '।' });
  const target = db.users.find(u => u.id === r.userId);
  if (!target) return res.status(404).json({ error: 'User not found.' });
  const def = PLAN_DEFS.find(p => p.id === r.plan);
  if (!def) return res.status(400).json({ error: 'Unknown plan.' });
  activatePlan(target, def);
  r.status = 'approved'; r.decidedAt = new Date().toISOString();
  saveDb(db);
  res.json({ ok: true, user: publicUser(target) });
});
// Reject a payment request: the plan stays free.
// Same self-decision rule as approve, kept uniform.
app.post('/api/admin/payment-requests/:id/reject', (req, res) => {
  const admin = requireAdmin(req, res);
  if (!admin) return;
  const r = db.paymentRequests.find(x => x.id === req.params.id);
  if (!r) return res.status(404).json({ error: 'Request not found.' });
  if (r.userId === admin.id) return res.status(403).json({ error: 'You cannot reject your own payment request — the owner must decide it.' });
  if (r.status !== 'pending') return res.status(400).json({ error: 'এই আবেদনটি ইতিমধ্যে ' + r.status + '।' });
  r.status = 'rejected'; r.decidedAt = new Date().toISOString();
  saveDb(db);
  res.json({ ok: true });
});

// Promote/demote a user to/from admin (multiple admins). An admin cannot
// demote themselves, and the last admin cannot be demoted, so the app can
// never be left without an admin.
app.post('/api/admin/make-admin', (req, res) => {
  const admin = requireOwner(req, res);
  if (!admin) return;
  const { userId, isAdmin } = req.body || {};
  const target = db.users.find(u => u.id === userId);
  if (!target) return res.status(404).json({ error: 'User not found.' });
  if (target.isOwner && !isAdmin) return res.status(400).json({ error: 'Transfer ownership first.' });
  if (target.id === admin.id && !isAdmin) return res.status(400).json({ error: 'You cannot remove your own admin role.' });
  if (!isAdmin && db.users.filter(u => u.isAdmin).length <= 1) return res.status(400).json({ error: 'The last admin cannot be removed.' });
  target.isAdmin = !!isAdmin;
  saveDb(db); res.json({ ok: true, user: publicUser(target) });
});
// Set a PERSONAL daily limit for one user (stored durably, applies every
// day, never falls back to the global limit until changed/removed), or
// set the global free daily limit when no userId is given.
// Body: { userId, limit } — limit null (or remove:true) clears the override.
app.post('/api/admin/limit', (req, res) => {
  if (!requireOwner(req, res)) return;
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
app.post('/api/admin/price', (req, res) => {
  if (!requireOwner(req, res)) return;
  for (const k of Object.keys(req.body.prices || {})) {
    if (db.settings.plans[k]) db.settings.plans[k].price = parseInt(req.body.prices[k], 10) || 0;
  }
  Object.assign(db.settings.prices, req.body.prices || {});
  saveDb(db); res.json({ ok: true, prices: db.settings.prices, plans: planList() });
});

// ---- Three separate passwords (v2026.12.10d) ----
// The admin-panel password and the owner password are SEPARATE from
// the login password: the unlock endpoints never accept the login
// password. A new separate password is rejected when it equals the
// login password or the other separate password (checked by hashing
// with each stored salt). Changing an already-set separate password
// requires the current one.
function hashMatches(password, salt, hash) {
  return !!password && !!salt && !!hash && hashPassword(password, salt) === hash;
}
function setSeparatePassword(user, kind, password, currentPassword) {
  // kind: 'admin' (adminSalt/adminHash) or 'owner' (ownerSalt/ownerHash).
  const saltKey = kind + 'Salt', hashKey = kind + 'Hash';
  const label = kind === 'admin' ? 'এডমিন পাসওয়ার্ড' : 'মালিকের পাসওয়ার্ড';
  if (!password || password.length < 6) return { error: label + ' কমপক্ষে ৬ অক্ষরের হতে হবে।' };
  if (user[hashKey]) {
    if (!hashMatches(currentPassword, user[saltKey], user[hashKey])) return { error: 'বর্তমান ' + label + ' ভুল — বদলাতে হলে আগেরটা দিন।', status: 401 };
  }
  if (hashMatches(password, user.salt, user.hash)) return { error: label + ' লগইন পাসওয়ার্ডের মতো হতে পারবে না — আলাদা পাসওয়ার্ড দিন।' };
  const otherKind = kind === 'admin' ? 'owner' : 'admin';
  if (hashMatches(password, user[otherKind + 'Salt'], user[otherKind + 'Hash'])) {
    return { error: label + ' অন্য পাসওয়ার্ডটির মতো হতে পারবে না — আলাদা পাসওয়ার্ড দিন।' };
  }
  const salt = crypto.randomBytes(16).toString('hex');
  user[saltKey] = salt; user[hashKey] = hashPassword(password, salt);
  saveDb(db);
  return { ok: true };
}
// Set/change the admin-panel password (any admin, for their own account).
app.post('/api/admin/set-admin-password', panelRateLimit, (req, res) => {
  const admin = requireAdmin(req, res);
  if (!admin) return;
  const body = req.body || {};
  const r = setSeparatePassword(admin, 'admin', body.password, body.currentPassword);
  if (r.error) return res.status(r.status || 400).json({ error: r.error });
  res.json({ ok: true, hasAdminPassword: true });
});
// Set/change the owner password (owner only, for their own account).
app.post('/api/admin/set-owner-password', panelRateLimit, (req, res) => {
  const owner = requireOwner(req, res);
  if (!owner) return;
  const body = req.body || {};
  const r = setSeparatePassword(owner, 'owner', body.password, body.currentPassword);
  if (r.error) return res.status(r.status || 400).json({ error: r.error });
  res.json({ ok: true, hasOwnerPassword: true });
});

// Verify the admin's SEPARATE admin-panel password server-side before
// opening the admin panel. The login password never unlocks it — a
// user with no admin password set must set one first (see
// POST /api/admin/set-admin-password). A session token alone is not
// enough to see the user list.
app.post('/api/admin/unlock', panelRateLimit, (req, res) => {
  const admin = requireAdmin(req, res);
  if (!admin) return;
  const { password } = req.body || {};
  if (!admin.adminHash) return res.status(400).json({ error: 'এডমিন পাসওয়ার্ড এখনো সেট করা হয়নি — আগে আলাদা এডমিন পাসওয়ার্ড সেট করুন (লগইন পাসওয়ার্ড থেকে আলাদা হতে হবে)।', code: 'ADMIN_PASSWORD_NOT_SET' });
  if (!hashMatches(password, admin.adminSalt, admin.adminHash)) return res.status(401).json({ error: 'Wrong admin password.' });
  res.json({ ok: true });
});

// Owner unlock: the OWNER re-enters their SEPARATE owner password to
// get a short-lived (15 min) owner token, required in the X-Owner-Token
// header to list users (GET /api/admin/users). The login password and
// the admin-panel password never unlock it. A sub-admin's password
// never unlocks it — requireOwner already rejects non-owners with 403.
app.post('/api/admin/owner-unlock', panelRateLimit, (req, res) => {
  const owner = requireOwner(req, res);
  if (!owner) return;
  const { password } = req.body || {};
  if (!owner.ownerHash) return res.status(400).json({ error: 'মালিকের পাসওয়ার্ড এখনো সেট করা হয়নি — আগে আলাদা মালিকের পাসওয়ার্ড সেট করুন (লগইন ও এডমিন পাসওয়ার্ড থেকে আলাদা হতে হবে)।', code: 'OWNER_PASSWORD_NOT_SET' });
  if (!hashMatches(password, owner.ownerSalt, owner.ownerHash)) return res.status(401).json({ error: 'Wrong owner password.' });
  res.json({ ok: true, ownerToken: ownerTokenFor(owner), expiresIn: 900 });
});
// Transfer ownership to another admin. The old owner becomes a
// sub-admin; there is always exactly one owner.
app.post('/api/admin/transfer-ownership', (req, res) => {
  const owner = requireOwner(req, res);
  if (!owner) return;
  const target = db.users.find(u => u.id === (req.body && req.body.userId));
  if (!target) return res.status(404).json({ error: 'User not found.' });
  if (target.id === owner.id) return res.status(400).json({ error: 'You are already the owner.' });
  if (!target.isAdmin) return res.status(400).json({ error: 'Ownership can only be transferred to an admin.' });
  target.isOwner = true;
  owner.isOwner = false;
  saveDb(db);
  res.json({ ok: true, user: publicUser(target) });
});

// Note: admin email/password change was removed by the owner — multiple
// admins are used instead (POST /api/admin/make-admin above).
app.listen(PORT, () => console.log('Background Generator API listening on port ' + PORT));
