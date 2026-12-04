// Shared business logic: notifications + email, content moderation,
// mentor recommendations, booking validation and session status upkeep.
const crypto = require('crypto');
const { one, all, run } = require('../db');

// ---------- Notifications ----------
// Every notification is shown in-app. If the user has email notifications on,
// an email is also written to the email_outbox table. Set SMTP details in a real
// deployment to deliver them; for the competition demo the outbox is viewable
// by admins at /admin/emails.
function notify(userId, message, link, emailSubject) {
  run('INSERT INTO notifications (user_id, message, link) VALUES (?, ?, ?)', userId, message, link || null);
  const user = one('SELECT email, name, email_notifications FROM users WHERE id = ?', userId);
  if (user && user.email_notifications) {
    const body = `Hi ${user.name},\n\n${message}\n\nView it here: ${process.env.BASE_URL || 'http://localhost:3000'}${link || '/dashboard'}\n\n— The MentorshipMatch Team\n(You can turn these emails off in Edit Profile → Settings.)`;
    run('INSERT INTO email_outbox (user_id, to_email, subject, body) VALUES (?, ?, ?, ?)',
      userId, user.email, emailSubject || 'MentorshipMatch update', body);
  }
}

// ---------- Automatic moderation ----------
// Flags content containing blocked terms or patterns that suggest moving minors
// off-platform (phone numbers, requests for private social accounts, money).
const BLOCKED_WORDS = ['idiot', 'stupid', 'loser', 'hate you', 'shut up', 'damn', 'crap', 'kill yourself'];
const RISK_PATTERNS = [
  { re: /\b\d{3}[-.\s]?\d{3}[-.\s]?\d{4}\b/, label: 'shares a phone number' },
  { re: /\b(snap(chat)?|insta(gram)?|whats ?app|telegram|kik)\b/i, label: 'asks to move to a private app' },
  { re: /\b(venmo|cash ?app|paypal|gift ?card|wire me)\b/i, label: 'mentions money transfer' },
  { re: /\b(don'?t tell (your )?(parents|anyone)|keep (this|it) (a )?secret)\b/i, label: 'secrecy language' },
];

function screenContent(text) {
  const lower = String(text || '').toLowerCase();
  const reasons = [];
  for (const w of BLOCKED_WORDS) if (lower.includes(w)) { reasons.push(`inappropriate language ("${w}")`); break; }
  for (const p of RISK_PATTERNS) if (p.re.test(text)) reasons.push(p.label);
  return reasons;
}

// Run after saving user content. Creates a system report for admins if needed.
function autoFlag(targetType, targetId, text) {
  const reasons = screenContent(text);
  if (reasons.length) {
    run(`INSERT INTO reports (reporter_id, target_type, target_id, reason, details)
         VALUES (NULL, ?, ?, 'Automatic flag', ?)`, targetType, targetId, 'Auto-moderation: ' + reasons.join('; '));
  }
  return reasons;
}

// ---------- Recommendation algorithm ----------
const tags = (s) => String(s || '').toLowerCase().split(',').map(t => t.trim()).filter(Boolean);

function mentorStats(mentorId) {
  const r = one(`SELECT ROUND(AVG(rating),1) AS avg, COUNT(*) AS n FROM reviews
                 WHERE reviewee_id = ? AND hidden = 0`, mentorId);
  const active = one(`SELECT COUNT(*) AS n FROM mentorship_requests WHERE mentor_id = ? AND status = 'accepted'`, mentorId).n;
  const slots = one('SELECT COUNT(*) AS n FROM availability WHERE mentor_id = ?', mentorId).n;
  return { avgRating: r.avg, reviewCount: r.n, activeMentees: active, slots };
}

// Scores every active mentor for a mentee on a 0–100 scale and explains why.
//   45 pts  shared interest tags (three shared interests counts as a full match)
//   25 pts  same industry as the mentee's field of interest
//   15 pts  average rating (Bayesian-smoothed so 1 review ≠ 5 stars)
//   10 pts  has open capacity (fewer active mentees than their limit)
//    5 pts  has weekly availability posted
// Keyword matches between the mentee's career goals and the mentor's title/bio add a bonus (max 10).
function recommendMentors(menteeId, limit = 6) {
  const me = one('SELECT * FROM profiles WHERE user_id = ?', menteeId) || {};
  const myTags = tags(me.interests);
  const goalWords = String(me.career_goals || '').toLowerCase().match(/[a-z]{5,}/g) || [];
  const mentors = all(`SELECT u.id, u.name, p.* FROM users u JOIN profiles p ON p.user_id = u.id
                       WHERE u.role = 'mentor' AND u.status = 'active' AND p.accepting = 1`);
  const scored = mentors.map(m => {
    const st = mentorStats(m.id);
    const reasons = [];
    let score = 0;
    const mTags = tags(m.interests);
    const shared = myTags.filter(t => mTags.includes(t));
    if (myTags.length) {
      // Dividing by the mentee's total tag count used to punish them for being
      // curious: listing eight interests meant no mentor could score above a
      // fraction of the 45, and the whole feed read as weak matches. What
      // actually matters is how many interests are shared, not what proportion
      // of a list they cover, so this saturates instead. Three shared interests
      // is a strong match; a mentee who lists fewer can still reach full marks.
      const enough = Math.min(3, myTags.length);
      score += 45 * Math.min(1, shared.length / enough);
      if (shared.length) reasons.push(`Shares interests: ${shared.join(', ')}`);
    }
    if (me.industry && m.industry && me.industry.toLowerCase() === m.industry.toLowerCase()) {
      score += 25; reasons.push(`Works in ${m.industry}`);
    }
    const prior = 3.5, weight = 3; // smoothing
    const smoothed = ((st.avgRating || 0) * st.reviewCount + prior * weight) / (st.reviewCount + weight);
    score += 15 * (smoothed / 5);
    if (st.avgRating && st.avgRating >= 4.5 && st.reviewCount >= 2) reasons.push(`Highly rated (${st.avgRating} stars)`);
    if (st.activeMentees < (m.max_mentees || 5)) score += 10; else reasons.push('Currently near capacity');
    if (st.slots > 0) score += 5;
    const hay = `${m.job_title} ${m.headline} ${m.bio}`.toLowerCase();
    const hits = [...new Set(goalWords.filter(w => hay.includes(w)))];
    if (hits.length) { score += Math.min(10, hits.length * 4); reasons.push(`Matches your goals: ${hits.slice(0, 3).join(', ')}`); }
    return { ...m, ...st, score: Math.min(100, Math.round(score)), reasons };
  });
  // Exclude mentors this mentee is already connected with or waiting on.
  const existing = new Set(all(`SELECT mentor_id FROM mentorship_requests WHERE mentee_id = ? AND status IN ('pending','accepted')`, menteeId).map(r => r.mentor_id));
  return scored.filter(m => !existing.has(m.id)).sort((a, b) => b.score - a.score).slice(0, limit);
}

// ---------- Session booking ----------
const toMinutes = (hhmm) => { const [h, m] = hhmm.split(':').map(Number); return h * 60 + m; };
const pad = (n) => String(n).padStart(2, '0');
function nowLocal() {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

// Returns an error message, or null if the slot can be booked.
function validateBooking({ mentorId, menteeId, date, time, duration }) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '') || !/^\d{2}:\d{2}$/.test(time || '')) return 'Choose a valid date and time.';
  if (![30, 45, 60].includes(duration)) return 'Sessions can be 30, 45, or 60 minutes.';
  const start = `${date} ${time}`;
  if (start <= nowLocal()) return 'Pick a time in the future.';
  const [y, mo, d] = date.split('-').map(Number);
  const dt = new Date(y, mo - 1, d);
  if (isNaN(dt) || dt.getMonth() !== mo - 1) return 'That date does not exist.';
  const maxAhead = new Date(); maxAhead.setDate(maxAhead.getDate() + 90);
  if (dt > maxAhead) return 'Sessions can be booked up to 90 days ahead.';

  const startMin = toMinutes(time), endMin = startMin + duration;
  const slots = all('SELECT * FROM availability WHERE mentor_id = ? AND weekday = ?', mentorId, dt.getDay());
  const fits = slots.some(s => startMin >= toMinutes(s.start_time) && endMin <= toMinutes(s.end_time));
  if (!fits) return 'That time is outside the mentor\'s weekly availability.';

  // Overlap check against both people's scheduled sessions on that day.
  const sameDay = all(`SELECT scheduled_at, duration_min FROM sessions
                       WHERE status = 'scheduled' AND substr(scheduled_at,1,10) = ?
                         AND (mentor_id IN (?, ?) OR mentee_id IN (?, ?))`,
    date, mentorId, menteeId, mentorId, menteeId);
  for (const s of sameDay) {
    const sStart = toMinutes(s.scheduled_at.slice(11, 16));
    const sEnd = sStart + s.duration_min;
    if (startMin < sEnd && sStart < endMin) return 'That time conflicts with another scheduled session.';
  }
  return null;
}

