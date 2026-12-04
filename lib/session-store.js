// Persists login sessions in SQLite so users stay logged in across server restarts.
const session = require('express-session');
const { one, run } = require('../db');

class SQLiteStore extends session.Store {
  get(sid, cb) {
    try {
      const row = one('SELECT data, expires FROM web_sessions WHERE sid = ?', sid);
      if (!row || row.expires < Date.now()) return cb(null, null);
      cb(null, JSON.parse(row.data));
    } catch (e) { cb(e); }
  }
  set(sid, sess, cb) {
    try {
      const maxAge = (sess.cookie && sess.cookie.maxAge) || 86400000;
      run(`INSERT INTO web_sessions (sid, data, expires) VALUES (?, ?, ?)
           ON CONFLICT(sid) DO UPDATE SET data = excluded.data, expires = excluded.expires`,
        sid, JSON.stringify(sess), Date.now() + maxAge);
      cb && cb(null);
    } catch (e) { cb && cb(e); }
  }
  destroy(sid, cb) {
    try { run('DELETE FROM web_sessions WHERE sid = ?', sid); cb && cb(null); } catch (e) { cb && cb(e); }
  }
  touch(sid, sess, cb) { this.set(sid, sess, cb); }
}

// Clear expired sessions hourly.
setInterval(() => run('DELETE FROM web_sessions WHERE expires < ?', Date.now()), 3600000).unref();

module.exports = SQLiteStore;
