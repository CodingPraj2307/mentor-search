// Career questions: a student asks, members answer, the asker marks the answer
// that helped. Each question is public or private; lib/services.js decides who
// may read one, and every query here goes through those helpers.
const router = require('express').Router();
const { one, all, run, transaction } = require('../db');
const { requireLogin, requireRole } = require('../lib/security');
const svc = require('../lib/services');

const VISIBILITIES = ['public', 'private'];
const clean = (v, max) => String(v || '').trim().slice(0, max);

// Shared: the question plus its author, or null if this viewer may not see it.
function loadQuestion(id, viewer) {
  const q = one(
    `SELECT q.*, u.name, u.role AS author_role, p.avatar_color, p.job_title
       FROM questions q
       JOIN users u ON u.id = q.user_id
       LEFT JOIN profiles p ON p.user_id = u.id
      WHERE q.id = ? AND q.hidden = 0 AND u.status = 'active'`,
    id
  );
  if (!q || !svc.canSeeQuestion(viewer, q)) return null;
  return q;
}

// ---- Browse ----------------------------------------------------------------
router.get('/questions', requireLogin, (req, res) => {
  const industry = clean(req.query.industry, 60);
  const filter = clean(req.query.filter, 20);
  const vis = svc.visibleQuestionsClause(req.user);

  const where = [vis.sql, 'q.hidden = 0', "u.status = 'active'"];
  const params = [...vis.params];
  if (industry) { where.push('q.industry = ?'); params.push(industry); }
  if (filter === 'unanswered') {
    where.push('NOT EXISTS (SELECT 1 FROM answers a WHERE a.question_id = q.id AND a.hidden = 0)');
  }
  if (filter === 'mine') { where.push('q.user_id = ?'); params.push(req.user.id); }

  const rows = all(
    `SELECT q.*, u.name, u.role AS author_role, p.avatar_color,
            (SELECT COUNT(*) FROM answers a WHERE a.question_id = q.id AND a.hidden = 0) AS answer_count,
            EXISTS (SELECT 1 FROM answers a WHERE a.question_id = q.id AND a.is_accepted = 1) AS solved
       FROM questions q
       JOIN users u ON u.id = q.user_id
       LEFT JOIN profiles p ON p.user_id = u.id
      WHERE ${where.join(' AND ')}
      ORDER BY solved ASC, q.created_at DESC
      LIMIT 60`,
    ...params
  );

  res.render('questions/index', {
    title: 'Career questions',
    questions: rows,
    industry,
    filter,
    counts: {
      open: rows.filter((q) => !q.solved).length,
      mine: rows.filter((q) => q.user_id === req.user.id).length,
    },
  });
});

// ---- Ask -------------------------------------------------------------------
router.get('/questions/ask', requireRole('mentee'), (req, res) => {
  const profile = one('SELECT industry FROM profiles WHERE user_id = ?', req.user.id) || {};
  res.render('questions/ask', {
    title: 'Ask a question',
    error: null,
    form: { title: '', body: '', industry: profile.industry || '', visibility: 'public' },
  });
});

router.post('/questions', requireRole('mentee'), (req, res) => {
  const form = {
    title: clean(req.body.title, 140),
    body: clean(req.body.body, 4000),
    industry: clean(req.body.industry, 60),
    visibility: VISIBILITIES.includes(req.body.visibility) ? req.body.visibility : 'public',
  };
  const problems = [];
  if (form.title.length < 10) problems.push('a title of at least 10 characters');
  if (form.body.length < 20) problems.push('some detail (at least 20 characters)');
  if (!svc.INDUSTRIES.includes(form.industry)) problems.push('a field');
  if (problems.length) {
    return res.status(400).render('questions/ask', {
      title: 'Ask a question',
      error: `Please add ${problems.join(', ')}.`,
      form,
    });
  }

  const id = Number(run(
    'INSERT INTO questions (user_id, title, body, industry, visibility) VALUES (?, ?, ?, ?, ?)',
    req.user.id, form.title, form.body, form.industry, form.visibility
  ).lastInsertRowid);

  const flagged = svc.autoFlag('question', id, `${form.title} ${form.body}`).length;
  req.session.flash = flagged
    ? { type: 'info', text: 'Your question was posted but flagged for moderator review. Remember never to share personal contact details.' }
    : { type: 'success', text: form.visibility === 'private' ? 'Question posted privately to your mentors.' : 'Question posted.' };
  res.redirect(`/questions/${id}`);
});

