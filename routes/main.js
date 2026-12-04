// Home, dashboard, profiles, availability, notifications, reporting.
const router = require('express').Router();
const { one, all, run } = require('../db');
const sec = require('../lib/security');
const svc = require('../lib/services');
const { requireLogin, requireRole } = sec;

router.get('/', (req, res) => {
  const stats = {
    mentors: one(`SELECT COUNT(*) n FROM users WHERE role='mentor' AND status='active'`).n,
    students: one(`SELECT COUNT(*) n FROM users WHERE role='mentee' AND status='active'`).n,
    sessions: one(`SELECT COUNT(*) n FROM sessions WHERE status != 'cancelled'`).n,
    rating: one(`SELECT ROUND(AVG(rating),1) r FROM reviews WHERE hidden = 0`).r || '—',
  };
  const featured = svc.mentorCards(req.user ? req.user.id : 0, '', [], 'ORDER BY review_count DESC, avg_rating DESC LIMIT 4');
  const testimonial = one(`SELECT r.comment, r.rating, a.name AS author, b.name AS mentor FROM reviews r
                           JOIN users a ON a.id = r.reviewer_id JOIN users b ON b.id = r.reviewee_id
                           WHERE r.hidden = 0 AND a.role = 'mentee' AND r.rating = 5 ORDER BY r.id LIMIT 1`);
  res.render('home', { title: 'Find your mentor', stats, featured, testimonial, INDUSTRIES: svc.INDUSTRIES });
});

router.get('/guidelines', (req, res) => res.render('guidelines', { title: 'Community Guidelines' }));

