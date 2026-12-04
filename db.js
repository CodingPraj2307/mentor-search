// Database layer: SQLite via Node's built-in node:sqlite module.
// Creates the schema on first run and seeds demo data.
const path = require('path');
const fs = require('fs');
const { DatabaseSync } = require('node:sqlite');

const DATA_DIR = path.join(__dirname, 'data');
if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR);
const DB_PATH = process.env.DB_PATH || path.join(DATA_DIR, 'mentorshipmatch.db');

const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;');

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  name          TEXT NOT NULL,
  email         TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  role          TEXT NOT NULL CHECK (role IN ('mentee','mentor','admin')),
  status        TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended')),
  email_notifications INTEGER NOT NULL DEFAULT 1,
  created_at    TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  last_login    TEXT
);

CREATE TABLE IF NOT EXISTS profiles (
  user_id          INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  headline         TEXT DEFAULT '',
  bio              TEXT DEFAULT '',
  education_level  TEXT DEFAULT '',   -- High School / College / Professional
  school           TEXT DEFAULT '',
  industry         TEXT DEFAULT '',   -- mentor: field they work in; mentee: field of interest
  job_title        TEXT DEFAULT '',
  company          TEXT DEFAULT '',
  years_experience INTEGER DEFAULT 0,
  interests        TEXT DEFAULT '',   -- comma separated tags
  career_goals     TEXT DEFAULT '',
  location         TEXT DEFAULT '',
  max_mentees      INTEGER DEFAULT 5,
  accepting        INTEGER DEFAULT 1,
  avatar_color     TEXT DEFAULT '#3559e0'
);