function meetingLink() {
  return `https://meet.jit.si/MentorshipMatch-${crypto.randomBytes(6).toString('hex')}`;
}

// Mark sessions whose end time has passed as completed.
function refreshSessionStatuses() {
  run(`UPDATE sessions SET status = 'completed'
       WHERE status = 'scheduled'
         AND datetime(scheduled_at, '+' || duration_min || ' minutes') < datetime('now','localtime')`);
}

// ---------- Mentor "class cards" ----------
// One query that returns everything a mentor card shows. extraWhere/params narrow it.
function mentorCards(viewerId, extraWhere = '', params = [], orderLimit = 'ORDER BY avg_rating DESC NULLS LAST, review_count DESC') {
  return all(`SELECT u.id, u.name, p.headline, p.job_title, p.company, p.industry, p.interests, p.avatar_color,
                p.years_experience, p.accepting, p.max_mentees,
                (SELECT ROUND(AVG(rating),1) FROM reviews r WHERE r.reviewee_id = u.id AND r.hidden = 0) AS avg_rating,
                (SELECT COUNT(*) FROM reviews r WHERE r.reviewee_id = u.id AND r.hidden = 0) AS review_count,
                (SELECT COUNT(*) FROM mentorship_requests m WHERE m.mentor_id = u.id AND m.status IN ('accepted','ended')) AS mentee_count,
                (SELECT COUNT(*) FROM sessions s WHERE s.mentor_id = u.id AND s.status = 'completed') AS session_count,
                EXISTS (SELECT 1 FROM saved_mentors sm WHERE sm.mentee_id = ? AND sm.mentor_id = u.id) AS saved
              FROM users u JOIN profiles p ON p.user_id = u.id
              WHERE u.role = 'mentor' AND u.status = 'active' ${extraWhere} ${orderLimit}`, viewerId, ...params);
}