router.get('/dashboard', requireLogin, (req, res) => {
  const u = req.user;
  if (u.role === 'admin') return res.redirect('/admin');
  if (u.role === 'mentee' && !u.onboarded) return res.redirect('/onboarding');
  svc.refreshSessionStatuses();
  const col = u.role === 'mentor' ? 'mentor_id' : 'mentee_id';
  const otherCol = u.role === 'mentor' ? 'mentee_id' : 'mentor_id';
  const upcoming = all(`SELECT s.*, o.name AS other_name, p.avatar_color FROM sessions s
                        JOIN users o ON o.id = s.${otherCol} LEFT JOIN profiles p ON p.user_id = o.id
                        WHERE s.${col} = ? AND s.status = 'scheduled' ORDER BY s.scheduled_at LIMIT 5`, u.id);
  const needsReview = all(`SELECT s.id, s.topic, s.scheduled_at, o.name AS other_name FROM sessions s
                           JOIN users o ON o.id = s.${otherCol}
                           WHERE s.${col} = ? AND s.status = 'completed'
                             AND NOT EXISTS (SELECT 1 FROM reviews r WHERE r.session_id = s.id AND r.reviewer_id = ?)
                           ORDER BY s.scheduled_at DESC LIMIT 3`, u.id, u.id);
  const connections = all(`SELECT o.id, o.name, p.job_title, p.company, p.school, p.education_level, p.avatar_color
                           FROM mentorship_requests m JOIN users o ON o.id = m.${otherCol}
                           LEFT JOIN profiles p ON p.user_id = o.id
                           WHERE m.${col} = ? AND m.status = 'accepted' AND o.status = 'active'`, u.id);
  const pending = all(`SELECT m.*, o.name AS other_name FROM mentorship_requests m JOIN users o ON o.id = m.${otherCol}
                       WHERE m.${col} = ? AND m.status = 'pending' ORDER BY m.created_at DESC`, u.id);
  const resumeOpen = one(`SELECT COUNT(*) n FROM resume_reviews WHERE ${col} = ? AND status = 'requested'`, u.id).n;
  const profile = one('SELECT * FROM profiles WHERE user_id = ?', u.id) || {};
  // Scored against the fields that actually matter for this role, with the
  // single most useful next step named (lib/services.js).
  const completion = svc.profileCompleteness(u);
  const completeness = completion.percent;
  const data = { title: 'Dashboard', upcoming, needsReview, connections, pending, resumeOpen, profile, completeness, completion };
  data.badges = svc.badges(u);
  data.minutesMet = one(`SELECT COALESCE(SUM(duration_min),0) n FROM sessions WHERE ${col} = ? AND status = 'completed'`, u.id).n;
  if (u.role === 'mentee') {
    data.recommended = svc.recommendMentors(u.id, 4);
    const recIds = data.recommended.map(m => m.id);
    const byId = Object.fromEntries((recIds.length ? svc.mentorCards(u.id, `AND u.id IN (${recIds.map(() => '?').join(',')})`, recIds, '') : []).map(c => [c.id, c]));
    data.recommendedCards = data.recommended.map(m => ({ ...byId[m.id], score: m.score, reasons: m.reasons }));
    // "Get Started in …": chip tabs for the student's field first, then other fields that have mentors.
    const fields = all(`SELECT p.industry, COUNT(*) n FROM users u JOIN profiles p ON p.user_id = u.id
                        WHERE u.role = 'mentor' AND u.status = 'active' AND p.industry != '' GROUP BY p.industry ORDER BY n DESC`).map(r => r.industry);
    const ordered = [...new Set([profile.industry, ...fields].filter(f => f && fields.includes(f)))].slice(0, 6);
    data.panels = ordered.map(f => ({ field: f, cards: svc.mentorCards(u.id, 'AND p.industry = ?', [f], 'ORDER BY avg_rating DESC NULLS LAST LIMIT 4') }));
    data.savedCount = one('SELECT COUNT(*) n FROM saved_mentors WHERE mentee_id = ?', u.id).n;
  } else {
    data.stats = svc.mentorStats(u.id);
    data.totalSessions = one(`SELECT COUNT(*) n FROM sessions WHERE mentor_id = ? AND status = 'completed'`, u.id).n;
    data.slots = one('SELECT COUNT(*) n FROM availability WHERE mentor_id = ?', u.id).n;
  }
  // SchoolAI-style discover extras: featured carousel and recently viewed.
  data.featured = u.role === 'mentee'
    ? svc.mentorCards(u.id, '', [], 'ORDER BY avg_rating DESC NULLS LAST, review_count DESC LIMIT 4') : [];
  const recentIds = (req.session.recent || []).slice(0, 6);
  const recentRows = recentIds.length ? all(`SELECT u.id, u.name, u.role, p.job_title, p.company, p.school, p.industry, p.avatar_color
      FROM users u LEFT JOIN profiles p ON p.user_id = u.id WHERE u.status = 'active' AND u.id IN (${recentIds.map(() => '?').join(',')})`, ...recentIds) : [];
  data.recent = recentIds.map(id => recentRows.find(r => r.id === id)).filter(Boolean);
  data.focus = buildFocus(u, data);
  res.render('dashboard', data);
});

