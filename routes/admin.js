// Admin panel: platform overview, user management, moderation queue, email log, audit log.
const router = require('express').Router();
const { one, all, run } = require('../db');
const { requireRole } = require('../lib/security');
const svc = require('../lib/services');

router.use(requireRole('admin'));

const audit = (req, action, details) =>
  run('INSERT INTO audit_log (admin_id, action, details) VALUES (?, ?, ?)', req.user.id, action, details);

router.get('/', (req, res) => {
  svc.refreshSessionStatuses();
  const count = (sql) => one(sql).n;
  const stats = {
    users: count(`SELECT COUNT(*) n FROM users WHERE role != 'admin'`),
    mentors: count(`SELECT COUNT(*) n FROM users WHERE role = 'mentor'`),
    mentees: count(`SELECT COUNT(*) n FROM users WHERE role = 'mentee'`),
    suspended: count(`SELECT COUNT(*) n FROM users WHERE status = 'suspended'`),
    openReports: count(`SELECT COUNT(*) n FROM reports WHERE status = 'open'`),
    upcoming: count(`SELECT COUNT(*) n FROM sessions WHERE status = 'scheduled'`),
    completed: count(`SELECT COUNT(*) n FROM sessions WHERE status = 'completed'`),
    activePairs: count(`SELECT COUNT(*) n FROM mentorship_requests WHERE status = 'accepted'`),
    pendingRequests: count(`SELECT COUNT(*) n FROM mentorship_requests WHERE status = 'pending'`),
    avgRating: one(`SELECT ROUND(AVG(rating),2) r FROM reviews WHERE hidden = 0`).r || 0,
    posts: count(`SELECT COUNT(*) n FROM forum_posts`),
    emails: count(`SELECT COUNT(*) n FROM email_outbox`),
  };
  // Sessions per week for the last 8 weeks (bar chart)
  const weekly = [];
  for (let w = 7; w >= 0; w--) {
    const r = one(`SELECT COUNT(*) n FROM sessions WHERE status != 'cancelled'
                   AND date(scheduled_at) > date('now','localtime', ?) AND date(scheduled_at) <= date('now','localtime', ?)`,
      `-${(w + 1) * 7} days`, `-${w * 7} days`);
    weekly.push({ label: w === 0 ? 'This wk' : `${w}w ago`, n: r.n });
  }
  const byIndustry = all(`SELECT p.industry, COUNT(*) n FROM users u JOIN profiles p ON p.user_id = u.id
                          WHERE u.role != 'admin' AND p.industry != '' GROUP BY p.industry ORDER BY n DESC`);
  const recentUsers = all(`SELECT id, name, email, role, created_at FROM users WHERE role != 'admin' ORDER BY id DESC LIMIT 5`);
  res.render('admin/index', { title: 'Admin overview', stats, weekly, byIndustry, recentUsers });
});

// ---------- Users ----------
router.get('/users', (req, res) => {
  const q = String(req.query.q || '').trim();
  const role = ['mentee', 'mentor', 'admin'].includes(req.query.role) ? req.query.role : '';
  const status = ['active', 'suspended'].includes(req.query.status) ? req.query.status : '';
  const where = ['1=1']; const params = [];
  if (q) { where.push('(u.name LIKE ? OR u.email LIKE ?)'); params.push(`%${q}%`, `%${q}%`); }
  if (role) { where.push('u.role = ?'); params.push(role); }
  if (status) { where.push('u.status = ?'); params.push(status); }
  const users = all(`SELECT u.*, p.industry,
                       (SELECT COUNT(*) FROM reports r WHERE r.target_type = 'user' AND r.target_id = u.id) AS report_count,
                       (SELECT COUNT(*) FROM sessions s WHERE s.mentor_id = u.id OR s.mentee_id = u.id) AS session_count
                     FROM users u LEFT JOIN profiles p ON p.user_id = u.id
                     WHERE ${where.join(' AND ')} ORDER BY u.created_at DESC`, ...params);
  res.render('admin/users', { title: 'Manage users', users, q, role, status });
});

