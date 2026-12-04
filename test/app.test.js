// End-to-end tests: boots the app against a throwaway database and walks
// through every major feature as a student, a mentor and an admin.
// Run with: npm test
const os = require('os');
const path = require('path');
const fs = require('fs');
const test = require('node:test');
const assert = require('node:assert');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-test-'));
process.env.DB_PATH = path.join(tmp, 'test.db');
const app = require('../server');

let server, base;
test.before(() => new Promise(r => { server = app.listen(0, () => { base = `http://localhost:${server.address().port}`; r(); }); }));
test.after(() => { server.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

// Minimal browser: keeps cookies and pulls the CSRF token out of pages.
function client() {
  let cookie = '';
  let csrf = '';
  async function req(method, url, form) {
    const opts = { method, redirect: 'manual', headers: { cookie } };
    if (form) {
      opts.headers['content-type'] = 'application/x-www-form-urlencoded';
      const body = new URLSearchParams({ _csrf: csrf });
      for (const [k, v] of Object.entries(form)) [].concat(v).forEach(x => body.append(k, x));
      opts.body = body.toString();
    }
    const res = await fetch(base + url, opts);
    const set = res.headers.getSetCookie();
    if (set.length) cookie = set.map(c => c.split(';')[0]).join('; ');
    const text = await res.text();
    const m = text.match(/name="_csrf" value="([a-f0-9]+)"/);
    if (m) csrf = m[1];
    return { status: res.status, location: res.headers.get('location'), text };
  }
  return {
    get: (u) => req('GET', u),
    post: (u, f) => req('POST', u, f || {}),
    async login(email) { await req('GET', '/login'); return req('POST', '/login', { email, password: 'Demo1234' }); },
  };
}
const demo = (n) => `${n}@demo.mentorshipmatch.org`;

test('public pages load', async () => {
  const c = client();
  for (const u of ['/', '/login', '/register', '/guidelines']) assert.equal((await c.get(u)).status, 200, u);
  assert.equal((await c.get('/nope')).status, 404);
  const dash = await c.get('/dashboard');
  assert.equal(dash.status, 302);
  assert.equal(dash.location, '/login');
});

test('registration validates input and creates an account', async () => {
  const c = client();
  await c.get('/register');
  const bad = await c.post('/register', { name: 'X', email: 'bad', role: 'mentee', password: 'short', confirm: 'nope' });
  assert.equal(bad.status, 400);
  assert.match(bad.text, /valid email/);
  assert.match(bad.text, /Password needs/);
  const dup = await c.post('/register', { name: 'Dup', email: demo('aiden'), role: 'mentee', password: 'Passw0rd!', confirm: 'Passw0rd!', agree: '1' });
  assert.match(dup.text, /already exists/);
  const ok = await c.post('/register', { name: 'Test Student', email: 'new@student.test', role: 'mentee', industry: 'Technology',
    education_level: 'High School', password: 'Passw0rd!', confirm: 'Passw0rd!', agree: '1' });
  assert.equal(ok.location, '/welcome');
  assert.equal((await c.get('/welcome')).status, 200);
  // New students are sent through the pick-3 onboarding before the dashboard
  assert.equal((await c.get('/dashboard')).location, '/onboarding');
  assert.equal((await c.get('/onboarding')).status, 200);
  const few = await c.post('/onboarding', { fields: ['Technology', 'Healthcare'] });
  assert.equal(few.location, '/onboarding');
  const picked = await c.post('/onboarding', { fields: ['Technology', 'Engineering', 'Science & Research'], skills: ['robotics'] });
  assert.equal(picked.location, '/onboarding/match');
  assert.match((await c.get('/onboarding/match')).text, /Save a Mentor/);
  const dash = await c.get('/dashboard');
  assert.equal(dash.status, 200);
  assert.match(dash.text, /Explore by/);
});

test('login rejects wrong passwords and blocks CSRF-less posts', async () => {
  const c = client();
  await c.get('/login');
  const r = await c.post('/login', { email: demo('aiden'), password: 'wrong' });
  assert.equal(r.status, 401);
  // A POST with a session but a wrong token is a forged request: 403.
  const forged = await fetch(base + '/login', {
    method: 'POST', redirect: 'manual',
    headers: { 'content-type': 'application/x-www-form-urlencoded', cookie: 'mm.sid=s%3Anot-a-real-session' },
    body: 'email=a&password=b&_csrf=wrong',
  });
  assert.equal(forged.status, 403);

  // A POST with no cookie at all is blocked too, but is reported as cookies
  // being turned off, which is what it almost always is.
  const noCookie = await fetch(base + '/login', {
    method: 'POST', redirect: 'manual',
    headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'email=a&password=b',
  });
  assert.equal(noCookie.status, 401);
  assert.match(await noCookie.text(), /Cookies are turned off/);
});

test('role-based access control', async () => {
  const c = client();
  await c.login(demo('aiden'));
  assert.equal((await c.get('/admin')).status, 403);
  assert.equal((await c.get('/availability')).status, 403);
});

test('student flow: profile, recommendations, request, booking, chat, review, resume', async () => {
  const s = client();
  await s.login(demo('aiden'));
  const dash = await s.get('/dashboard');
  assert.match(dash.text, /Recommended for you/i);
  assert.match(dash.text, /% match|match<\/small>/);

  const prof = await s.post('/profile/edit', { name: 'Aiden Brooks', headline: 'Junior coder', bio: 'I like building apps.',
    industry: 'Technology', education_level: 'High School', interests: 'computer science, ai', career_goals: 'Software engineer', email_notifications: '1', accepting: '1' });
  assert.match(prof.location, /^\/users\//);
  const blocked = await s.post('/profile/edit', { name: 'Aiden Brooks', bio: 'text me at 555-123-4567', industry: 'Technology' });
  assert.equal(blocked.status, 400);

  const search = await s.get('/mentors?q=robotics');
  assert.match(search.text, /David Okafor/);
  assert.doesNotMatch(search.text.split('All mentors')[1] || search.text, /Hannah Kim/);
  const filtered = await s.get('/mentors?industry=Healthcare');
  assert.match(filtered.text, /Marcus Bell/);

  // Request a new mentor (Hannah, Arts & Design)
  const hannahId = (await s.get('/mentors?q=Hannah')).text.match(/href="\/users\/(\d+)"[^>]*>(?:(?!<article)[\s\S]){0,900}?Hannah Kim/)[1];
  await s.get(`/users/${hannahId}`);
  const short = await s.post(`/mentors/${hannahId}/request`, { message: 'hi' });
  assert.equal(short.status, 302);
  await s.post(`/mentors/${hannahId}/request`, { message: 'Hi Hannah, I would love help building a design portfolio for college.' });
  const p = await s.get(`/users/${hannahId}`);
  assert.match(p.text, /Request pending/i);
  // Booking blocked until accepted
  const early = await s.get(`/sessions/book/${hannahId}`);
  assert.equal(early.location, `/users/${hannahId}`);

  // Mentor accepts
  const m = client();
  await m.login(demo('hannah'));
  const reqs = await m.get('/requests');
  const reqId = reqs.text.match(/\/requests\/(\d+)\/respond/)[1];
  await m.post(`/requests/${reqId}/respond`, { decision: 'accept' });
  assert.match((await m.get('/requests')).text, /pill-accepted/);

  // Student books an open slot
  const book = await s.get(`/sessions/book/${hannahId}`);
  assert.equal(book.status, 200);
  const [, date, time] = book.text.match(/data-date="([\d-]+)" data-time="([\d:]+)"/);
  const outside = await s.post(`/sessions/book/${hannahId}`, { date, time: '23:30', duration: '30', format: 'video', topic: 'Portfolio review' });
  assert.equal(outside.status, 400, outside.location);
  assert.match(outside.text, /outside the mentor/);
  const booked = await s.post(`/sessions/book/${hannahId}`, { date, time, duration: '30', format: 'video', topic: 'Portfolio review' });
  assert.match(booked.location, /^\/sessions\/\d+$/);
  const conflict = await s.post(`/sessions/book/${hannahId}`, { date, time, duration: '30', format: 'chat', topic: 'Second session' });
  assert.match(conflict.text, /conflicts/);
  const room = await s.get(booked.location);
  assert.match(room.text, /meet\.jit\.si/);

  // Chat + auto moderation
  await s.post(`${booked.location}/messages`, { body: 'Hello Hannah!' });
  await s.post(`${booked.location}/messages`, { body: 'add me on snapchat' });
  const msgs = await s.get(`${booked.location}/messages.json`);
  assert.equal(JSON.parse(msgs.text).messages.length, 2);
  const outsider = client();
  await outsider.login(demo('maya'));
  assert.equal((await outsider.get(booked.location)).status, 404);

  // Review a completed session (seeded past session with Priya not yet reviewed? use Lucas/David pair)
  const lucas = client();
  await lucas.login(demo('lucas'));
  const sessions = await lucas.get('/sessions');
  assert.match(sessions.text, /Choosing an engineering major/);
  const david = client();
  await david.login(demo('david'));
  const dlist = await david.get('/sessions');
  const pastId = dlist.text.match(/href="\/sessions\/(\d+)#review"/)[1];
  await david.get(`/sessions/${pastId}`);
  await david.post(`/sessions/${pastId}/review`, { rating: '5', comment: 'Lucas asked thoughtful questions.' });
  const again = await david.post(`/sessions/${pastId}/review`, { rating: '4', comment: 'Duplicate review attempt.' });
  assert.equal(again.status, 302);
  assert.match((await david.get(`/sessions/${pastId}`)).text, /Your review/);

  // Resume review
  await s.get(`/resume/new?mentor=${hannahId}`);
  const rr = await s.post('/resume', { mentor_id: hannahId, target_role: 'Design internship',
    resume_text: 'AIDEN BROOKS\n'.padEnd(150, 'Experience and projects. '), questions: 'Is this good?' });
  assert.match(rr.location, /^\/resume\/\d+$/);
  await m.get(rr.location);
  await m.post(`${rr.location}/feedback`, { score: '4', feedback: 'Strong start. Add measurable outcomes to each project and a link.' });
  assert.match((await s.get(rr.location)).text, /Strong start/);

  // Notifications and email outbox
  assert.match((await s.get('/notifications')).text, /accepted your mentorship request/);
});

test('forums: post, reply, auto-flag', async () => {
  const s = client();
  await s.login(demo('zoe'));
  await s.get('/forums');
  const post = await s.post('/forums/1/posts', { title: 'Internship advice?', body: 'How do I find my first internship?' });
  assert.match(post.location, /^\/forums\/post\/\d+$/);
  await s.get(post.location);
  await s.post(`${post.location}/replies`, { body: 'Venmo me $20 and I will tell you' });
  const a = client();
  await a.login(demo('admin'));
  assert.match((await a.get('/admin/reports')).text, /mentions money transfer/);
});

test('admin: dashboard, reports, suspend user, role change, audit log', async () => {
  const a = client();
  const login = await a.login(demo('admin'));
  assert.equal(login.location, '/admin');
  for (const u of ['/admin', '/admin/users', '/admin/reports', '/admin/sessions', '/admin/emails', '/admin/audit']) {
    assert.equal((await a.get(u)).status, 200, u);
  }
  assert.match((await a.get('/admin/emails')).text, /New mentorship request/);

  // Report a user as a student, then admin resolves by hiding/suspending
  const zoe = client();
  await zoe.login(demo('zoe'));
  await zoe.get('/report?type=user&id=2');
  await zoe.post('/report', { target_type: 'user', target_id: '2', reason: 'Spam or scam', details: 'test' });

  const reports = await a.get('/admin/reports');
  const reportId = reports.text.match(/\/admin\/reports\/(\d+)"/)[1];
  await a.post(`/admin/reports/${reportId}`, { action: 'resolve', notes: 'Reviewed' });
  assert.match((await a.get('/admin/reports?status=resolved')).text, new RegExp(`#${reportId}`));

  // Suspend Noah: he can no longer log in
  const users = await a.get('/admin/users?q=noah');
  const noahId = users.text.match(/href="\/users\/(\d+)"><strong>Noah Patel/)[1];
  await a.post(`/admin/users/${noahId}/status`, { status: 'suspended' });
  const noah = client();
  const r = await noah.login(demo('noah'));
  assert.equal(r.status, 401);
  assert.match(r.text, /suspended/);
  await a.post(`/admin/users/${noahId}/status`, { status: 'active' });
  assert.equal((await noah.login(demo('noah'))).status, 302);

  // Role change + audit trail
  await a.post(`/admin/users/${noahId}/role`, { role: 'mentor' });
  const audit = await a.get('/admin/audit');
  assert.match(audit.text, /Suspended user/);
  assert.match(audit.text, /Changed role/);

  // Delete requires typing the email
  await a.post(`/admin/users/${noahId}/delete`, { confirm_email: 'wrong' });
  assert.match((await a.get('/admin/users?q=noah')).text, /Noah Patel/);
});

// Career questions, and the rule that decides who may read one. These are the
// checks that matter most: a private question must not leak through the list,
// through a direct URL, or through site-wide search.
test('questions: ask, answer, accept, and keep private ones private', async () => {
  const aiden = client();
  await aiden.login(demo('aiden'));
  await aiden.get('/questions/ask');   // loads the form, which carries a fresh CSRF token

  // Ask one public and one private question.
  let r = await aiden.post('/questions', {
    title: 'Which internships are worth applying to as a sophomore?',
    body: 'I keep seeing postings that want three years of experience for an internship.',
    industry: 'Technology', visibility: 'public',
  });
  assert.equal(r.status, 302);
  const publicId = r.location.split('/').pop();

  r = await aiden.post('/questions', {
    title: 'How do I tell my parents I am changing my major?',
    body: 'They are expecting me to go pre-med and I want to study design instead.',
    industry: 'Arts & Design', visibility: 'private',
  });
  const privateId = r.location.split('/').pop();

  // Validation rejects a too-short question.
  r = await aiden.post('/questions', { title: 'help', body: 'short', industry: 'Technology', visibility: 'public' });
  assert.equal(r.status, 400);
  assert.match(r.text, /at least 10 characters/);

  // The author sees both; the private one is labeled.
  const list = await aiden.get('/questions');
  assert.match(list.text, /Which internships are worth applying/);
  assert.match(list.text, /changing my major/);

  // A different student sees only the public one, and a direct hit is a 404
  // rather than a "forbidden" page that would confirm the question exists.
  const maya = client();
  await maya.login(demo('maya'));
  const mayaList = await maya.get('/questions');
  assert.match(mayaList.text, /Which internships are worth applying/);
  assert.doesNotMatch(mayaList.text, /changing my major/);
  assert.equal((await maya.get(`/questions/${privateId}`)).status, 404);
  // The search page echoes the query back in its heading, so check the result
  // count and the absence of a link to the question rather than the raw text.
  const mayaSearch = await maya.get('/search?q=changing+my+major');
  assert.match(mayaSearch.text, /0 results for/);
  assert.doesNotMatch(mayaSearch.text, new RegExp(`href="/questions/${privateId}"`));

  // A mentor who is not connected to Aiden also cannot see it.
  const james = client();
  await james.login(demo('james'));
  assert.equal((await james.get(`/questions/${privateId}`)).status, 404);

  // Aiden's own mentor can, and can answer it.
  const priya = client();
  await priya.login(demo('priya'));
  assert.equal((await priya.get(`/questions/${privateId}`)).status, 200);
  r = await priya.post(`/questions/${privateId}/answers`, {
    body: 'Lead with what you want to build, not with what you are leaving behind.',
  });
  assert.equal(r.status, 302);

  // Only the asker may accept an answer, and only one answer can hold the mark.
  const shown = await aiden.get(`/questions/${privateId}`);
  const answerId = shown.text.match(/id="answer-(\d+)"/)[1];
  assert.equal((await priya.post(`/questions/${privateId}/accept/${answerId}`)).status, 302);
  assert.doesNotMatch((await aiden.get(`/questions/${privateId}`)).text, /the answer that helped/);
  await aiden.post(`/questions/${privateId}/accept/${answerId}`);
  assert.match((await aiden.get(`/questions/${privateId}`)).text, /the answer that helped/);

  // Switching a question to private hides it from everyone else immediately.
  await aiden.post(`/questions/${publicId}/visibility`, { visibility: 'private' });
  assert.doesNotMatch((await maya.get('/questions')).text, /Which internships are worth applying/);
  assert.equal((await maya.get(`/questions/${publicId}`)).status, 404);
});

test('search covers mentors, questions and forums, and respects visibility', async () => {
  const aiden = client();
  await aiden.login(demo('aiden'));

  // An empty query is a valid page, not an error.
  assert.equal((await aiden.get('/search')).status, 200);

  // Mentors are findable by name, field and job title.
  const byName = await aiden.get('/search?q=Priya');
  assert.match(byName.text, /Priya Raman/);
  assert.match((await aiden.get('/search?q=Healthcare')).text, /result/);

  // A query that matches nothing says so rather than erroring.
  assert.match((await aiden.get('/search?q=zzzznotathing')).text, /Nothing matched/);

  // LIKE wildcards in the query are escaped, so "%" does not match everything.
  const wild = await aiden.get('/search?q=%25');
  assert.equal(wild.status, 200);
  assert.match(wild.text, /Nothing matched/);

  // Signed-out visitors are sent to the login page.
  const anon = client();
  const out = await anon.get('/search?q=Priya');
  assert.equal(out.status, 302);
});

test('sensitive data: resumes are encrypted at rest and still readable in the app', async () => {
  const { one } = require('../db');
  const { isEncrypted, decryptField, encryptField } = require('../lib/field-crypto');

  const aiden = client();
  await aiden.login(demo('aiden'));
  await aiden.get('/resume/new');
  // Trailing whitespace matters here: the route trims before storing, so the
  // expected value has to be trimmed too.
  const resume = ('TEST CANDIDATE\nLakeview High School\n\nEXPERIENCE\n' + 'Shelved books at the public library. '.repeat(4)).trim();
  const r = await aiden.post('/resume', {
    mentor_id: String(one(`SELECT id FROM users WHERE email = ?`, demo('priya')).id),
    target_role: 'Library Page', resume_text: resume, questions: 'Is this too short?',
  });
  assert.equal(r.status, 302);

  // What landed in the database must not be the resume itself.
  const row = one(`SELECT resume_text FROM resume_reviews WHERE target_role = 'Library Page'`);
  assert.ok(isEncrypted(row.resume_text), 'resume should be stored encrypted');
  assert.doesNotMatch(row.resume_text, /TEST CANDIDATE/);
  assert.equal(decryptField(row.resume_text), resume);

  // The mentor still reads the real text through the app.
  const priya = client();
  await priya.login(demo('priya'));
  assert.match((await priya.get(r.location)).text, /TEST CANDIDATE/);

  // Tampered ciphertext fails closed rather than returning altered text.
  const bad = encryptField('secret').slice(0, -4) + 'AAAA';
  assert.match(decryptField(bad), /could not be decrypted/);

  // Rows written before encryption existed are still readable.
  assert.equal(decryptField('an old plain-text resume'), 'an old plain-text resume');
});

test('session state: a browser with no cookies is told why login fails', async () => {
  // No cookie jar at all, which is what a browser with cookies blocked sends.
  const res = await fetch(base + '/login', {
    method: 'POST', redirect: 'manual',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ email: demo('aiden'), password: 'Demo1234' }).toString(),
  });
  const text = await res.text();
  assert.equal(res.status, 401);
  assert.match(text, /Cookies are turned off/);
});

test('endorsements: only after a completed session, and never your own skills', async () => {
  const { one } = require('../db');
  const aiden = client();
  await aiden.login(demo('aiden'));
  const priyaId = one('SELECT id FROM users WHERE email = ?', demo('priya')).id;
  const jamesId = one('SELECT id FROM users WHERE email = ?', demo('james')).id;
  const aidenId = one('SELECT id FROM users WHERE email = ?', demo('aiden')).id;

  // Aiden and Priya have completed sessions in the demo data, so the button shows.
  const priyaPage = await aiden.get(`/users/${priyaId}`);
  assert.match(priyaPage.text, /Endorse/);
  const skill = priyaPage.text.match(/name="skill" value="([^"]+)"/)[1];

  await aiden.post(`/users/${priyaId}/endorse`, { skill });
  assert.equal(one('SELECT COUNT(*) n FROM endorsements WHERE endorsee_id = ?', priyaId).n, 1);

  // Endorsing again removes it (the button is a toggle), and the composite
  // primary key means it can never be recorded twice anyway.
  await aiden.post(`/users/${priyaId}/endorse`, { skill });
  assert.equal(one('SELECT COUNT(*) n FROM endorsements WHERE endorsee_id = ?', priyaId).n, 0);

  // No completed session with James, so endorsing him is refused.
  await aiden.post(`/users/${jamesId}/endorse`, { skill: 'law' });
  assert.equal(one('SELECT COUNT(*) n FROM endorsements WHERE endorsee_id = ?', jamesId).n, 0);

  // You cannot endorse yourself.
  await aiden.post(`/users/${aidenId}/endorse`, { skill: 'web development' });
  assert.equal(one('SELECT COUNT(*) n FROM endorsements WHERE endorsee_id = ?', aidenId).n, 0);

  // A skill the person does not list cannot be attached to their profile.
  await aiden.post(`/users/${priyaId}/endorse`, { skill: 'underwater basket weaving' });
  assert.equal(one(`SELECT COUNT(*) n FROM endorsements WHERE skill = 'underwater basket weaving'`).n, 0);
});

test('recommendations: a well-matched mentor scores near the top of the scale', async () => {
  const { one } = require('../db');
  const svc = require('../lib/services');
  const aiden = one('SELECT id FROM users WHERE email = ?', demo('aiden')).id;
  const recs = svc.recommendMentors(aiden, 5);

  assert.ok(recs.length, 'there should be mentors to recommend');
  // The point of this test: the feed is headed "Best matches for you", so the
  // best match has to actually look like one. Before the scoring was fixed,
  // shared interests were divided by the mentee's total tag count, and the
  // whole feed sat in the thirties.
  assert.ok(recs[0].score >= 70, `top match scored only ${recs[0].score}`);
  assert.ok(recs[0].reasons.length, 'a recommendation must explain itself');
  // Scores are ordered, and nothing exceeds the scale.
  for (let i = 1; i < recs.length; i++) assert.ok(recs[i].score <= recs[i - 1].score);
  assert.ok(recs.every((r) => r.score >= 0 && r.score <= 100));

  // Mentors the student is already working with are not re-recommended.
  const connected = one(
    `SELECT mentor_id FROM mentorship_requests WHERE mentee_id = ? AND status = 'accepted'`, aiden);
  if (connected) assert.ok(!recs.some((r) => r.id === connected.mentor_id));
});

test('admin reports: figures change with the range and export as CSV', async () => {
  const admin = client();
  await admin.login(demo('admin'));

  // The page renders for every range and names the window it covers.
  for (const days of [7, 30, 90, 0]) {
    const r = await admin.get(`/admin/analytics?days=${days}`);
    assert.equal(r.status, 200, `range ${days} should render`);
    assert.match(r.text, /Every figure is calculated from the database/);
  }

  // An all-time report must count at least as much as a 7-day one. This is the
  // check that would catch a date filter that silently does nothing.
  const week = await admin.get('/admin/analytics?days=7');
  const all = await admin.get('/admin/analytics?days=0');
  const members = (t) => Number(t.match(/<span class="stat-num">(\d+)<\/span><span>New members/)[1]);
  assert.ok(members(all.text) >= members(week.text));
  assert.ok(members(all.text) > 0, 'all-time should report the seeded members');

  // A bad range falls back rather than erroring.
  assert.equal((await admin.get('/admin/analytics?days=999')).status, 200);
  assert.equal((await admin.get('/admin/analytics?days=abc')).status, 200);

  // CSV export: right headers, right shape, and the export is audited.
  const csv = await admin.get('/admin/analytics.csv?report=summary&days=30');
  assert.equal(csv.status, 200);
  assert.match(csv.text, /Metric,Value/);
  assert.match(csv.text, /New members,\d+/);
  const mentorsCsv = await admin.get('/admin/analytics.csv?report=mentors&days=30');
  assert.match(mentorsCsv.text, /Mentor,Field,Sessions in range,Average rating,Reviews/);

  assert.match((await admin.get('/admin/audit')).text, /Exported report/);

  // Students and mentors cannot read the reports.
  const student = client();
  await student.login(demo('aiden'));
  assert.equal((await student.get('/admin/analytics')).status, 403);
  assert.equal((await student.get('/admin/analytics.csv')).status, 403);
});