// One clear "next step" for the dashboard instead of a wall of cards.
function buildFocus(u, d) {
  const first = (n) => String(n || '').split(' ')[0];
  const person = (id) => one(`SELECT u.id, u.name, p.industry, p.job_title, p.company, p.avatar_color, p.school
                              FROM users u LEFT JOIN profiles p ON p.user_id = u.id WHERE u.id = ?`, id) || {};
  const otherCol = u.role === 'mentor' ? 'mentee_id' : 'mentor_id';
  if (d.needsReview.length) {
    const s = d.needsReview[0], row = one(`SELECT ${otherCol} AS oid FROM sessions WHERE id = ?`, s.id), p = person(row.oid);
    return { eyebrow: 'How did it go?', pre: 'Rate your session with ', em: first(p.name), post: '.', sub: `“${s.topic}”. Your review helps other students find great mentors.`,
      href: `/sessions/${s.id}#review`, cta: 'Leave a review', person: p, badge: 'Review', ask: `Help me write a short review of my session with ${first(p.name)} about "${s.topic}"` };
  }
  if (u.role === 'mentor' && d.pending.length) {
    const r = d.pending[0], p = person(r.mentee_id);
    return { eyebrow: 'New request', pre: '', em: first(p.name), post: ' wants you as a mentor.', sub: (r.message || '').slice(0, 160),
      href: '/requests', cta: 'Review request', person: p, badge: d.pending.length > 1 ? `+${d.pending.length - 1} more` : 'Pending', ask: `Help me write a welcome message to my new mentee ${first(p.name)}` };
  }
  if (d.upcoming.length) {
    const s = d.upcoming[0], row = one(`SELECT ${otherCol} AS oid FROM sessions WHERE id = ?`, s.id), p = person(row.oid);
    return { eyebrow: 'Up next', pre: 'Your session with ', em: first(p.name), post: ' is coming up.', sub: `“${s.topic}” · ${s.duration_min} min ${s.format === 'video' ? 'video call' : 'chat'}`,
      when: s.scheduled_at, href: `/sessions/${s.id}`, cta: 'Open session', person: p, badge: s.format === 'video' ? 'Video call' : 'Chat session', ask: `Help me prepare questions for my session with ${first(p.name)} about "${s.topic}"` };
  }
  if (u.role === 'mentee' && d.connections.length) {
    const p = person(d.connections[0].id);
    return { eyebrow: 'Keep it going', pre: 'Book your next session with ', em: first(p.name), post: '.', sub: `${p.job_title || 'Mentor'}${p.company ? ' at ' + p.company : ''}. Pick a time that works for you both.`,
      href: `/sessions/book/${p.id}`, cta: 'Book a session', person: p, badge: 'Your mentor', ask: `What should I talk about in my next session with ${first(p.name)}?` };
  }
  if (u.role === 'mentee' && d.recommended.length) {
    const m = d.recommended[0], p = person(m.id);
    return { eyebrow: 'Your best match', pre: 'Meet ', em: first(p.name), post: '.', sub: `${p.job_title}${p.company ? ' at ' + p.company : ''}. ${m.reasons.slice(0, 2).join(' · ')}`,
      href: `/users/${p.id}`, cta: `See ${first(p.name)}’s profile`, person: p, badge: `${m.score}% match`, score: m.score, ask: `Draft a mentorship request message to ${p.name}` };
  }
  if (u.role === 'mentor' && !d.slots) {
    return { eyebrow: 'One more step', pre: 'Add your ', em: 'availability', post: ' so students can book you.', sub: 'Set a few weekly time slots. You can change them any time.',
      href: '/availability', cta: 'Set availability', person: { name: u.name, industry: d.profile.industry, avatar_color: u.avatar_color }, badge: 'Setup' };
  }
  return { eyebrow: 'All caught up', pre: 'Nice work. Say hi in the ', em: 'community', post: '.', sub: 'Share advice, ask questions, and meet people in your field.',
    href: '/forums', cta: 'Open forums', person: { name: u.name, industry: d.profile.industry, avatar_color: u.avatar_color }, badge: 'Community' };
}

// ---------- Profiles ----------
router.get('/profile/edit', requireLogin, (req, res) => {
  const profile = one('SELECT * FROM profiles WHERE user_id = ?', req.user.id) || {};
  res.render('profile-edit', { title: 'Edit profile', profile, errors: [], INDUSTRIES: svc.INDUSTRIES });
});