router.post('/users/:id/status', (req, res) => {
  const u = one('SELECT * FROM users WHERE id = ?', req.params.id);
  const status = req.body.status === 'suspended' ? 'suspended' : 'active';
  if (!u || u.id === req.user.id) {
    req.session.flash = { type: 'error', text: 'You cannot change your own account status.' };
    return res.redirect('/admin/users');
  }
  run('UPDATE users SET status = ? WHERE id = ?', status, u.id);
  if (status === 'suspended') {
    // Cancel their upcoming sessions and log them out everywhere.
    const affected = all(`SELECT * FROM sessions WHERE status = 'scheduled' AND (mentor_id = ? OR mentee_id = ?)`, u.id, u.id);
    for (const s of affected) {
      run(`UPDATE sessions SET status = 'cancelled', cancel_reason = 'Cancelled by MentorshipMatch staff' WHERE id = ?`, s.id);
      svc.notify(s.mentor_id === u.id ? s.mentee_id : s.mentor_id, `Your session "${s.topic}" was cancelled by MentorshipMatch staff.`, '/sessions', 'Session cancelled');
    }
    run(`DELETE FROM web_sessions WHERE data LIKE ?`, `%"userId":${u.id}}%`);
    run(`DELETE FROM web_sessions WHERE data LIKE ?`, `%"userId":${u.id},%`);
  }
  audit(req, status === 'suspended' ? 'Suspended user' : 'Reactivated user', `${u.name} (#${u.id}) ${req.body.note ? '— ' + String(req.body.note).slice(0, 200) : ''}`);
  req.session.flash = { type: 'success', text: `${u.name} is now ${status}.` };
  res.redirect(req.body.redirect === 'reports' ? '/admin/reports' : '/admin/users');
});

router.post('/users/:id/role', (req, res) => {
  const u = one('SELECT * FROM users WHERE id = ?', req.params.id);
  const role = req.body.role;
  if (!u || u.id === req.user.id || !['mentee', 'mentor', 'admin'].includes(role)) return res.redirect('/admin/users');
  run('UPDATE users SET role = ? WHERE id = ?', role, u.id);
  audit(req, 'Changed role', `${u.name} (#${u.id}): ${u.role} → ${role}`);
  req.session.flash = { type: 'success', text: `${u.name} is now a ${role}.` };
  res.redirect('/admin/users');
});

router.post('/users/:id/delete', (req, res) => {
  const u = one('SELECT * FROM users WHERE id = ?', req.params.id);
  if (!u || u.id === req.user.id) return res.redirect('/admin/users');
  if (req.body.confirm_email !== u.email) {
    req.session.flash = { type: 'error', text: 'Type the user\'s email exactly to confirm deletion.' };
    return res.redirect('/admin/users');
  }
  run('DELETE FROM users WHERE id = ?', u.id);
  audit(req, 'Deleted user', `${u.name} <${u.email}> (#${u.id})`);
  req.session.flash = { type: 'success', text: `${u.name}'s account and data were permanently deleted.` };
  res.redirect('/admin/users');
});

// ---------- Moderation queue ----------
function describeTarget(r) {
  const map = {
    user: () => one('SELECT id, name AS title, email AS body, id AS user_id FROM users WHERE id = ?', r.target_id),
    review: () => one('SELECT r.id, r.comment AS body, r.hidden, u.name AS author, r.reviewer_id AS user_id FROM reviews r JOIN users u ON u.id = r.reviewer_id WHERE r.id = ?', r.target_id),
    forum_post: () => one('SELECT p.id, p.title, p.body, p.hidden, u.name AS author, p.user_id FROM forum_posts p JOIN users u ON u.id = p.user_id WHERE p.id = ?', r.target_id),
    forum_reply: () => one('SELECT p.id, p.body, p.hidden, p.post_id, u.name AS author, p.user_id FROM forum_replies p JOIN users u ON u.id = p.user_id WHERE p.id = ?', r.target_id),
    message: () => one('SELECT m.id, m.body, m.hidden, m.session_id, u.name AS author, m.sender_id AS user_id FROM session_messages m JOIN users u ON u.id = m.sender_id WHERE m.id = ?', r.target_id),
    question: () => one('SELECT q.id, q.title, q.body, q.hidden, q.visibility, u.name AS author, q.user_id FROM questions q JOIN users u ON u.id = q.user_id WHERE q.id = ?', r.target_id),
    answer: () => one('SELECT a.id, a.body, a.hidden, a.question_id, u.name AS author, a.user_id FROM answers a JOIN users u ON u.id = a.user_id WHERE a.id = ?', r.target_id),
  };
  return (map[r.target_type] || (() => null))();
}