// ---------- Badges ----------
// Each badge is computed live from the database, so it can never drift out of sync.
function badges(user) {
  const has = (sql, ...p) => !!one(sql, ...p);
  const id = user.id;
  const profile = one('SELECT * FROM profiles WHERE user_id = ?', id) || {};
  const list = user.role === 'mentor' ? [
    { key: 'profile', icon: 'idcard', title: 'Complete Your Profile', hint: 'Add a headline, bio and topics', link: '/profile/edit', done: !!(profile.headline && profile.bio && profile.interests) },
    { key: 'availability', icon: 'calendar', title: 'Set Your Availability', hint: 'Add weekly times students can book', link: '/availability', done: has('SELECT 1 FROM availability WHERE mentor_id = ?', id) },
    { key: 'accept', icon: 'handshake', title: 'Accept a Mentee', hint: 'Respond to a mentorship request', link: '/requests', done: has(`SELECT 1 FROM mentorship_requests WHERE mentor_id = ? AND status IN ('accepted','ended')`, id) },
    { key: 'session', icon: 'video', title: 'Host a Session', hint: 'Meet with a mentee by video or chat', link: '/sessions', done: has(`SELECT 1 FROM sessions WHERE mentor_id = ? AND status = 'completed'`, id) },
    { key: 'resume', icon: 'doc', title: 'Review a Resume', hint: 'Give a mentee resume feedback', link: '/resume', done: has(`SELECT 1 FROM resume_reviews WHERE mentor_id = ? AND status = 'completed'`, id) },
    { key: 'forum', icon: 'chat', title: 'Join the Conversation', hint: 'Answer a question in the forums', link: '/forums', done: has('SELECT 1 FROM forum_posts WHERE user_id = ? UNION SELECT 1 FROM forum_replies WHERE user_id = ?', id, id) },
  ] : [
    { key: 'save', icon: 'bookmark', title: 'Save a Mentor', hint: 'Bookmark a mentor you like', link: '/mentors', done: has('SELECT 1 FROM saved_mentors WHERE mentee_id = ?', id) },
    { key: 'request', icon: 'mail', title: 'Request a Mentor', hint: 'Send your first mentorship request', link: '/mentors', done: has('SELECT 1 FROM mentorship_requests WHERE mentee_id = ?', id) },
    { key: 'session', icon: 'video', title: 'Book Your First Session', hint: 'Meet a mentor by video or chat', link: '/requests', done: has('SELECT 1 FROM sessions WHERE mentee_id = ?', id) },
    { key: 'review', icon: 'star', title: 'Leave a Review', hint: 'Rate a session you attended', link: '/sessions', done: has('SELECT 1 FROM reviews WHERE reviewer_id = ?', id) },
    { key: 'resume', icon: 'doc', title: 'Get Resume Feedback', hint: 'Ask a mentor to review your resume', link: '/resume/new', done: has('SELECT 1 FROM resume_reviews WHERE mentee_id = ?', id) },
    { key: 'forum', icon: 'chat', title: 'Join the Conversation', hint: 'Post or reply in a forum', link: '/forums', done: has('SELECT 1 FROM forum_posts WHERE user_id = ? UNION SELECT 1 FROM forum_replies WHERE user_id = ?', id, id) },
  ];
  return list;
}

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const INDUSTRIES = ['Technology', 'Healthcare', 'Business & Finance', 'Engineering', 'Law & Government',
  'Education', 'Arts & Design', 'Science & Research', 'Media & Communications', 'Trades & Manufacturing'];