// ---- Read + answer ---------------------------------------------------------
router.get('/questions/:id', requireLogin, (req, res) => {
  const q = loadQuestion(req.params.id, req.user);
  if (!q) {
    return res.status(404).render('error', {
      title: 'Not found',
      message: 'That question does not exist, or it is private.',
    });
  }
  const answers = all(
    `SELECT a.*, u.name, u.role, p.avatar_color, p.job_title, p.company
       FROM answers a
       JOIN users u ON u.id = a.user_id
       LEFT JOIN profiles p ON p.user_id = u.id
      WHERE a.question_id = ? AND a.hidden = 0 AND u.status = 'active'
      ORDER BY a.is_accepted DESC, a.created_at`,
    q.id
  );
  res.render('questions/show', {
    title: q.title,
    q,
    answers,
    isAuthor: q.user_id === req.user.id,
    solved: answers.some((a) => a.is_accepted),
  });
});

router.post('/questions/:id/answers', requireLogin, (req, res) => {
  const q = loadQuestion(req.params.id, req.user);
  if (!q) return res.redirect('/questions');
  const body = clean(req.body.body, 4000);
  if (body.length < 15) {
    req.session.flash = { type: 'error', text: 'An answer needs at least 15 characters.' };
    return res.redirect(`/questions/${q.id}`);
  }
  const id = Number(run('INSERT INTO answers (question_id, user_id, body) VALUES (?, ?, ?)', q.id, req.user.id, body).lastInsertRowid);
  if (svc.autoFlag('answer', id, body).length) {
    req.session.flash = { type: 'info', text: 'Your answer was posted but flagged for moderator review.' };
  }
  if (q.user_id !== req.user.id) {
    svc.notify(q.user_id, `${req.user.name} answered "${q.title}".`, `/questions/${q.id}`, 'New answer to your question');
  }
  res.redirect(`/questions/${q.id}#answer-${id}`);
});

// Only the asker marks an answer as the one that helped, and only one can hold
// that mark at a time (the database enforces it too, via a partial unique index).
router.post('/questions/:id/accept/:answerId', requireLogin, (req, res) => {
  const q = loadQuestion(req.params.id, req.user);
  if (!q || q.user_id !== req.user.id) return res.redirect('/questions');
  const answer = one('SELECT * FROM answers WHERE id = ? AND question_id = ? AND hidden = 0', req.params.answerId, q.id);
  if (!answer) return res.redirect(`/questions/${q.id}`);

  transaction(() => {
    run('UPDATE answers SET is_accepted = 0 WHERE question_id = ?', q.id);
    run('UPDATE answers SET is_accepted = 1 WHERE id = ?', answer.id);
  });
  if (answer.user_id !== req.user.id) {
    svc.notify(answer.user_id, `${req.user.name} marked your answer as the one that helped.`, `/questions/${q.id}`, 'Your answer was accepted');
  }
  req.session.flash = { type: 'success', text: 'Marked as the answer that helped.' };
  res.redirect(`/questions/${q.id}#answer-${answer.id}`);
});

// ---- Visibility ------------------------------------------------------------
router.post('/questions/:id/visibility', requireLogin, (req, res) => {
  const q = loadQuestion(req.params.id, req.user);
  if (!q || q.user_id !== req.user.id) return res.redirect('/questions');
  const visibility = VISIBILITIES.includes(req.body.visibility) ? req.body.visibility : 'public';
  run('UPDATE questions SET visibility = ? WHERE id = ?', visibility, q.id);
  req.session.flash = {
    type: 'success',
    text: visibility === 'private'
      ? 'Only you and your mentors can see this question now.'
      : 'This question is public to members again.',
  };
  res.redirect(`/questions/${q.id}`);
});

router.post('/questions/:id/delete', requireLogin, (req, res) => {
  const q = one('SELECT * FROM questions WHERE id = ? AND user_id = ?', req.params.id, req.user.id);
  if (q) {
    run('DELETE FROM questions WHERE id = ?', q.id);
    req.session.flash = { type: 'success', text: 'Question deleted.' };
  }
  res.redirect('/questions');
});

module.exports = router;
