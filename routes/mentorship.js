// Browsing mentors, mentorship requests, and resume review requests.
const router = require('express').Router();
const { one, all, run } = require('../db');
const { requireLogin, requireRole } = require('../lib/security');
const svc = require('../lib/services');
const { encryptField, decryptField } = require('../lib/field-crypto');

// ---------- Browse & search mentors ----------
router.get('/mentors', requireLogin, (req, res) => {
  const f = {
    q: String(req.query.q || '').trim().slice(0, 80),
    industry: svc.INDUSTRIES.includes(req.query.industry) ? req.query.industry : '',
    min_rating: [3, 4, 4.5].includes(Number(req.query.min_rating)) ? Number(req.query.min_rating) : 0,
    sort: ['rating', 'experience', 'name', 'reviews'].includes(req.query.sort) ? req.query.sort : 'rating',
    accepting: req.query.accepting === '1',
  };
  const where = [`u.role = 'mentor'`, `u.status = 'active'`];
  const params = [];
  if (f.q) {
    where.push(`(u.name LIKE ? OR p.job_title LIKE ? OR p.company LIKE ? OR p.interests LIKE ? OR p.headline LIKE ? OR p.bio LIKE ?)`);
    const like = `%${f.q}%`; params.push(like, like, like, like, like, like);
  }
  if (f.industry) { where.push('p.industry = ?'); params.push(f.industry); }
  if (f.accepting) where.push('p.accepting = 1');
  const order = { rating: 'avg_rating DESC NULLS LAST, review_count DESC', experience: 'years_experience DESC',
    name: 'u.name ASC', reviews: 'review_count DESC' }[f.sort];
  let mentors = svc.mentorCards(req.user.id, where.slice(2).map(w => 'AND ' + w).join(' '), params, 'ORDER BY ' + order);
  if (f.min_rating) mentors = mentors.filter(m => (m.avg_rating || 0) >= f.min_rating);
  let recommended = [];
  if (req.user.role === 'mentee' && !f.q && !f.industry) {
    const recs = svc.recommendMentors(req.user.id, 4);
    const byId = Object.fromEntries(mentors.map(m => [m.id, m]));
    recommended = recs.filter(r => byId[r.id]).map(r => ({ ...byId[r.id], score: r.score, reasons: r.reasons }));
  }
  res.render('mentors', { title: 'Find a mentor', mentors, f, recommended, INDUSTRIES: svc.INDUSTRIES });
});

// ---------- Mentorship requests ----------
router.post('/mentors/:id/request', requireRole('mentee'), (req, res) => {
  const mentor = one(`SELECT u.id, u.name, p.accepting, p.max_mentees FROM users u JOIN profiles p ON p.user_id = u.id
                      WHERE u.id = ? AND u.role = 'mentor' AND u.status = 'active'`, req.params.id);
  const message = String(req.body.message || '').trim();
  const back = `/users/${req.params.id}`;
  const fail = (text) => { req.session.flash = { type: 'error', text }; res.redirect(back); };
  if (!mentor) return fail('Mentor not found.');
  if (!mentor.accepting) return fail(`${mentor.name} is not accepting new mentees right now.`);
  if (message.length < 20 || message.length > 800) return fail('Write a short introduction (20–800 characters) so your mentor knows how to help.');
  const existing = one(`SELECT status FROM mentorship_requests WHERE mentee_id = ? AND mentor_id = ? AND status IN ('pending','accepted')`, req.user.id, mentor.id);
  if (existing) return fail(existing.status === 'pending' ? 'You already have a pending request with this mentor.' : 'You are already connected with this mentor.');
  const pendingCount = one(`SELECT COUNT(*) n FROM mentorship_requests WHERE mentee_id = ? AND status = 'pending'`, req.user.id).n;
  if (pendingCount >= 5) return fail('You can have up to 5 pending requests at a time. Wait for a response or withdraw one.');
  const flags = svc.screenContent(message);
  if (flags.length) return fail(`Your message could not be sent: ${flags.join('; ')}. Keep conversations on MentorshipMatch.`);
  run('INSERT INTO mentorship_requests (mentee_id, mentor_id, message) VALUES (?, ?, ?)', req.user.id, mentor.id, message);
  svc.notify(mentor.id, `${req.user.name} requested you as a mentor.`, '/requests', 'New mentorship request');
  req.session.flash = { type: 'success', text: `Request sent to ${mentor.name}. You'll be notified when they respond.` };
  res.redirect(back);
});