router.post('/profile/edit', requireLogin, (req, res) => {
  const b = req.body;
  const clip = (s, n) => String(s || '').trim().slice(0, n);
  const p = {
    headline: clip(b.headline, 120), bio: clip(b.bio, 1500), education_level: clip(b.education_level, 30),
    school: clip(b.school, 100), industry: clip(b.industry, 60), job_title: clip(b.job_title, 100),
    company: clip(b.company, 100), years_experience: Math.max(0, Math.min(60, parseInt(b.years_experience, 10) || 0)),
    interests: svc.tags(b.interests).slice(0, 12).map(t => t.slice(0, 30)).join(', '),
    career_goals: clip(b.career_goals, 800), location: clip(b.location, 80),
    max_mentees: Math.max(1, Math.min(20, parseInt(b.max_mentees, 10) || 5)),
    accepting: b.accepting ? 1 : 0,
  };
  const name = clip(b.name, 60);
  const errors = [];
  if (name.length < 2) errors.push('Name is required.');
  if (p.industry && !svc.INDUSTRIES.includes(p.industry)) errors.push('Choose a field from the list.');
  const flagged = svc.screenContent(`${name} ${p.headline} ${p.bio} ${p.career_goals}`);
  if (flagged.length) errors.push(`Please revise your profile — it appears to contain content that is not allowed (${flagged.join('; ')}). Contact details must stay on the platform to keep students safe.`);
  if (errors.length) return res.status(400).render('profile-edit', { title: 'Edit profile', profile: { ...p, name }, errors, INDUSTRIES: svc.INDUSTRIES });
  run('UPDATE users SET name = ?, email_notifications = ? WHERE id = ?', name, b.email_notifications ? 1 : 0, req.user.id);
  run(`UPDATE profiles SET headline=?, bio=?, education_level=?, school=?, industry=?, job_title=?, company=?,
         years_experience=?, interests=?, career_goals=?, location=?, max_mentees=?, accepting=? WHERE user_id=?`,
    p.headline, p.bio, p.education_level, p.school, p.industry, p.job_title, p.company, p.years_experience,
    p.interests, p.career_goals, p.location, p.max_mentees, p.accepting, req.user.id);
  req.session.flash = { type: 'success', text: 'Profile saved.' };
  res.redirect(`/users/${req.user.id}`);
});

router.post('/profile/password', requireLogin, (req, res) => {
  const user = one('SELECT password_hash FROM users WHERE id = ?', req.user.id);
  const problems = sec.passwordProblems(req.body.new_password);
  let msg;
  if (!sec.verifyPassword(req.body.current_password || '', user.password_hash)) msg = 'Current password is incorrect.';
  else if (problems.length) msg = `New password needs ${problems.join(', ')}.`;
  else if (req.body.new_password !== req.body.confirm) msg = 'New passwords do not match.';
  if (msg) req.session.flash = { type: 'error', text: msg };
  else {
    run('UPDATE users SET password_hash = ? WHERE id = ?', sec.hashPassword(req.body.new_password), req.user.id);
    req.session.flash = { type: 'success', text: 'Password updated.' };
  }
  res.redirect('/profile/edit');
});