router.get('/reports', (req, res) => {
  const status = ['open', 'resolved', 'dismissed'].includes(req.query.status) ? req.query.status : 'open';
  const reports = all(`SELECT r.*, u.name AS reporter_name, a.name AS resolver_name FROM reports r
                       LEFT JOIN users u ON u.id = r.reporter_id LEFT JOIN users a ON a.id = r.resolved_by
                       WHERE r.status = ? ORDER BY r.created_at DESC`, status)
    .map(r => ({ ...r, target: describeTarget(r) }));
  const counts = Object.fromEntries(all('SELECT status, COUNT(*) n FROM reports GROUP BY status').map(r => [r.status, r.n]));
  res.render('admin/reports', { title: 'Moderation queue', reports, status, counts });
});

router.post('/reports/:id', (req, res) => {
  const r = one('SELECT * FROM reports WHERE id = ?', req.params.id);
  if (!r) return res.redirect('/admin/reports');
  const action = req.body.action;
  const table = { review: 'reviews', forum_post: 'forum_posts', forum_reply: 'forum_replies', message: 'session_messages', question: 'questions', answer: 'answers' }[r.target_type];
  const notes = String(req.body.notes || '').slice(0, 500);
  if (action === 'hide' && table) {
    run(`UPDATE ${table} SET hidden = 1 WHERE id = ?`, r.target_id);
    const t = describeTarget(r);
    if (t && t.user_id) svc.notify(t.user_id, 'Some of your content was removed for violating the Community Guidelines.', '/guidelines', 'Content removed');
  }
  if (action === 'restore' && table) run(`UPDATE ${table} SET hidden = 0 WHERE id = ?`, r.target_id);
  const newStatus = action === 'dismiss' ? 'dismissed' : action === 'reopen' ? 'open' : 'resolved';
  run(`UPDATE reports SET status = ?, admin_notes = ?, resolved_by = ?, resolved_at = datetime('now','localtime') WHERE id = ?`,
    newStatus, notes || r.admin_notes, newStatus === 'open' ? null : req.user.id, r.id);
  if (r.reporter_id && newStatus !== 'open') {
    svc.notify(r.reporter_id, `Your report (“${r.reason}”) has been reviewed by our moderators. Thank you for keeping MentorshipMatch safe.`, '/dashboard', 'Your report was reviewed');
  }
  audit(req, `Report ${action}`, `Report #${r.id} on ${r.target_type} #${r.target_id}${notes ? ' — ' + notes : ''}`);
  req.session.flash = { type: 'success', text: `Report #${r.id} updated.` };
  res.redirect('/admin/reports');
});

// ---------- Sessions & reviews overview ----------
router.get('/sessions', (req, res) => {
  const sessions = all(`SELECT s.*, a.name AS mentor_name, b.name AS mentee_name,
                          (SELECT COUNT(*) FROM session_messages m WHERE m.session_id = s.id) AS msg_count
                        FROM sessions s JOIN users a ON a.id = s.mentor_id JOIN users b ON b.id = s.mentee_id
                        ORDER BY s.scheduled_at DESC LIMIT 200`);
  const reviews = all(`SELECT r.*, a.name AS reviewer, b.name AS reviewee FROM reviews r
                       JOIN users a ON a.id = r.reviewer_id JOIN users b ON b.id = r.reviewee_id ORDER BY r.created_at DESC LIMIT 100`);
  res.render('admin/sessions', { title: 'Sessions & reviews', sessions, reviews });
});

router.post('/reviews/:id/toggle', (req, res) => {
  const r = one('SELECT * FROM reviews WHERE id = ?', req.params.id);
  if (r) {
    run('UPDATE reviews SET hidden = ? WHERE id = ?', r.hidden ? 0 : 1, r.id);
    audit(req, r.hidden ? 'Restored review' : 'Hid review', `Review #${r.id}`);
  }
  res.redirect('/admin/sessions#reviews');
});

router.get('/emails', (req, res) => {
  const emails = all(`SELECT * FROM email_outbox ORDER BY id DESC LIMIT 100`);
  res.render('admin/emails', { title: 'Email notifications', emails });
});

router.get('/audit', (req, res) => {
  const rows = all(`SELECT l.*, u.name AS admin_name FROM audit_log l LEFT JOIN users u ON u.id = l.admin_id ORDER BY l.id DESC LIMIT 200`);
  res.render('admin/audit', { title: 'Audit log', rows });
});

// ---------- Analytics ----------
// Reports over a chosen window. Every number here is computed from the database
// at request time rather than stored anywhere, so a report can never disagree
// with the data it describes. The window is shown as real dates next to each
// report so a reader can check a figure by hand.
const RANGES = { 7: 'Last 7 days', 30: 'Last 30 days', 90: 'Last 90 days', 0: 'All time' };

