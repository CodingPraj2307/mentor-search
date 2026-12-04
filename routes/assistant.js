// POST /assistant — chat with Em, the MentorshipMatch helper.
const router = require('express').Router();
const { ask } = require('../lib/assistant');

// 20 messages per 10 minutes per browser session.
const LIMIT = 20, WINDOW = 10 * 60 * 1000;

router.post('/assistant', (req, res, next) => {
  const now = Date.now();
  const hits = (req.session.emHits || []).filter(t => now - t < WINDOW);
  if (hits.length >= LIMIT) {
    return res.status(429).json({ reply: 'I need a quick break. Try again in a few minutes!', actions: [], source: 'guide' });
  }
  req.session.emHits = [...hits, now];
  ask({ message: req.body.message, user: req.user, session: req.session })
    .then(out => res.json(out))
    .catch(next);
});

router.post('/assistant/reset', (req, res) => {
  req.session.emHistory = [];
  res.json({ ok: true });
});

module.exports = router;