router.get('/users/:id', requireLogin, (req, res) => {
  const person = one(`SELECT u.id, u.name, u.role, u.status, u.created_at, p.* FROM users u
                      LEFT JOIN profiles p ON p.user_id = u.id WHERE u.id = ?`, req.params.id);
  if (!person || person.role === 'admin' || (person.status !== 'active' && req.user.role !== 'admin')) {
    return res.status(404).render('error', { title: 'Profile not found', message: 'That profile does not exist or is unavailable.' });
  }
  const reviews = all(`SELECT r.*, u.name AS reviewer_name, p.avatar_color FROM reviews r
                       JOIN users u ON u.id = r.reviewer_id LEFT JOIN profiles p ON p.user_id = u.id
                       WHERE r.reviewee_id = ? AND r.hidden = 0 ORDER BY r.created_at DESC`, person.id);
  const stats = svc.mentorStats(person.id);
  const availability = all('SELECT * FROM availability WHERE mentor_id = ? ORDER BY weekday, start_time', person.id);
  let relationship = null;
  if (req.user.role === 'mentee' && person.role === 'mentor') {
    relationship = one(`SELECT * FROM mentorship_requests WHERE mentee_id = ? AND mentor_id = ?
                        ORDER BY id DESC LIMIT 1`, req.user.id, person.id);
  } else if (req.user.role === 'mentor' && person.role === 'mentee') {
    relationship = one(`SELECT * FROM mentorship_requests WHERE mentor_id = ? AND mentee_id = ?
                        ORDER BY id DESC LIMIT 1`, req.user.id, person.id);
  }
  const completed = one(`SELECT COUNT(*) n FROM sessions WHERE (mentor_id = ? OR mentee_id = ?) AND status = 'completed'`, person.id, person.id).n;
  if (person.id !== req.user.id) {
    // "Recently viewed" row on the dashboard (kept in the session, newest first).
    req.session.recent = [person.id, ...(req.session.recent || []).filter(id => id !== person.id)].slice(0, 8);
  }
  const saved = req.user.role === 'mentee' && person.role === 'mentor'
    ? !!one('SELECT 1 FROM saved_mentors WHERE mentee_id = ? AND mentor_id = ?', req.user.id, person.id) : false;
  const menteeCount = person.role === 'mentor'
    ? one(`SELECT COUNT(*) n FROM mentorship_requests WHERE mentor_id = ? AND status = 'accepted'`, person.id).n : 0;
  const endorsements = svc.endorsementsFor(person.id, req.user.id);
  // Endorsing is only offered to someone who has actually met this person.
  const canEndorse = person.id !== req.user.id && svc.hasCompletedSessionTogether(req.user.id, person.id);
  res.render('profile', { title: person.name, person, reviews, stats, availability, relationship, completed, saved, menteeCount, endorsements, canEndorse, WEEKDAYS: svc.WEEKDAYS });
});

// Endorse one of the skills on someone's profile. Allowed only after a session
// the two of them actually completed together; the composite primary key on
// endorsements makes a second endorsement of the same skill a no-op.
router.post('/users/:id/endorse', requireLogin, (req, res) => {
  const person = one(`SELECT u.id, u.name, p.interests FROM users u
                      LEFT JOIN profiles p ON p.user_id = u.id
                      WHERE u.id = ? AND u.status = 'active' AND u.role <> 'admin'`, req.params.id);
  const skill = String(req.body.skill || '').trim().slice(0, 60);
  const back = `/users/${req.params.id}#skills`;
  if (!person || !skill) return res.redirect(back);

  if (person.id === req.user.id) {
    req.session.flash = { type: 'error', text: 'You cannot endorse your own skills.' };
    return res.redirect(back);
  }
  if (!svc.hasCompletedSessionTogether(req.user.id, person.id)) {
    req.session.flash = { type: 'error', text: 'You can endorse someone once you have completed a session together.' };
    return res.redirect(back);
  }
  // Only skills the person actually lists can be endorsed, so nobody can add
  // arbitrary text to someone else's profile.
  if (!svc.tags(person.interests).includes(skill.toLowerCase())) return res.redirect(back);

  const existing = one('SELECT 1 FROM endorsements WHERE endorser_id = ? AND endorsee_id = ? AND skill = ?',
    req.user.id, person.id, skill);
  if (existing) {
    run('DELETE FROM endorsements WHERE endorser_id = ? AND endorsee_id = ? AND skill = ?', req.user.id, person.id, skill);
    req.session.flash = { type: 'success', text: `Endorsement for "${skill}" removed.` };
  } else {
    run('INSERT INTO endorsements (endorser_id, endorsee_id, skill) VALUES (?, ?, ?)', req.user.id, person.id, skill);
    svc.notify(person.id, `${req.user.name} endorsed you for ${skill}.`, `/users/${person.id}#skills`, 'You were endorsed');
    req.session.flash = { type: 'success', text: `You endorsed ${person.name.split(' ')[0]} for "${skill}".` };
  }
  res.redirect(back);
});