router.get('/requests', requireLogin, (req, res) => {
  if (req.user.role === 'admin') return res.redirect('/admin');
  const isMentor = req.user.role === 'mentor';
  const col = isMentor ? 'mentor_id' : 'mentee_id';
  const other = isMentor ? 'mentee_id' : 'mentor_id';
  const rows = all(`SELECT m.*, o.id AS other_id, o.name AS other_name, p.avatar_color, p.headline, p.school,
                      p.education_level, p.job_title, p.company
                    FROM mentorship_requests m JOIN users o ON o.id = m.${other}
                    LEFT JOIN profiles p ON p.user_id = o.id
                    WHERE m.${col} = ? ORDER BY CASE m.status WHEN 'pending' THEN 0 WHEN 'accepted' THEN 1 ELSE 2 END, m.created_at DESC`, req.user.id);
  res.render('requests', { title: isMentor ? 'Mentee requests' : 'My mentors', rows, isMentor });
});

router.post('/requests/:id/respond', requireRole('mentor'), (req, res) => {
  const r = one(`SELECT m.*, u.name AS mentee_name FROM mentorship_requests m JOIN users u ON u.id = m.mentee_id
                 WHERE m.id = ? AND m.mentor_id = ? AND m.status = 'pending'`, req.params.id, req.user.id);
  if (!r) { req.session.flash = { type: 'error', text: 'Request not found or already answered.' }; return res.redirect('/requests'); }
  const accept = req.body.decision === 'accept';
  if (accept) {
    const p = one('SELECT max_mentees FROM profiles WHERE user_id = ?', req.user.id);
    const active = one(`SELECT COUNT(*) n FROM mentorship_requests WHERE mentor_id = ? AND status = 'accepted'`, req.user.id).n;
    if (active >= (p.max_mentees || 5)) {
      req.session.flash = { type: 'error', text: `You've reached your limit of ${p.max_mentees} mentees. Raise it in your profile or end a mentorship first.` };
      return res.redirect('/requests');
    }
  }
  run(`UPDATE mentorship_requests SET status = ?, responded_at = datetime('now','localtime') WHERE id = ?`, accept ? 'accepted' : 'declined', r.id);
  svc.notify(r.mentee_id, accept
    ? `${req.user.name} accepted your mentorship request! You can now book a session.`
    : `${req.user.name} isn't able to take on new mentees right now. Try one of your recommended mentors.`,
    accept ? `/sessions/book/${req.user.id}` : '/mentors', accept ? 'Your mentorship request was accepted' : 'Update on your mentorship request');
  req.session.flash = { type: 'success', text: accept ? `You are now mentoring ${r.mentee_name}.` : 'Request declined.' };
  res.redirect('/requests');
});

// Mentee withdraws a pending request, or either side ends an active mentorship.
router.post('/requests/:id/close', requireLogin, (req, res) => {
  const r = one(`SELECT * FROM mentorship_requests WHERE id = ? AND (mentee_id = ? OR mentor_id = ?) AND status IN ('pending','accepted')`,
    req.params.id, req.user.id, req.user.id);
  if (r) {
    if (r.status === 'pending' && r.mentee_id === req.user.id) {
      run('DELETE FROM mentorship_requests WHERE id = ?', r.id);
      req.session.flash = { type: 'success', text: 'Request withdrawn.' };
    } else if (r.status === 'accepted') {
      run(`UPDATE mentorship_requests SET status = 'ended' WHERE id = ?`, r.id);
      run(`UPDATE sessions SET status = 'cancelled', cancel_reason = 'Mentorship ended'
           WHERE mentor_id = ? AND mentee_id = ? AND status = 'scheduled'`, r.mentor_id, r.mentee_id);
      const otherId = r.mentor_id === req.user.id ? r.mentee_id : r.mentor_id;
      svc.notify(otherId, `${req.user.name} ended your mentorship. Upcoming sessions were cancelled.`, '/requests', 'Mentorship ended');
      req.session.flash = { type: 'success', text: 'Mentorship ended.' };
    }
  }
  res.redirect('/requests');
});

// ---------- Resume review requests ----------
router.get('/resume', requireLogin, (req, res) => {
  if (req.user.role === 'admin') return res.redirect('/admin');
  const isMentor = req.user.role === 'mentor';
  const rows = all(`SELECT rr.*, o.name AS other_name FROM resume_reviews rr
                    JOIN users o ON o.id = rr.${isMentor ? 'mentee_id' : 'mentor_id'}
                    WHERE rr.${isMentor ? 'mentor_id' : 'mentee_id'} = ?
                    ORDER BY CASE rr.status WHEN 'requested' THEN 0 ELSE 1 END, rr.created_at DESC`, req.user.id);
  res.render('resume/list', { title: 'Resume reviews', rows, isMentor });
});

