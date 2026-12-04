// MentorshipMatch — Student-to-Professional Mentorship Platform
// Entry point: configures Express, sessions, security middleware and routes.
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const session = require('express-session');
require('./db');
const { seed } = require('./seed');
const SQLiteStore = require('./lib/session-store');
const { loadUser, csrf } = require('./lib/security');

if (seed()) console.log('First run: demo data created.');

const app = express();
const PRODUCTION = process.env.NODE_ENV === 'production';
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));
app.disable('x-powered-by');
// Hosted behind Railway's HTTPS edge proxy, so Express must read X-Forwarded-*
// to know the request was secure. Without this, secure cookies are never sent.
if (PRODUCTION) app.set('trust proxy', 1);

// A missing SESSION_SECRET in production would silently log every user out on
// each deploy, because the signing key would change. Fail loudly instead.
if (PRODUCTION && !process.env.SESSION_SECRET) {
  throw new Error('SESSION_SECRET must be set in production. Generate one with: openssl rand -hex 32');
}

// Health check for the host's uptime probe (see railway.json).
app.get('/healthz', (req, res) => res.json({ ok: true, uptime: Math.round(process.uptime()) }));

// Security headers
app.use((req, res, next) => {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'same-origin',
    // Served over HTTPS in production, so tell browsers never to try plain HTTP
    // for this host again. Omitted locally, where there is no certificate.
    ...(PRODUCTION ? { 'Strict-Transport-Security': 'max-age=31536000' } : {}),
    'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; script-src 'self'; frame-ancestors 'none'; form-action 'self'",
  });
  next();
});

app.use(express.static(path.join(__dirname, 'public')));
app.use(express.urlencoded({ extended: false, limit: '200kb' }));
app.use(express.json({ limit: '50kb' }));
app.use(session({
  store: new SQLiteStore(),
  secret: process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex'),
  name: 'mm.sid',
  resave: false,
  saveUninitialized: false,
  cookie: { httpOnly: true, sameSite: 'lax', secure: PRODUCTION, maxAge: 1000 * 60 * 60 * 24 * 7 },
}));
// Flash messages + per-request view defaults (set first so error pages always render)
app.use((req, res, next) => {
  res.locals.flash = req.session.flash || null;
  delete req.session.flash;
  res.locals.path = req.path;
  res.locals.unreadCount = 0;
  res.locals.csrf = '';
  next();
});
app.use(loadUser);
app.use(csrf);
// Sidebar level indicator: one level per two badges earned.
app.use((req, res, next) => {
  if (req.user && req.user.role !== 'admin' && req.method === 'GET' && !req.path.endsWith('.json')) {
    const list = require('./lib/services').badges(req.user);
    const earned = list.filter(b => b.done).length;
    res.locals.level = { n: 1 + Math.floor(earned / 2), earned, total: list.length };
  }
  next();
});
app.locals.initials = (name) => String(name || '?').split(' ').map(w => w[0]).join('').slice(0, 2).toUpperCase();
// Parse stored local timestamps ("YYYY-MM-DD" or "YYYY-MM-DD HH:MM[:SS]") as local time, not UTC.
const parseLocal = (s) => new Date(s.length === 10 ? `${s}T00:00` : s.replace(' ', 'T'));
app.locals.fmtDate = (s) => {
  if (!s) return '';
  const d = parseLocal(s);
  return d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
};
app.locals.fmtDateTime = (s) => {
  if (!s) return '';
  const d = parseLocal(s);
  return d.toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
};
app.locals.fmtTime = (hhmm) => {
  const [h, m] = hhmm.split(':').map(Number);
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
};
app.locals.stars = (n) => '★'.repeat(Math.round(n || 0)) + '☆'.repeat(5 - Math.round(n || 0));
app.locals.industryMeta = require('./lib/services').industryMeta;
app.locals.INDUSTRY_LIST = require('./lib/services').INDUSTRIES;
app.locals.tagList = (s) => String(s || '').split(',').map(t => t.trim()).filter(Boolean);
// Licensed stock photos (credits: lib/photo-credits.json, shown on /guidelines#sources).
const STOCK = new Set(require('fs').readdirSync(path.join(__dirname, 'public/img/stock')).filter(f => f.endsWith('.webp')).map(f => f.slice(0, -5)));
app.locals.icon = require('./lib/icons').icon;
app.locals.photoFor = (slug) => (STOCK.has(slug) ? `/img/stock/${slug}.webp` : null);
app.locals.PHOTO_CREDITS = (() => { try { return require('./lib/photo-credits.json'); } catch (e) { return {}; } })();

app.use(require('./routes/assistant'));
app.use(require('./routes/auth'));
app.use(require('./routes/discover'));
app.use(require('./routes/main'));
app.use(require('./routes/mentorship'));
app.use(require('./routes/sessions'));
app.use(require('./routes/community'));
app.use(require('./routes/questions'));
app.use(require('./routes/search'));
app.use('/admin', require('./routes/admin'));

app.use((req, res) => res.status(404).render('error', { title: 'Page not found', message: 'We could not find that page.' }));
app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).render('error', { title: 'Something went wrong', message: 'An unexpected error occurred. Please try again.' });
});

const PORT = process.env.PORT || 3000;
if (require.main === module) {
  app.listen(PORT, () => console.log(`MentorshipMatch running at http://localhost:${PORT}`));
}
module.exports = app;
