// Onboarding flow, saved ("bookmarked") mentors and badges.
const router = require('express').Router();
const { one, all, run } = require('../db');
const { requireLogin, requireRole } = require('../lib/security');
const svc = require('../lib/services');

// "Thank you for signing up!" interstitial, then on to onboarding.
router.get('/welcome', requireLogin, (req, res) => {
  const next = req.user.role === 'mentee' ? '/onboarding' : '/profile/edit';
  res.render('welcome', { title: 'Welcome', next, bare: true });
});

// Step 1: pick 3 fields that interest you.
router.get('/onboarding', requireRole('mentee'), (req, res) => {
  const counts = Object.fromEntries(all(`SELECT p.industry, COUNT(*) n FROM users u JOIN profiles p ON p.user_id = u.id
    WHERE u.role = 'mentor' AND u.status = 'active' GROUP BY p.industry`).map(r => [r.industry, r.n]));
  const skills = [...new Set(all(`SELECT p.interests FROM users u JOIN profiles p ON p.user_id = u.id WHERE u.role = 'mentor'`)
    .flatMap(r => svc.tags(r.interests)))].sort();
  res.render('onboarding/pick', { title: 'What sparks your curiosity?', INDUSTRIES: svc.INDUSTRIES, counts, skills, bare: true });
});

router.post('/onboarding', requireRole('mentee'), (req, res) => {
  const fields = [].concat(req.body.fields || []).filter(f => svc.INDUSTRIES.includes(f));
  const skills = [].concat(req.body.skills || []).map(s => String(s).trim().toLowerCase().slice(0, 30)).filter(Boolean).slice(0, 8);
  if (fields.length < 3) {
    req.session.flash = { type: 'error', text: 'Pick at least 3 fields to continue.' };
    return res.redirect('/onboarding');
  }
  const profile = one('SELECT interests FROM profiles WHERE user_id = ?', req.user.id) || {};
  const merged = [...new Set([...svc.tags(profile.interests), ...fields.map(f => f.toLowerCase()), ...skills])].slice(0, 12);
  run('UPDATE profiles SET industry = ?, interests = ? WHERE user_id = ?', fields[0], merged.join(', '), req.user.id);
  run('UPDATE users SET onboarded = 1 WHERE id = ?', req.user.id);
  req.session.onboardFields = fields;
  res.redirect('/onboarding/match');
});

// Step 2: "Making your mentor match…" then "Save a Mentor to Connect Later".
router.get('/onboarding/match', requireRole('mentee'), (req, res) => {
  const recommended = svc.recommendMentors(req.user.id, 8).map(m => m.id);
  const cards = recommended.length
    ? svc.mentorCards(req.user.id, `AND u.id IN (${recommended.map(() => '?').join(',')})`, recommended, '')
        .sort((a, b) => recommended.indexOf(a.id) - recommended.indexOf(b.id))
    : [];
  res.render('onboarding/match', { title: 'Save a Mentor to Connect Later', cards, bare: true });
});

// Bookmark toggle. Works as a normal form post or via fetch (returns JSON).
router.post('/mentors/:id/save', requireRole('mentee'), (req, res) => {
  const mentor = one(`SELECT id, name FROM users WHERE id = ? AND role = 'mentor' AND status = 'active'`, req.params.id);
  const wantsJson = (req.get('accept') || '').includes('application/json');
  if (!mentor) return wantsJson ? res.status(404).json({ error: 'Not found' }) : res.redirect('/mentors');
  const exists = one('SELECT 1 FROM saved_mentors WHERE mentee_id = ? AND mentor_id = ?', req.user.id, mentor.id);
  if (exists) run('DELETE FROM saved_mentors WHERE mentee_id = ? AND mentor_id = ?', req.user.id, mentor.id);
  else run('INSERT INTO saved_mentors (mentee_id, mentor_id) VALUES (?, ?)', req.user.id, mentor.id);
  if (wantsJson) return res.json({ saved: !exists });
  req.session.flash = { type: 'success', text: exists ? `Removed ${mentor.name} from saved mentors.` : `Saved ${mentor.name}.` };
  res.redirect(req.get('referer') && req.get('referer').startsWith(`${req.protocol}://${req.get('host')}`) ? req.get('referer') : '/saved');
});

router.get('/saved', requireRole('mentee'), (req, res) => {
  const cards = svc.mentorCards(req.user.id, 'AND EXISTS (SELECT 1 FROM saved_mentors sm WHERE sm.mentee_id = ? AND sm.mentor_id = u.id)', [req.user.id], 'ORDER BY u.name');
  res.render('saved', { title: 'Saved mentors', cards });
});

router.get('/badges', requireLogin, (req, res) => {
  if (req.user.role === 'admin') return res.redirect('/admin');
  res.render('badges', { title: 'Your badges', list: svc.badges(req.user) });
});

module.exports = router;
