// Session booking, session room (video link + live chat), cancellation, and reviews.
const router = require('express').Router();
const { one, all, run } = require('../db');
const { requireLogin, requireRole } = require('../lib/security');
const svc = require('../lib/services');

const pad = (n) => String(n).padStart(2, '0');
const isConnected = (menteeId, mentorId) =>
  !!one(`SELECT 1 FROM mentorship_requests WHERE mentee_id = ? AND mentor_id = ? AND status = 'accepted'`, menteeId, mentorId);

function loadSession(req) {
  return one(`SELECT s.*, a.name AS mentor_name, b.name AS mentee_name,
                pa.avatar_color AS mentor_color, pb.avatar_color AS mentee_color
              FROM sessions s JOIN users a ON a.id = s.mentor_id JOIN users b ON b.id = s.mentee_id
              LEFT JOIN profiles pa ON pa.user_id = a.id LEFT JOIN profiles pb ON pb.user_id = b.id
              WHERE s.id = ? AND (s.mentor_id = ? OR s.mentee_id = ?)`, req.params.id, req.user.id, req.user.id);
}

// Open 30-minute start times over the next 3 weeks, grouped by day.
function openSlots(mentorId, menteeId) {
  const blocks = all('SELECT * FROM availability WHERE mentor_id = ?', mentorId);
  const days = [];
  for (let i = 0; i < 21 && days.length < 8; i++) {
    const d = new Date(); d.setDate(d.getDate() + i);
    const date = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    const times = [];
    for (const b of blocks.filter(b => b.weekday === d.getDay())) {
      let [h, m] = b.start_time.split(':').map(Number);
      const [eh, em] = b.end_time.split(':').map(Number);
      for (let t = h * 60 + m; t + 30 <= eh * 60 + em; t += 30) {
        const time = `${pad(Math.floor(t / 60))}:${pad(t % 60)}`;
        if (!svc.validateBooking({ mentorId, menteeId, date, time, duration: 30 })) times.push(time);
      }
    }
    if (times.length) days.push({ date, times: times.sort() });
  }
  return days;
}

router.get('/sessions', requireLogin, (req, res) => {
  if (req.user.role === 'admin') return res.redirect('/admin');
  svc.refreshSessionStatuses();
  const col = req.user.role === 'mentor' ? 'mentor_id' : 'mentee_id';
  const other = req.user.role === 'mentor' ? 'mentee_id' : 'mentor_id';
  const rows = all(`SELECT s.*, o.name AS other_name, p.avatar_color,
                      EXISTS (SELECT 1 FROM reviews r WHERE r.session_id = s.id AND r.reviewer_id = ?) AS reviewed
                    FROM sessions s JOIN users o ON o.id = s.${other} LEFT JOIN profiles p ON p.user_id = o.id
                    WHERE s.${col} = ? ORDER BY s.scheduled_at DESC`, req.user.id, req.user.id);
  const upcoming = rows.filter(r => r.status === 'scheduled').reverse();
  const past = rows.filter(r => r.status !== 'scheduled');
  res.render('sessions/list', { title: 'My sessions', upcoming, past });
});

router.get('/sessions/book/:mentorId', requireRole('mentee'), (req, res) => {
  const mentor = one(`SELECT u.id, u.name, p.avatar_color, p.job_title, p.company FROM users u JOIN profiles p ON p.user_id = u.id
                      WHERE u.id = ? AND u.role = 'mentor' AND u.status = 'active'`, req.params.mentorId);
  if (!mentor) return res.status(404).render('error', { title: 'Not found', message: 'Mentor not found.' });
  if (!isConnected(req.user.id, mentor.id)) {
    req.session.flash = { type: 'info', text: `Send ${mentor.name} a mentorship request first. Once they accept, you can book sessions.` };
    return res.redirect(`/users/${mentor.id}`);
  }
  const availability = all('SELECT * FROM availability WHERE mentor_id = ? ORDER BY weekday, start_time', mentor.id);
  res.render('sessions/book', { title: `Book with ${mentor.name}`, mentor, availability, slots: openSlots(mentor.id, req.user.id),
    WEEKDAYS: svc.WEEKDAYS, form: { duration: 30, format: 'video' }, error: null });
});