// Visual identity for each field: used for tiles, card thumbnails and chips.
const INDUSTRY_META = {
  'Technology':             { icon: 'laptop', slug: 'technology',  from: '#1E4FD8', to: '#1E4FD8', ink: '#FFFFFF' },
  'Healthcare':             { icon: 'stethoscope', slug: 'healthcare',  from: '#DCE8FF', to: '#DCE8FF', ink: '#1E2026' },
  'Business & Finance':     { icon: 'chart', slug: 'business',    from: '#2B2E36', to: '#2B2E36', ink: '#FFFFFF' },
  'Engineering':            { icon: 'gear', slug: 'engineering', from: '#3A63DD', to: '#3A63DD', ink: '#FFFFFF' },
  'Law & Government':       { icon: 'scale', slug: 'law',         from: '#0E2A78', to: '#0E2A78', ink: '#FFFFFF' },
  'Education':              { icon: 'book', slug: 'education',   from: '#D9F77A', to: '#D9F77A', ink: '#1E2026' },
  'Arts & Design':          { icon: 'palette', slug: 'arts',        from: '#B9CFFA', to: '#B9CFFA', ink: '#1E2026' },
  'Science & Research':     { icon: 'flask', slug: 'science',     from: '#EEF4FF', to: '#EEF4FF', ink: '#1E2026' },
  'Media & Communications': { icon: 'mic', slug: 'media',       from: '#1741B8', to: '#1741B8', ink: '#FFFFFF' },
  'Trades & Manufacturing': { icon: 'wrench', slug: 'trades',      from: '#E6F9B0', to: '#E6F9B0', ink: '#1E2026' },
};
const industryMeta = (name) => INDUSTRY_META[name] || { icon: 'sparkle', slug: 'mentor', from: '#1E4FD8', to: '#1E4FD8', ink: '#FFFFFF' };

// ---- Profile completeness --------------------------------------------------
// A half-filled profile gets worse matches and fewer replies, so the dashboard
// shows how complete it is and what the next useful step would be. Each role is
// scored against the fields that actually matter for that role.
const COMPLETENESS_FIELDS = {
  mentee: [
    ['headline', 'Add a headline', (p) => !!p.headline],
    ['bio', 'Write a short bio', (p) => (p.bio || '').length >= 40],
    ['industry', 'Choose the field you are interested in', (p) => !!p.industry],
    ['interests', 'Add at least three interests', (p) => tags(p.interests).length >= 3],
    ['career_goals', 'Describe your career goals', (p) => (p.career_goals || '').length >= 40],
    ['school', 'Add your school', (p) => !!p.school],
    ['education_level', 'Set your education level', (p) => !!p.education_level],
  ],
  mentor: [
    ['headline', 'Add a headline', (p) => !!p.headline],
    ['bio', 'Write a short bio', (p) => (p.bio || '').length >= 40],
    ['industry', 'Choose your field', (p) => !!p.industry],
    ['job_title', 'Add your job title', (p) => !!p.job_title],
    ['company', 'Add where you work', (p) => !!p.company],
    ['interests', 'List at least three skills you can help with', (p) => tags(p.interests).length >= 3],
    ['years_experience', 'Add your years of experience', (p) => Number(p.years_experience) > 0],
    ['availability', 'Publish at least one weekly time slot', (p) => Number(p.slot_count) > 0],
  ],
};

