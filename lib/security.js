// Password hashing, access-control middleware, CSRF protection, login throttling.
const crypto = require('crypto');
const { one } = require('../db');

// ---- Passwords (scrypt with per-user random salt) ----
function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt$${salt}$${hash}`;
}

function verifyPassword(password, stored) {
  const [scheme, salt, hash] = String(stored).split('$');
  if (scheme !== 'scrypt' || !salt || !hash) return false;
  const candidate = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(hash, 'hex');
  return expected.length === candidate.length && crypto.timingSafeEqual(candidate, expected);
}

function passwordProblems(pw) {
  const problems = [];
  if (!pw || pw.length < 8) problems.push('at least 8 characters');
  if (!/[A-Za-z]/.test(pw || '')) problems.push('a letter');
  if (!/[0-9]/.test(pw || '')) problems.push('a number');
  return problems;
}

// ---- Load the logged-in user on every request ----
function loadUser(req, res, next) {
  res.locals.currentUser = null;
  if (req.session.userId) {
    const user = one(
      `SELECT u.id, u.name, u.email, u.role, u.status, u.email_notifications, u.onboarded, p.avatar_color, p.industry
         FROM users u LEFT JOIN profiles p ON p.user_id = u.id WHERE u.id = ?`,
      req.session.userId
    );
    if (!user || user.status !== 'active') {
      // Account removed or suspended while logged in: end the session.
      req.session.userId = null;
      if (user && user.status === 'suspended') {
        req.session.flash = { type: 'error', text: 'Your account has been suspended. Contact the site administrator.' };
      }
    } else {
      req.user = user;
      res.locals.currentUser = user;
      res.locals.unreadCount = one(
        'SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND is_read = 0', user.id
      ).n;
    }
  }
  next();
}

function requireLogin(req, res, next) {
  if (!req.user) {
    // Background requests (chat polling) get a JSON error instead of a login redirect.
    if ((req.get('accept') || '').includes('application/json') || req.path.endsWith('.json')) {
      return res.status(401).json({ error: 'Not logged in' });
    }
    if (req.method === 'GET') req.session.returnTo = req.originalUrl;
    req.session.flash = { type: 'info', text: 'Please log in to continue.' };
    return res.redirect('/login');
  }
  next();
}

function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user) return requireLogin(req, res, next);
    if (!roles.includes(req.user.role)) {
      return res.status(403).render('error', { title: 'Not allowed', message: 'You do not have permission to view this page.' });
    }
    next();
  };
}

// ---- CSRF: one random token per browser session, checked on every POST ----
function csrf(req, res, next) {
  if (!req.session.csrf) req.session.csrf = crypto.randomBytes(24).toString('hex');
  res.locals.csrf = req.session.csrf;
  if (req.method === 'POST') {
    // A POST that arrives with no cookie at all cannot carry a valid token,
    // because the token lives in the session the cookie identifies. That is
    // almost always cookies being blocked rather than a forged request, so say
    // which it is instead of showing a generic "form expired" page.
    if (!req.headers.cookie) {
      return res.status(401).render('error', {
        title: 'Cookies are turned off',
        message: 'MentorshipMatch needs cookies to keep you signed in and to protect forms from being submitted by other sites. Turn on cookies for this site, or leave private browsing, then try again.',
      });
    }
    const token = (req.body && req.body._csrf) || req.get('x-csrf-token');
    if (token !== req.session.csrf) {
      return res.status(403).render('error', { title: 'Form expired', message: 'Your form session expired. Go back, refresh the page, and try again.' });
    }
  }
  next();
}

// ---- Login throttling: 5 failed attempts per email+IP locks for 10 minutes ----
const attempts = new Map();
const WINDOW_MS = 10 * 60 * 1000;
function throttleKey(req) { return `${(req.body.email || '').toLowerCase()}|${req.ip}`; }
function isLockedOut(req) {
  const rec = attempts.get(throttleKey(req));
  return rec && rec.count >= 5 && Date.now() - rec.first < WINDOW_MS;
}
function recordFailure(req) {
  const key = throttleKey(req);
  const rec = attempts.get(key);
  if (!rec || Date.now() - rec.first > WINDOW_MS) attempts.set(key, { count: 1, first: Date.now() });
  else rec.count++;
}
function clearFailures(req) { attempts.delete(throttleKey(req)); }

module.exports = {
  hashPassword, verifyPassword, passwordProblems,
  loadUser, requireLogin, requireRole, csrf,
  isLockedOut, recordFailure, clearFailures,
};
