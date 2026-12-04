// Registration, login, logout.
const router = require('express').Router();
const { one, run, transaction } = require('../db');
const sec = require('../lib/security');
const { notify, INDUSTRIES } = require('../lib/services');

const COLORS = ['#1E4FD8', '#0E2A78', '#3A63DD', '#2B2E36', '#1741B8', '#5B6170', '#4A72E8', '#163FB5'];

router.get('/register', (req, res) => {
  if (req.user) return res.redirect('/dashboard');
  res.render('auth/register', { title: 'Create account', form: { role: req.query.role || 'mentee', email: String(req.query.email || '').slice(0, 120) }, errors: [], INDUSTRIES });
});

router.post('/register', (req, res) => {
  const form = {
    name: (req.body.name || '').trim(),
    email: (req.body.email || '').trim().toLowerCase(),
    role: req.body.role,
    industry: req.body.industry || '',
    education_level: req.body.education_level || '',
    agree: req.body.agree,
  };
  const errors = [];
  if (form.name.length < 2 || form.name.length > 60) errors.push('Enter your full name (2–60 characters).');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email)) errors.push('Enter a valid email address.');
  if (!['mentee', 'mentor'].includes(form.role)) errors.push('Choose whether you are joining as a student or a mentor.');
  if (form.industry && !INDUSTRIES.includes(form.industry)) errors.push('Choose a field from the list.');
  const pwProblems = sec.passwordProblems(req.body.password);
  if (pwProblems.length) errors.push(`Password needs ${pwProblems.join(', ')}.`);
  if (req.body.password !== req.body.confirm) errors.push('Passwords do not match.');
  if (!form.agree) errors.push('You must agree to the Community Guidelines.');
  if (!errors.length && one('SELECT id FROM users WHERE email = ?', form.email)) errors.push('An account with that email already exists.');
  if (errors.length) return res.status(400).render('auth/register', { title: 'Create account', form, errors, INDUSTRIES });

  const id = transaction(() => {
    const uid = Number(run('INSERT INTO users (name, email, password_hash, role) VALUES (?, ?, ?, ?)',
      form.name, form.email, sec.hashPassword(req.body.password), form.role).lastInsertRowid);
    run(`INSERT INTO profiles (user_id, industry, education_level, avatar_color) VALUES (?, ?, ?, ?)`,
      uid, form.industry, form.role === 'mentor' ? 'Professional' : form.education_level,
      COLORS[uid % COLORS.length]);
    return uid;
  });
  notify(id, `Welcome to MentorshipMatch, ${form.name.split(' ')[0]}! Complete your profile so we can find great matches.`, '/profile/edit', 'Welcome to MentorshipMatch');
  req.session.regenerate(() => {
    req.session.userId = id;
    res.redirect('/welcome');
  });
});

router.get('/login', (req, res) => {
  if (req.user) return res.redirect('/dashboard');
  // Touching the session here forces a cookie to be issued even before the
  // person signs in, so the POST can tell whether cookies come back.
  req.session.seen = true;
  res.render('auth/login', { title: 'Log in', email: '', error: null });
});

router.post('/login', (req, res) => {
  const email = (req.body.email || '').trim().toLowerCase();
  const render = (error) => res.status(401).render('auth/login', { title: 'Log in', email, error });

  // The login form is only ever reached through GET /login, which always starts
  // a session and sets a cookie. If the browser sends none back, cookies are
  // blocked or disabled, and signing in cannot work. Saying so beats bouncing
  // the person between the form and the dashboard with no explanation.
  if (!req.headers.cookie) {
    return render('Your browser is not accepting cookies, which MentorshipMatch needs to keep you signed in. Turn on cookies for this site (or leave private browsing) and try again.');
  }

  if (sec.isLockedOut(req)) return render('Too many failed attempts. Please wait 10 minutes and try again.');
  const user = one('SELECT * FROM users WHERE email = ?', email);
  if (!user || !sec.verifyPassword(req.body.password || '', user.password_hash)) {
    sec.recordFailure(req);
    return render('Incorrect email or password.');
  }
  if (user.status === 'suspended') return render('This account is suspended. Contact the site administrator.');
  sec.clearFailures(req);
  run(`UPDATE users SET last_login = datetime('now','localtime') WHERE id = ?`, user.id);
  const returnTo = req.session.returnTo;
  // New session id on login prevents session fixation.
  req.session.regenerate(() => {
    req.session.userId = user.id;
    res.redirect(returnTo && returnTo.startsWith('/') && !returnTo.startsWith('//') ? returnTo : (user.role === 'admin' ? '/admin' : '/dashboard'));
  });
});

router.post('/logout', (req, res) => {
  req.session.destroy(() => res.redirect('/'));
});

module.exports = router;