router.post('/sessions/book/:mentorId', requireRole('mentee'), (req, res) => {
  const mentor = one(`SELECT u.id, u.name, p.avatar_color, p.job_title, p.company FROM users u JOIN profiles p ON p.user_id = u.id
                      WHERE u.id = ? AND u.role = 'mentor' AND u.status = 'active'`, req.params.mentorId);
  if (!mentor || !isConnected(req.user.id, mentor.id)) return res.redirect('/mentors');
  const form = { date: req.body.date, time: req.body.time, duration: parseInt(req.body.duration, 10),
    format: req.body.format, topic: String(req.body.topic || '').trim().slice(0, 150) };
  let error = null;
  if (!['video', 'chat'].includes(form.format)) error = 'Choose video or chat.';
  else if (form.topic.length < 5) error = 'Tell your mentor what you would like to talk about.';
  else if (svc.screenContent(form.topic).length) error = 'Your topic contains content that is not allowed.';
  else if (one(`SELECT COUNT(*) n FROM sessions WHERE mentee_id = ? AND mentor_id = ? AND status = 'scheduled'`, req.user.id, mentor.id).n >= 3) error = 'You can have up to 3 upcoming sessions with the same mentor.';
  else error = svc.validateBooking({ mentorId: mentor.id, menteeId: req.user.id, date: form.date, time: form.time, duration: form.duration });
  if (error) {
    const availability = all('SELECT * FROM availability WHERE mentor_id = ? ORDER BY weekday, start_time', mentor.id);
    return res.status(400).render('sessions/book', { title: `Book with ${mentor.name}`, mentor, availability,
      slots: openSlots(mentor.id, req.user.id), WEEKDAYS: svc.WEEKDAYS, form, error });
  }
  const when = `${form.date} ${form.time}`;
  const id = run(`INSERT INTO sessions (mentor_id, mentee_id, scheduled_at, duration_min, format, topic, meeting_link)
                  VALUES (?, ?, ?, ?, ?, ?, ?)`, mentor.id, req.user.id, when, form.duration, form.format, form.topic,
    form.format === 'video' ? svc.meetingLink() : null).lastInsertRowid;
  svc.notify(mentor.id, `${req.user.name} booked a ${form.duration}-minute ${form.format} session: "${form.topic}".`, `/sessions/${id}`, 'New session booked');
  svc.notify(req.user.id, `Your session with ${mentor.name} is confirmed.`, `/sessions/${id}`, 'Session confirmed');
  req.session.flash = { type: 'success', text: 'Session booked! Both of you have been notified.' };
  res.redirect(`/sessions/${id}`);
});

router.get('/sessions/:id', requireLogin, (req, res) => {
  svc.refreshSessionStatuses();
  const s = loadSession(req);
  if (!s) return res.status(404).render('error', { title: 'Not found', message: 'Session not found.' });
  const messages = all(`SELECT m.*, u.name AS sender_name FROM session_messages m JOIN users u ON u.id = m.sender_id
                        WHERE m.session_id = ? AND m.hidden = 0 ORDER BY m.id`, s.id);
  const myReview = one('SELECT * FROM reviews WHERE session_id = ? AND reviewer_id = ?', s.id, req.user.id);
  const theirReview = one('SELECT * FROM reviews WHERE session_id = ? AND reviewer_id != ? AND hidden = 0', s.id, req.user.id);
  const start = new Date(s.scheduled_at.replace(' ', 'T'));
  const minutesUntil = Math.round((start - new Date()) / 60000);
  const series = all(`SELECT id, topic, duration_min, status, scheduled_at FROM sessions
                      WHERE mentor_id = ? AND mentee_id = ? ORDER BY scheduled_at`, s.mentor_id, s.mentee_id);
  const mentorInfo = one(`SELECT p.job_title, p.company, p.industry,
                            (SELECT ROUND(AVG(rating),1) FROM reviews WHERE reviewee_id = ? AND hidden = 0) AS avg
                          FROM profiles p WHERE p.user_id = ?`, s.mentor_id, s.mentor_id) || {};
  const saved = !!one('SELECT 1 FROM saved_mentors WHERE mentee_id = ? AND mentor_id = ?', req.user.id, s.mentor_id);
  res.render('sessions/show', { title: s.topic, s, messages, myReview, theirReview, minutesUntil, series, mentorInfo, saved,
    isMentor: s.mentor_id === req.user.id, otherName: s.mentor_id === req.user.id ? s.mentee_name : s.mentor_name });
});