function profileCompleteness(user) {
  const role = user.role === 'mentor' ? 'mentor' : 'mentee';
  const checks = COMPLETENESS_FIELDS[role];
  const profile = one(
    `SELECT p.*, (SELECT COUNT(*) FROM availability a WHERE a.mentor_id = p.user_id) AS slot_count
       FROM profiles p WHERE p.user_id = ?`, user.id
  ) || {};
  const done = checks.filter(([, , test]) => test(profile));
  const missing = checks.filter(([, , test]) => !test(profile)).map(([key, label]) => ({ key, label }));
  return {
    percent: Math.round((done.length / checks.length) * 100),
    done: done.length,
    total: checks.length,
    missing,
    next: missing[0] || null,
  };
}

// ---- Skill endorsements ----------------------------------------------------
// Endorsing is limited to people who have actually met, so the count means
// something. The database's composite primary key prevents duplicates.
function hasCompletedSessionTogether(aId, bId) {
  return !!one(
    `SELECT 1 FROM sessions WHERE status = 'completed'
       AND ((mentor_id = ? AND mentee_id = ?) OR (mentor_id = ? AND mentee_id = ?))`,
    aId, bId, bId, aId
  );
}

// Endorsement counts for the skills listed on someone's profile, highest first,
// plus whether the viewer has already endorsed each one.
function endorsementsFor(personId, viewerId) {
  const profile = one('SELECT interests FROM profiles WHERE user_id = ?', personId) || {};
  const skills = tags(profile.interests);
  if (!skills.length) return [];
  const rows = all(
    `SELECT skill, COUNT(*) AS n,
            SUM(CASE WHEN endorser_id = ? THEN 1 ELSE 0 END) AS mine
       FROM endorsements WHERE endorsee_id = ? GROUP BY skill COLLATE NOCASE`,
    viewerId || 0, personId
  );
  const bySkill = new Map(rows.map((r) => [r.skill.toLowerCase(), r]));
  return skills
    .map((skill) => {
      const row = bySkill.get(skill.toLowerCase()) || { n: 0, mine: 0 };
      return { skill, count: row.n, endorsedByViewer: !!row.mine };
    })
    .sort((a, b) => b.count - a.count);
}

// ---- Content visibility ----------------------------------------------------
// Members choose who can see what they post. Every rule lives here so that a
// route, a search result and a template can never disagree about who may read
// something: each of them asks these functions.

// Are these two people working together? Used by every visibility rule below.
function isConnected(aId, bId) {
  if (!aId || !bId) return false;
  if (Number(aId) === Number(bId)) return true;
  return !!one(
    `SELECT 1 FROM mentorship_requests
      WHERE status = 'accepted'
        AND ((mentee_id = ? AND mentor_id = ?) OR (mentee_id = ? AND mentor_id = ?))`,
    aId, bId, bId, aId
  );
}

// A private question is readable by its author, by the mentors that author is
// connected to, and by admins. Everyone else is not told it exists.
function canSeeQuestion(viewer, question) {
  if (!viewer || !question) return false;
  if (question.visibility === 'public') return true;
  if (viewer.role === 'admin') return true;
  if (Number(question.user_id) === Number(viewer.id)) return true;
  return viewer.role === 'mentor' && isConnected(viewer.id, question.user_id);
}

// A student may hide their profile from people they are not working with.
// Mentors are always listed, otherwise no one could find them.
function canSeeProfile(viewer, owner) {
  if (!viewer || !owner) return false;
  if ((owner.visibility || 'public') === 'public') return true;
  if (viewer.role === 'admin') return true;
  return isConnected(viewer.id, owner.user_id ?? owner.id);
}

// SQL fragment for list queries: the questions this viewer is allowed to see.
// Returns the clause and its parameters so callers can splice it into a query
// without building SQL by hand.
function visibleQuestionsClause(viewer) {
  if (viewer && viewer.role === 'admin') return { sql: '1 = 1', params: [] };
  if (!viewer) return { sql: "q.visibility = 'public'", params: [] };
  return {
    sql: `(q.visibility = 'public' OR q.user_id = ? OR (? = 'mentor' AND EXISTS (
            SELECT 1 FROM mentorship_requests mr WHERE mr.status = 'accepted'
              AND mr.mentor_id = ? AND mr.mentee_id = q.user_id)))`,
    params: [viewer.id, viewer.role, viewer.id],
  };
}

module.exports = {
  industryMeta, INDUSTRY_META,
  notify, screenContent, autoFlag, recommendMentors, mentorStats, tags,
  validateBooking, meetingLink, mentorCards, badges, refreshSessionStatuses, nowLocal, WEEKDAYS, INDUSTRIES,
  isConnected, canSeeQuestion, canSeeProfile, visibleQuestionsClause,
  profileCompleteness, endorsementsFor, hasCompletedSessionTogether,
};
