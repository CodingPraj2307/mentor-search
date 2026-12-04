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

module.exports = router;