CREATE TABLE IF NOT EXISTS availability (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  mentor_id  INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  weekday    INTEGER NOT NULL CHECK (weekday BETWEEN 0 AND 6),  -- 0 = Sunday
  start_time TEXT NOT NULL,  -- HH:MM
  end_time   TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS mentorship_requests (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  mentee_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  mentor_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  message      TEXT NOT NULL,
  status       TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','accepted','declined','ended')),
  created_at   TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  responded_at TEXT
);

CREATE TABLE IF NOT EXISTS sessions (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  mentor_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  mentee_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  scheduled_at TEXT NOT NULL,          -- YYYY-MM-DD HH:MM (local)
  duration_min INTEGER NOT NULL,
  format       TEXT NOT NULL CHECK (format IN ('video','chat')),
  topic        TEXT NOT NULL,
  status       TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled','completed','cancelled')),
  meeting_link TEXT,
  cancel_reason TEXT,
  created_at   TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS session_messages (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id INTEGER NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  sender_id  INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body       TEXT NOT NULL,
  hidden     INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS reviews (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id  INTEGER NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  reviewer_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reviewee_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  rating      INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
  comment     TEXT NOT NULL,
  hidden      INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  UNIQUE (session_id, reviewer_id)
);

CREATE TABLE IF NOT EXISTS forum_groups (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  industry    TEXT NOT NULL UNIQUE,
  description TEXT NOT NULL,
  icon        TEXT NOT NULL DEFAULT '💬'
);

CREATE TABLE IF NOT EXISTS forum_posts (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  group_id   INTEGER NOT NULL REFERENCES forum_groups(id) ON DELETE CASCADE,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title      TEXT NOT NULL,
  body       TEXT NOT NULL,
  hidden     INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS forum_replies (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  post_id    INTEGER NOT NULL REFERENCES forum_posts(id) ON DELETE CASCADE,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body       TEXT NOT NULL,
  hidden     INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS resume_reviews (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  mentee_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  mentor_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  target_role  TEXT NOT NULL,
  resume_text  TEXT NOT NULL,
  questions    TEXT DEFAULT '',
  status       TEXT NOT NULL DEFAULT 'requested' CHECK (status IN ('requested','completed','declined')),
  feedback     TEXT,
  score        INTEGER,
  created_at   TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  completed_at TEXT
);

CREATE TABLE IF NOT EXISTS reports (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  reporter_id  INTEGER REFERENCES users(id) ON DELETE SET NULL,  -- NULL = automatic system flag
  target_type  TEXT NOT NULL CHECK (target_type IN ('user','review','forum_post','forum_reply','message','question','answer')),
  target_id    INTEGER NOT NULL,
  reason       TEXT NOT NULL,
  details      TEXT DEFAULT '',
  status       TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','resolved','dismissed')),
  admin_notes  TEXT,
  resolved_by  INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at   TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  resolved_at  TEXT
);

CREATE TABLE IF NOT EXISTS notifications (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  message    TEXT NOT NULL,
  link       TEXT,
  is_read    INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS email_outbox (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    INTEGER REFERENCES users(id) ON DELETE SET NULL,
  to_email   TEXT NOT NULL,
  subject    TEXT NOT NULL,
  body       TEXT NOT NULL,
  status     TEXT NOT NULL DEFAULT 'queued',
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS audit_log (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  admin_id   INTEGER REFERENCES users(id) ON DELETE SET NULL,
  action     TEXT NOT NULL,
  details    TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS web_sessions (
  sid     TEXT PRIMARY KEY,
  data    TEXT NOT NULL,
  expires INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS saved_mentors (
  mentee_id  INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  mentor_id  INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  PRIMARY KEY (mentee_id, mentor_id)
);

-- Career questions: a student asks, mentors answer, the asker marks one answer
-- as the one that helped. Each question is either public (any member may read
-- and answer it) or private (only the asker, the mentors they are connected to,
-- and admins). lib/services.js owns that rule; see canSeeQuestion.
CREATE TABLE IF NOT EXISTS questions (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title      TEXT NOT NULL,
  body       TEXT NOT NULL,
  industry   TEXT NOT NULL DEFAULT '',
  visibility TEXT NOT NULL DEFAULT 'public' CHECK (visibility IN ('public','private')),
  hidden     INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE TABLE IF NOT EXISTS answers (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  question_id INTEGER NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body        TEXT NOT NULL,
  is_accepted INTEGER NOT NULL DEFAULT 0,
  hidden      INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

-- A question can have at most one accepted answer. A partial unique index says
-- so in the schema itself, rather than trusting every code path to check first.
CREATE UNIQUE INDEX IF NOT EXISTS idx_answers_one_accepted
  ON answers(question_id) WHERE is_accepted = 1;

-- Skill endorsements. Someone you have actually completed a session with can
-- vouch for one of the skills on your profile. The composite primary key is the
-- fact being recorded, and it stops the same person endorsing the same skill
-- twice without needing a check in application code.
CREATE TABLE IF NOT EXISTS endorsements (
  endorser_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  endorsee_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  skill       TEXT NOT NULL COLLATE NOCASE,
  created_at  TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  PRIMARY KEY (endorser_id, endorsee_id, skill),
  CHECK (endorser_id <> endorsee_id)
);

CREATE INDEX IF NOT EXISTS idx_endorsements_endorsee ON endorsements(endorsee_id, skill);

CREATE INDEX IF NOT EXISTS idx_questions_feed ON questions(visibility, hidden, created_at);
CREATE INDEX IF NOT EXISTS idx_answers_question ON answers(question_id, hidden);

CREATE INDEX IF NOT EXISTS idx_sessions_mentor ON sessions(mentor_id, scheduled_at);
CREATE INDEX IF NOT EXISTS idx_sessions_mentee ON sessions(mentee_id, scheduled_at);
CREATE INDEX IF NOT EXISTS idx_requests_pair ON mentorship_requests(mentee_id, mentor_id);
CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, is_read);
CREATE INDEX IF NOT EXISTS idx_reports_status ON reports(status);
`);

// Lightweight migrations: columns added after a release. Each one is guarded so
// starting against an existing database is safe.
if (!db.prepare("SELECT 1 FROM pragma_table_info('users') WHERE name = 'onboarded'").get()) {
  db.exec('ALTER TABLE users ADD COLUMN onboarded INTEGER NOT NULL DEFAULT 0');
}
// Students can hide their profile from other students; mentors stay listed so
// they remain findable. 'public' = any signed-in member, 'connections' = only
// the people they are actually working with (plus admins).
if (!db.prepare("SELECT 1 FROM pragma_table_info('profiles') WHERE name = 'visibility'").get()) {
  db.exec("ALTER TABLE profiles ADD COLUMN visibility TEXT NOT NULL DEFAULT 'public'");
}
// Questions and answers became reportable after the first release. SQLite cannot
// alter a CHECK constraint in place, so the table is rebuilt: copy the rows into
// a table with the wider constraint, then swap the names. Foreign keys are off
// for the swap so the drop does not cascade, and it runs in one transaction.
const reportsSql = (db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'reports'").get() || {}).sql || '';
if (reportsSql && !reportsSql.includes("'question'")) {
  db.exec('PRAGMA foreign_keys = OFF');
  db.exec(`
    BEGIN;
    CREATE TABLE reports_rebuild (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      reporter_id  INTEGER REFERENCES users(id) ON DELETE SET NULL,
      target_type  TEXT NOT NULL CHECK (target_type IN ('user','review','forum_post','forum_reply','message','question','answer')),
      target_id    INTEGER NOT NULL,
      reason       TEXT NOT NULL,
      details      TEXT DEFAULT '',
      status       TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','resolved','dismissed')),
      admin_notes  TEXT,
      resolved_by  INTEGER REFERENCES users(id) ON DELETE SET NULL,
      created_at   TEXT NOT NULL DEFAULT (datetime('now','localtime')),
      resolved_at  TEXT
    );
    INSERT INTO reports_rebuild SELECT id, reporter_id, target_type, target_id, reason,
      details, status, admin_notes, resolved_by, created_at, resolved_at FROM reports;
    DROP TABLE reports;
    ALTER TABLE reports_rebuild RENAME TO reports;
    CREATE INDEX IF NOT EXISTS idx_reports_status ON reports(status);
    COMMIT;
  `);
  db.exec('PRAGMA foreign_keys = ON');
}

// Small helpers so route code stays readable.
const one = (sql, ...params) => db.prepare(sql).get(...params);
const all = (sql, ...params) => db.prepare(sql).all(...params);
const run = (sql, ...params) => db.prepare(sql).run(...params);

function transaction(fn) {
  db.exec('BEGIN');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

module.exports = { db, one, all, run, transaction, DB_PATH };