function windowFor(daysRaw) {
  const days = Object.keys(RANGES).map(Number).includes(Number(daysRaw)) ? Number(daysRaw) : 30;
  // SQLite compares these as text, which is safe because the format is
  // zero-padded and sorts chronologically.
  const from = days === 0
    ? one(`SELECT '1970-01-01' AS d`).d
    : one(`SELECT date('now','localtime',?) AS d`, `-${days - 1} days`).d;
  const to = one(`SELECT date('now','localtime') AS d`).d;
  return { days, from, to, label: RANGES[days] };
}

function analyticsData(w) {
  const n = (sql, ...p) => one(sql, ...p).n;
  const inRange = 'date(created_at) BETWEEN ? AND ?';

  const sessionsHeld = n(
    `SELECT COUNT(*) n FROM sessions WHERE status = 'completed' AND date(scheduled_at) BETWEEN ? AND ?`, w.from, w.to);
  const questionsAsked = n(`SELECT COUNT(*) n FROM questions WHERE hidden = 0 AND ${inRange}`, w.from, w.to);
  const questionsAnswered = n(
    `SELECT COUNT(*) n FROM questions q WHERE q.hidden = 0 AND date(q.created_at) BETWEEN ? AND ?
       AND EXISTS (SELECT 1 FROM answers a WHERE a.question_id = q.id AND a.hidden = 0)`, w.from, w.to);

  const kpis = {
    newMembers: n(`SELECT COUNT(*) n FROM users WHERE role != 'admin' AND ${inRange}`, w.from, w.to),
    newMentorships: n(`SELECT COUNT(*) n FROM mentorship_requests WHERE status = 'accepted' AND ${inRange}`, w.from, w.to),
    sessionsHeld,
    hoursMentored: Math.round(
      (one(`SELECT COALESCE(SUM(duration_min),0) n FROM sessions
              WHERE status = 'completed' AND date(scheduled_at) BETWEEN ? AND ?`, w.from, w.to).n / 60) * 10) / 10,
    questionsAsked,
    answerRate: questionsAsked ? Math.round((questionsAnswered / questionsAsked) * 100) : null,
    reviewsLeft: n(`SELECT COUNT(*) n FROM reviews WHERE hidden = 0 AND ${inRange}`, w.from, w.to),
    avgRating: one(`SELECT ROUND(AVG(rating),2) n FROM reviews WHERE hidden = 0 AND ${inRange}`, w.from, w.to).n,
    reportsOpened: n(`SELECT COUNT(*) n FROM reports WHERE ${inRange}`, w.from, w.to),
    reportsResolved: n(`SELECT COUNT(*) n FROM reports WHERE status IN ('resolved','dismissed')
                          AND date(resolved_at) BETWEEN ? AND ?`, w.from, w.to),
  };

  // Weekly buckets across the window, so the shape of the chart matches the range.
  const weeks = w.days === 0 ? 12 : Math.max(1, Math.ceil(w.days / 7));
  const trend = [];
  for (let i = weeks - 1; i >= 0; i--) {
    const start = one(`SELECT date('now','localtime',?) AS d`, `-${(i + 1) * 7 - 1} days`).d;
    const end = one(`SELECT date('now','localtime',?) AS d`, `-${i * 7} days`).d;
    trend.push({
      label: i === 0 ? 'This wk' : `${i}w`,
      from: start,
      to: end,
      sessions: one(`SELECT COUNT(*) n FROM sessions WHERE status != 'cancelled'
                       AND date(scheduled_at) BETWEEN ? AND ?`, start, end).n,
      signups: one(`SELECT COUNT(*) n FROM users WHERE role != 'admin'
                      AND date(created_at) BETWEEN ? AND ?`, start, end).n,
    });
  }

  const topMentors = all(
    `SELECT u.id, u.name, p.industry,
            COUNT(DISTINCT s.id) AS sessions,
            ROUND(AVG(r.rating), 2) AS rating,
            COUNT(DISTINCT r.id) AS reviews
       FROM users u
       JOIN profiles p ON p.user_id = u.id
       LEFT JOIN sessions s ON s.mentor_id = u.id AND s.status = 'completed'
            AND date(s.scheduled_at) BETWEEN ? AND ?
       LEFT JOIN reviews r ON r.reviewee_id = u.id AND r.hidden = 0
      WHERE u.role = 'mentor' AND u.status = 'active'
      GROUP BY u.id
      ORDER BY sessions DESC, rating DESC NULLS LAST, u.name
      LIMIT 10`, w.from, w.to);

  const byIndustry = all(
    `SELECT p.industry,
            SUM(CASE WHEN u.role = 'mentor' THEN 1 ELSE 0 END) AS mentors,
            SUM(CASE WHEN u.role = 'mentee' THEN 1 ELSE 0 END) AS students,
            COUNT(*) AS total
       FROM users u JOIN profiles p ON p.user_id = u.id
      WHERE u.role != 'admin' AND p.industry != ''
      GROUP BY p.industry ORDER BY total DESC`);

  const ratings = all(
    `SELECT rating, COUNT(*) n FROM reviews WHERE hidden = 0 AND ${inRange}
      GROUP BY rating ORDER BY rating DESC`, w.from, w.to);

  // Where the platform is failing its students right now.
  const unanswered = all(
    `SELECT q.id, q.title, q.industry, q.created_at, u.name
       FROM questions q JOIN users u ON u.id = q.user_id
      WHERE q.hidden = 0 AND q.visibility = 'public'
        AND NOT EXISTS (SELECT 1 FROM answers a WHERE a.question_id = q.id AND a.hidden = 0)
      ORDER BY q.created_at LIMIT 10`);

  const waiting = all(
    `SELECT m.id, m.created_at, a.name AS mentee, b.name AS mentor,
            CAST(julianday('now','localtime') - julianday(m.created_at) AS INTEGER) AS days_waiting
       FROM mentorship_requests m
       JOIN users a ON a.id = m.mentee_id JOIN users b ON b.id = m.mentor_id
      WHERE m.status = 'pending' ORDER BY m.created_at LIMIT 10`);

  return { kpis, trend, topMentors, byIndustry, ratings, unanswered, waiting };
}