// Chat messages (works for chat sessions and as a side-channel for video sessions)
router.post('/sessions/:id/messages', requireLogin, (req, res) => {
  const s = loadSession(req);
  const body = String(req.body.body || '').trim().slice(0, 1000);
  const wantsJson = req.get('accept') === 'application/json';
  if (!s || s.status === 'cancelled' || !body) {
    return wantsJson ? res.status(400).json({ error: 'Message could not be sent.' }) : res.redirect(`/sessions/${req.params.id}`);
  }
  const id = Number(run('INSERT INTO session_messages (session_id, sender_id, body) VALUES (?, ?, ?)', s.id, req.user.id, body).lastInsertRowid);
  const flags = svc.autoFlag('message', id, body);
  if (wantsJson) return res.json({ ok: true, warning: flags.length ? 'Your message was flagged for moderator review.' : null });
  res.redirect(`/sessions/${s.id}#chat`);
});

// Polled by the chat window every few seconds for new messages.
router.get('/sessions/:id/messages.json', requireLogin, (req, res) => {
  const s = loadSession(req);
  if (!s) return res.status(404).json({ error: 'Not found' });
  const after = parseInt(req.query.after, 10) || 0;
  const rows = all(`SELECT m.id, m.body, m.created_at, m.sender_id, u.name AS sender_name FROM session_messages m
                    JOIN users u ON u.id = m.sender_id WHERE m.session_id = ? AND m.id > ? AND m.hidden = 0 ORDER BY m.id`, s.id, after);
  res.json({ me: req.user.id, messages: rows });
});

router.post('/sessions/:id/cancel', requireLogin, (req, res) => {
  const s = loadSession(req);
  if (s && s.status === 'scheduled') {
    const reason = String(req.body.reason || '').trim().slice(0, 200) || 'No reason given';
    run(`UPDATE sessions SET status = 'cancelled', cancel_reason = ? WHERE id = ?`, reason, s.id);
    const otherId = s.mentor_id === req.user.id ? s.mentee_id : s.mentor_id;
    svc.notify(otherId, `${req.user.name} cancelled your session "${s.topic}". Reason: ${reason}`, `/sessions/${s.id}`, 'Session cancelled');
    req.session.flash = { type: 'success', text: 'Session cancelled. The other person has been notified.' };
  }
  res.redirect(`/sessions/${req.params.id}`);
});

router.post('/sessions/:id/complete', requireLogin, (req, res) => {
  const s = loadSession(req);
  if (s && s.status === 'scheduled' && new Date(s.scheduled_at.replace(' ', 'T')) <= new Date()) {
    run(`UPDATE sessions SET status = 'completed' WHERE id = ?`, s.id);
    req.session.flash = { type: 'success', text: 'Session marked complete. Leave a review below!' };
  }
  res.redirect(`/sessions/${req.params.id}#review`);
});

router.post('/sessions/:id/review', requireLogin, (req, res) => {
  const s = loadSession(req);
  const rating = parseInt(req.body.rating, 10);
  const comment = String(req.body.comment || '').trim().slice(0, 1000);
  const back = `/sessions/${req.params.id}#review`;
  const fail = (text) => { req.session.flash = { type: 'error', text }; res.redirect(back); };
  if (!s) return res.redirect('/sessions');
  if (s.status !== 'completed') return fail('You can review a session after it has happened.');
  if (!(rating >= 1 && rating <= 5)) return fail('Choose a rating from 1 to 5 stars.');
  if (comment.length < 10) return fail('Write at least a sentence about your session.');
  if (one('SELECT id FROM reviews WHERE session_id = ? AND reviewer_id = ?', s.id, req.user.id)) return fail('You already reviewed this session.');
  const revieweeId = s.mentor_id === req.user.id ? s.mentee_id : s.mentor_id;
  const id = Number(run('INSERT INTO reviews (session_id, reviewer_id, reviewee_id, rating, comment) VALUES (?, ?, ?, ?, ?)',
    s.id, req.user.id, revieweeId, rating, comment).lastInsertRowid);
  const flags = svc.autoFlag('review', id, comment);
  if (rating <= 2) {
    // Low ratings are surfaced to moderators so they can follow up.
    run(`INSERT INTO reports (reporter_id, target_type, target_id, reason, details) VALUES (NULL, 'review', ?, 'Low rating', ?)`,
      id, `${rating}-star review left after session #${s.id}. Moderator follow-up recommended.`);
  }
  svc.notify(revieweeId, `${req.user.name} left you a ${rating}-star review.`, `/users/${revieweeId}`, 'You received a new review');
  req.session.flash = { type: 'success', text: flags.length ? 'Thanks! Your review was submitted and will be checked by a moderator.' : 'Thanks for your review!' };
  res.redirect(back);
});

module.exports = router;