router.get('/resume/new', requireRole('mentee'), (req, res) => {
  const mentors = all(`SELECT u.id, u.name FROM mentorship_requests m JOIN users u ON u.id = m.mentor_id
                       WHERE m.mentee_id = ? AND m.status = 'accepted' AND u.status = 'active'`, req.user.id);
  if (!mentors.length) {
    req.session.flash = { type: 'info', text: 'Connect with a mentor first — then you can ask them to review your resume.' };
    return res.redirect('/mentors');
  }
  res.render('resume/new', { title: 'Request a resume review', mentors, selected: Number(req.query.mentor) || null, form: {}, error: null });
});

router.post('/resume', requireRole('mentee'), (req, res) => {
  const mentors = all(`SELECT u.id, u.name FROM mentorship_requests m JOIN users u ON u.id = m.mentor_id
                       WHERE m.mentee_id = ? AND m.status = 'accepted'`, req.user.id);
  const mentorId = Number(req.body.mentor_id);
  const form = { target_role: String(req.body.target_role || '').trim().slice(0, 100),
    resume_text: String(req.body.resume_text || '').trim().slice(0, 8000),
    questions: String(req.body.questions || '').trim().slice(0, 600) };
  let error = null;
  if (!mentors.some(m => m.id === mentorId)) error = 'Choose one of your mentors.';
  else if (form.target_role.length < 3) error = 'What role or program is this resume for?';
  else if (form.resume_text.length < 100) error = 'Paste your full resume (at least 100 characters).';
  else if (one(`SELECT id FROM resume_reviews WHERE mentee_id = ? AND mentor_id = ? AND status = 'requested'`, req.user.id, mentorId)) error = 'You already have an open resume review with this mentor.';
  if (error) return res.status(400).render('resume/new', { title: 'Request a resume review', mentors, selected: mentorId, form, error });
  // The resume is the most identifying document a student gives us, so it is
  // encrypted before it reaches the database (lib/field-crypto.js).
  const id = run('INSERT INTO resume_reviews (mentee_id, mentor_id, target_role, resume_text, questions) VALUES (?, ?, ?, ?, ?)',
    req.user.id, mentorId, form.target_role, encryptField(form.resume_text), form.questions).lastInsertRowid;
  svc.notify(mentorId, `${req.user.name} requested a resume review for "${form.target_role}".`, `/resume/${id}`, 'New resume review request');
  req.session.flash = { type: 'success', text: 'Resume sent for review.' };
  res.redirect(`/resume/${id}`);
});

router.get('/resume/:id', requireLogin, (req, res) => {
  const rr = one(`SELECT rr.*, a.name AS mentee_name, b.name AS mentor_name FROM resume_reviews rr
                  JOIN users a ON a.id = rr.mentee_id JOIN users b ON b.id = rr.mentor_id
                  WHERE rr.id = ? AND (rr.mentee_id = ? OR rr.mentor_id = ?)`, req.params.id, req.user.id, req.user.id);
  if (!rr) return res.status(404).render('error', { title: 'Not found', message: 'Resume review not found.' });
  rr.resume_text = decryptField(rr.resume_text);
  res.render('resume/show', { title: `Resume review — ${rr.target_role}`, rr });
});

router.post('/resume/:id/feedback', requireRole('mentor'), (req, res) => {
  const rr = one(`SELECT * FROM resume_reviews WHERE id = ? AND mentor_id = ? AND status = 'requested'`, req.params.id, req.user.id);
  if (!rr) return res.redirect('/resume');
  if (req.body.decision === 'decline') {
    run(`UPDATE resume_reviews SET status = 'declined', completed_at = datetime('now','localtime') WHERE id = ?`, rr.id);
    svc.notify(rr.mentee_id, `${req.user.name} couldn't review your resume right now.`, `/resume/${rr.id}`, 'Resume review update');
    return res.redirect('/resume');
  }
  const feedback = String(req.body.feedback || '').trim().slice(0, 4000);
  const score = parseInt(req.body.score, 10);
  if (feedback.length < 30 || !(score >= 1 && score <= 5)) {
    req.session.flash = { type: 'error', text: 'Give a readiness score and at least a few sentences of feedback.' };
    return res.redirect(`/resume/${rr.id}`);
  }
  run(`UPDATE resume_reviews SET status = 'completed', feedback = ?, score = ?, completed_at = datetime('now','localtime') WHERE id = ?`, feedback, score, rr.id);
  svc.notify(rr.mentee_id, `${req.user.name} finished reviewing your resume.`, `/resume/${rr.id}`, 'Your resume review is ready');
  req.session.flash = { type: 'success', text: 'Feedback sent.' };
  res.redirect(`/resume/${rr.id}`);
});

module.exports = router;
