// Industry-based group forums.
const router = require('express').Router();
const { one, all, run } = require('../db');
const { requireLogin } = require('../lib/security');
const svc = require('../lib/services');

router.get('/forums', requireLogin, (req, res) => {
  const groups = all(`SELECT g.*, COUNT(DISTINCT p.id) AS posts, MAX(p.created_at) AS last_post
                      FROM forum_groups g LEFT JOIN forum_posts p ON p.group_id = g.id AND p.hidden = 0
                      GROUP BY g.id ORDER BY posts DESC, g.industry`);
  const myIndustry = (one('SELECT industry FROM profiles WHERE user_id = ?', req.user.id) || {}).industry;
  const recent = all(`SELECT p.id, p.title, p.created_at, u.name, g.industry, g.icon,
                        (SELECT COUNT(*) FROM forum_replies r WHERE r.post_id = p.id AND r.hidden = 0) AS replies
                      FROM forum_posts p JOIN users u ON u.id = p.user_id JOIN forum_groups g ON g.id = p.group_id
                      WHERE p.hidden = 0 AND u.status = 'active' ORDER BY p.created_at DESC LIMIT 6`);
  res.render('forums/index', { title: 'Industry forums', groups, myIndustry, recent });
});

router.get('/forums/:id', requireLogin, (req, res) => {
  const group = one('SELECT * FROM forum_groups WHERE id = ?', req.params.id);
  if (!group) return res.status(404).render('error', { title: 'Not found', message: 'Forum not found.' });
  const posts = all(`SELECT p.*, u.name, u.role, pr.avatar_color,
                       (SELECT COUNT(*) FROM forum_replies r WHERE r.post_id = p.id AND r.hidden = 0) AS replies
                     FROM forum_posts p JOIN users u ON u.id = p.user_id LEFT JOIN profiles pr ON pr.user_id = u.id
                     WHERE p.group_id = ? AND p.hidden = 0 AND u.status = 'active' ORDER BY p.created_at DESC`, group.id);
  res.render('forums/group', { title: `${group.industry} forum`, group, posts, error: null, form: { title: String(req.query.title || '').slice(0, 120) } });
});

router.post('/forums/:id/posts', requireLogin, (req, res) => {
  const group = one('SELECT * FROM forum_groups WHERE id = ?', req.params.id);
  if (!group) return res.redirect('/forums');
  const title = String(req.body.title || '').trim().slice(0, 120);
  const body = String(req.body.body || '').trim().slice(0, 4000);
  if (title.length < 5 || body.length < 10) {
    req.session.flash = { type: 'error', text: 'Add a title (5+ characters) and a message (10+ characters).' };
    return res.redirect(`/forums/${group.id}`);
  }
  const id = Number(run('INSERT INTO forum_posts (group_id, user_id, title, body) VALUES (?, ?, ?, ?)', group.id, req.user.id, title, body).lastInsertRowid);
  const flags = svc.autoFlag('forum_post', id, `${title} ${body}`);
  req.session.flash = flags.length
    ? { type: 'info', text: 'Your post was published but flagged for moderator review. Remember: never share personal contact info.' }
    : { type: 'success', text: 'Post published.' };
  res.redirect(`/forums/post/${id}`);
});

router.get('/forums/post/:id', requireLogin, (req, res) => {
  const post = one(`SELECT p.*, u.name, u.role, pr.avatar_color, pr.job_title, g.industry, g.icon, g.id AS group_id
                    FROM forum_posts p JOIN users u ON u.id = p.user_id LEFT JOIN profiles pr ON pr.user_id = u.id
                    JOIN forum_groups g ON g.id = p.group_id WHERE p.id = ? AND p.hidden = 0`, req.params.id);
  if (!post) return res.status(404).render('error', { title: 'Not found', message: 'This post was removed or does not exist.' });
  const replies = all(`SELECT r.*, u.name, u.role, pr.avatar_color, pr.job_title FROM forum_replies r
                       JOIN users u ON u.id = r.user_id LEFT JOIN profiles pr ON pr.user_id = u.id
                       WHERE r.post_id = ? AND r.hidden = 0 AND u.status = 'active' ORDER BY r.created_at`, post.id);
  res.render('forums/post', { title: post.title, post, replies });
});

router.post('/forums/post/:id/replies', requireLogin, (req, res) => {
  const post = one('SELECT id FROM forum_posts WHERE id = ? AND hidden = 0', req.params.id);
  if (!post) return res.redirect('/forums');
  const body = String(req.body.body || '').trim().slice(0, 3000);
  if (body.length < 2) return res.redirect(`/forums/post/${post.id}`);
  const id = Number(run('INSERT INTO forum_replies (post_id, user_id, body) VALUES (?, ?, ?)', post.id, req.user.id, body).lastInsertRowid);
  if (svc.autoFlag('forum_reply', id, body).length) {
    req.session.flash = { type: 'info', text: 'Your reply was flagged for moderator review.' };
  }
  const author = one('SELECT user_id, title FROM forum_posts WHERE id = ?', post.id);
  if (author.user_id !== req.user.id) {
    svc.notify(author.user_id, `${req.user.name} replied to "${author.title}".`, `/forums/post/${post.id}`, 'New reply to your forum post');
  }
  res.redirect(`/forums/post/${post.id}#reply-${id}`);
});

// Authors can delete their own posts/replies.
router.post('/forums/post/:id/delete', requireLogin, (req, res) => {
  const p = one('SELECT * FROM forum_posts WHERE id = ? AND user_id = ?', req.params.id, req.user.id);
  if (p) { run('DELETE FROM forum_posts WHERE id = ?', p.id); req.session.flash = { type: 'success', text: 'Post deleted.' }; return res.redirect(`/forums/${p.group_id}`); }
  res.redirect('/forums');
});

module.exports = router;