// ---------- Mentor availability ----------
router.get('/availability', requireRole('mentor'), (req, res) => {
  const slots = all('SELECT * FROM availability WHERE mentor_id = ? ORDER BY weekday, start_time', req.user.id);
  res.render('availability', { title: 'My availability', slots, WEEKDAYS: svc.WEEKDAYS });
});

router.post('/availability', requireRole('mentor'), (req, res) => {
  const wd = parseInt(req.body.weekday, 10);
  const { start_time: s, end_time: e } = req.body;
  const valid = /^\d{2}:\d{2}$/;
  let err = null;
  if (!(wd >= 0 && wd <= 6) || !valid.test(s || '') || !valid.test(e || '')) err = 'Choose a day, start time and end time.';
  else if (s >= e) err = 'End time must be after start time.';
  else if (one(`SELECT id FROM availability WHERE mentor_id = ? AND weekday = ? AND start_time < ? AND ? < end_time`, req.user.id, wd, e, s)) err = 'That block overlaps one you already have.';
  else if (one('SELECT COUNT(*) n FROM availability WHERE mentor_id = ?', req.user.id).n >= 21) err = 'You can have up to 21 weekly blocks.';
  if (err) req.session.flash = { type: 'error', text: err };
  else {
    run('INSERT INTO availability (mentor_id, weekday, start_time, end_time) VALUES (?, ?, ?, ?)', req.user.id, wd, s, e);
    req.session.flash = { type: 'success', text: `Added ${svc.WEEKDAYS[wd]} availability.` };
  }
  res.redirect('/availability');
});

router.post('/availability/:id/delete', requireRole('mentor'), (req, res) => {
  run('DELETE FROM availability WHERE id = ? AND mentor_id = ?', req.params.id, req.user.id);
  req.session.flash = { type: 'success', text: 'Availability block removed.' };
  res.redirect('/availability');
});

// ---------- Notifications ----------
router.get('/notifications', requireLogin, (req, res) => {
  const items = all('SELECT * FROM notifications WHERE user_id = ? ORDER BY id DESC LIMIT 50', req.user.id);
  run('UPDATE notifications SET is_read = 1 WHERE user_id = ?', req.user.id);
  res.locals.unreadCount = 0;
  res.render('notifications', { title: 'Notifications', items });
});

// ---------- Reporting inappropriate activity ----------
const REPORT_REASONS = ['Harassment or bullying', 'Inappropriate or offensive content', 'Asking for personal contact info',
  'Spam or scam', 'Unprofessional behavior', 'Fake profile', 'Other'];

router.get('/report', requireLogin, (req, res) => {
  const { type, id } = req.query;
  res.render('report', { title: 'Report a concern', type, id, REPORT_REASONS });
});

router.post('/report', requireLogin, (req, res) => {
  const types = ['user', 'review', 'forum_post', 'forum_reply', 'message', 'question', 'answer'];
  const { target_type: type, reason } = req.body;
  const id = parseInt(req.body.target_id, 10);
  if (!types.includes(type) || !id || !REPORT_REASONS.includes(reason)) {
    req.session.flash = { type: 'error', text: 'Please choose a reason for your report.' };
    return res.redirect('back');
  }
  run('INSERT INTO reports (reporter_id, target_type, target_id, reason, details) VALUES (?, ?, ?, ?, ?)',
    req.user.id, type, id, reason, String(req.body.details || '').slice(0, 1000));
  for (const admin of all(`SELECT id FROM users WHERE role = 'admin' AND status = 'active'`)) {
    run('INSERT INTO notifications (user_id, message, link) VALUES (?, ?, ?)', admin.id, `New report: ${reason}`, '/admin/reports');
  }
  req.session.flash = { type: 'success', text: 'Thank you. Our moderators will review your report within 24 hours.' };
  res.redirect('/dashboard');
});

module.exports = router;
