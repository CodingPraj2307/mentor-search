// Site-wide search: mentors, career questions and forum posts in one place.
//
// The header search box points here. Each source is queried separately rather
// than through one union, because each needs its own visibility rule: a private
// question must never surface for someone who may not read it, and a student
// who has hidden their profile must not appear in people results.
const router = require('express').Router();
const { all } = require('../db');
const { requireLogin } = require('../lib/security');
const svc = require('../lib/services');

const TYPES = ['all', 'mentors', 'questions', 'forums'];
// Escape the LIKE wildcards so a query of "100%" searches for that text
// instead of matching everything.
const likeTerm = (q) => `%${q.replace(/[\\%_]/g, (c) => '\\' + c)}%`;

router.get('/search', requireLogin, (req, res) => {
  const q = String(req.query.q || '').trim().slice(0, 100);
  const type = TYPES.includes(req.query.type) ? req.query.type : 'all';
  const empty = { mentors: [], questions: [], forums: [] };

  if (!q) {
    return res.render('search', {
      title: 'Search', q, type, results: empty, total: 0,
      popular: all(`SELECT industry FROM forum_groups ORDER BY industry LIMIT 6`).map((r) => r.industry),
    });
  }

  const term = likeTerm(q);
  const results = { ...empty };

  // --- Mentors -------------------------------------------------------------
  // Mentors are always listed; the visibility setting applies to students, who
  // are not searchable as people at all.
  if (type === 'all' || type === 'mentors') {
    results.mentors = all(
      `SELECT u.id, u.name, p.headline, p.industry, p.job_title, p.company, p.interests, p.avatar_color,
              (SELECT ROUND(AVG(rating), 1) FROM reviews r WHERE r.reviewee_id = u.id AND r.hidden = 0) AS avg_rating,
              (SELECT COUNT(*) FROM reviews r WHERE r.reviewee_id = u.id AND r.hidden = 0) AS review_count
         FROM users u JOIN profiles p ON p.user_id = u.id
        WHERE u.role = 'mentor' AND u.status = 'active'
          AND (u.name LIKE ? ESCAPE '\\' OR p.headline LIKE ? ESCAPE '\\' OR p.industry LIKE ? ESCAPE '\\'
               OR p.job_title LIKE ? ESCAPE '\\' OR p.company LIKE ? ESCAPE '\\' OR p.interests LIKE ? ESCAPE '\\')
        ORDER BY avg_rating DESC NULLS LAST, u.name
        LIMIT ?`,
      term, term, term, term, term, term, type === 'mentors' ? 40 : 6
    );
  }

  // --- Questions -----------------------------------------------------------
  if (type === 'all' || type === 'questions') {
    const vis = svc.visibleQuestionsClause(req.user);
    results.questions = all(
      `SELECT q.id, q.title, q.body, q.industry, q.visibility, q.created_at, u.name,
              (SELECT COUNT(*) FROM answers a WHERE a.question_id = q.id AND a.hidden = 0) AS answer_count,
              EXISTS (SELECT 1 FROM answers a WHERE a.question_id = q.id AND a.is_accepted = 1) AS solved
         FROM questions q JOIN users u ON u.id = q.user_id
        WHERE q.hidden = 0 AND u.status = 'active'
          AND (q.title LIKE ? ESCAPE '\\' OR q.body LIKE ? ESCAPE '\\' OR q.industry LIKE ? ESCAPE '\\')
          AND ${vis.sql}
        ORDER BY q.created_at DESC
        LIMIT ?`,
      term, term, term, ...vis.params, type === 'questions' ? 40 : 6
    );
  }

  // --- Forum posts ---------------------------------------------------------
  if (type === 'all' || type === 'forums') {
    results.forums = all(
      `SELECT p.id, p.title, p.body, p.created_at, u.name, g.industry,
              (SELECT COUNT(*) FROM forum_replies r WHERE r.post_id = p.id AND r.hidden = 0) AS replies
         FROM forum_posts p
         JOIN users u ON u.id = p.user_id
         JOIN forum_groups g ON g.id = p.group_id
        WHERE p.hidden = 0 AND u.status = 'active'
          AND (p.title LIKE ? ESCAPE '\\' OR p.body LIKE ? ESCAPE '\\' OR g.industry LIKE ? ESCAPE '\\')
        ORDER BY p.created_at DESC
        LIMIT ?`,
      term, term, term, type === 'forums' ? 40 : 6
    );
  }

  const total = results.mentors.length + results.questions.length + results.forums.length;
  res.render('search', { title: `Search: ${q}`, q, type, results, total, popular: [] });
});

module.exports = router;