router.get('/analytics', (req, res) => {
  svc.refreshSessionStatuses();
  const w = windowFor(req.query.days);
  res.render('admin/analytics', { title: 'Reports', w, ranges: RANGES, ...analyticsData(w) });
});

// Same numbers as the page, as a file. Admins export these for the nonprofit's
// board; building it from the same function is what keeps the two in step.
router.get('/analytics.csv', (req, res) => {
  const w = windowFor(req.query.days);
  const d = analyticsData(w);
  const which = ['summary', 'mentors', 'fields', 'trend'].includes(req.query.report) ? req.query.report : 'summary';

  // Guard against CSV injection: a leading =, +, - or @ makes a spreadsheet
  // treat the cell as a formula.
  const cell = (v) => {
    const s = v === null || v === undefined ? '' : String(v);
    const safe = /^[=+\-@]/.test(s) ? `'${s}` : s;
    return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  const toCsv = (rows) => rows.map((r) => r.map(cell).join(',')).join('\r\n');

  const sets = {
    summary: [['Metric', 'Value'],
      ['Range', w.label], ['From', w.from], ['To', w.to],
      ['New members', d.kpis.newMembers], ['New mentorships', d.kpis.newMentorships],
      ['Sessions held', d.kpis.sessionsHeld], ['Hours mentored', d.kpis.hoursMentored],
      ['Questions asked', d.kpis.questionsAsked], ['Answer rate (%)', d.kpis.answerRate],
      ['Reviews left', d.kpis.reviewsLeft], ['Average rating', d.kpis.avgRating],
      ['Reports opened', d.kpis.reportsOpened], ['Reports resolved', d.kpis.reportsResolved]],
    mentors: [['Mentor', 'Field', 'Sessions in range', 'Average rating', 'Reviews'],
      ...d.topMentors.map((m) => [m.name, m.industry, m.sessions, m.rating, m.reviews])],
    fields: [['Field', 'Mentors', 'Students', 'Total'],
      ...d.byIndustry.map((b) => [b.industry, b.mentors, b.students, b.total])],
    trend: [['Week ending', 'From', 'Sessions', 'Signups'],
      ...d.trend.map((t) => [t.to, t.from, t.sessions, t.signups])],
  };

  audit(req, 'Exported report', `${which} (${w.label})`);
  res.set('Content-Type', 'text/csv; charset=utf-8');
  res.set('Content-Disposition', `attachment; filename="mentorshipmatch-${which}-${w.to}.csv"`);
  res.send('\ufeff' + toCsv(sets[which]));
});

module.exports = router;
