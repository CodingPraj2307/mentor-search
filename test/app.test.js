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
  const res = await fetch(base + '/login', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'email=a&password=b' });
  assert.equal(res.status, 403);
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
