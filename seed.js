// Seeds the database with fictional demo data the first time the app runs.
// Run `npm run reset` to wipe and reseed.
const { one, run, transaction } = require('./db');
const { encryptField } = require('./lib/field-crypto');
const { hashPassword } = require('./lib/security');
const { INDUSTRIES } = require('./lib/services');

const DEMO_PASSWORD = 'Demo1234';

const pad = (n) => String(n).padStart(2, '0');
function dayOffset(days, hhmm) {
  const d = new Date(); d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${hhmm}`;
}

const mentors = [
  { name: 'Priya Raman', email: 'priya@demo.mentorshipmatch.org', industry: 'Technology', job_title: 'Senior Software Engineer', company: 'Brightline Labs', years: 9, school: 'Georgia Tech', headline: 'Building accessible web apps and helping first-gen students break into tech', interests: 'computer science, web development, ai, internships, women in tech', bio: 'I lead a front-end team that builds tools used by over two million people. I was the first in my family to go to college and I love helping students figure out internships, coding projects, and interview prep.', color: '#1E4FD8' },
  { name: 'Marcus Bell', email: 'marcus@demo.mentorshipmatch.org', industry: 'Healthcare', job_title: 'Emergency Medicine Physician', company: 'Riverside Regional Hospital', years: 12, school: 'Emory University', headline: 'ER doctor — ask me anything about the path to medical school', interests: 'medicine, biology, pre-med, research, public health', bio: 'Twelve years in emergency medicine. I mentor students considering medicine, nursing, and PA programs, and I am honest about what the long road actually looks like.', color: '#1741B8' },
  { name: 'Elena Vasquez', email: 'elena@demo.mentorshipmatch.org', industry: 'Business & Finance', job_title: 'Financial Analyst', company: 'Northgate Capital', years: 6, school: 'University of Texas', headline: 'Finance, budgeting, and starting your career on solid ground', interests: 'finance, accounting, entrepreneurship, investing, business', bio: 'I analyze mid-size companies for an investment firm. Before that I ran a small business in college. Happy to talk about finance careers, business competitions, and personal money skills.', color: '#2B2E36' },
  { name: 'David Okafor', email: 'david@demo.mentorshipmatch.org', industry: 'Engineering', job_title: 'Mechanical Engineer', company: 'Apex Robotics', years: 8, school: 'Purdue University', headline: 'Robotics engineer and former FIRST team captain', interests: 'engineering, robotics, cad, physics, manufacturing', bio: 'I design robotic arms for warehouse automation. I competed in FIRST Robotics in high school and now volunteer as a judge. Let\'s talk engineering majors, design projects, and co-ops.', color: '#4A72E8' },
  { name: 'Hannah Kim', email: 'hannah@demo.mentorshipmatch.org', industry: 'Arts & Design', job_title: 'UX Designer', company: 'Fieldnote Studio', years: 5, school: 'Rhode Island School of Design', headline: 'Product designer — portfolios, design school, and creative careers', interests: 'design, ux, art, portfolios, web development', bio: 'I design mobile apps for health startups. I review portfolios every week and can help you tell the story behind your work.', color: '#2B6CF0' },
  { name: 'James Whitfield', email: 'james@demo.mentorshipmatch.org', industry: 'Law & Government', job_title: 'Assistant District Attorney', company: 'Fulton County DA Office', years: 10, school: 'Howard University School of Law', headline: 'Prosecutor and mock trial coach', interests: 'law, public speaking, debate, government, policy', bio: 'I coach a high school mock trial team and have tried over 60 cases. I can help with law school planning, debate, and public speaking.', color: '#0B3AA6' },
  { name: 'Sofia Andersen', email: 'sofia@demo.mentorshipmatch.org', industry: 'Science & Research', job_title: 'Environmental Scientist', company: 'Coastal Research Institute', years: 7, school: 'University of Washington', headline: 'Field research, climate science, and getting into undergrad labs', interests: 'environmental science, biology, research, climate, data analysis', bio: 'I study coastal wetlands and spend half my year doing field work. I help students find research opportunities and science fair mentors.', color: '#0E2A78' },
  { name: 'Ryan Torres', email: 'ryan@demo.mentorshipmatch.org', industry: 'Technology', job_title: 'Cybersecurity Analyst', company: 'Sentinel Defense Group', years: 4, school: 'Kennesaw State University', headline: 'Cybersecurity, CTFs, and certifications', interests: 'cybersecurity, computer science, networking, internships', bio: 'I protect hospital networks from attacks. I started with CyberPatriot in high school — I can help you get into security through competitions and certs.', color: '#3A3D45' },
  { name: 'Grace Liu', email: 'grace@demo.mentorshipmatch.org', industry: 'Technology', job_title: 'Data Scientist', company: 'Meridian Health Analytics', years: 7, school: 'University of Illinois', headline: 'Data science, machine learning, and the math that actually matters', interests: 'ai, computer science, data analysis, research, internships', bio: 'I build models that help hospitals predict readmissions. I studied statistics and taught myself to code, so I am a good person to ask if you are worried you started late.', color: '#1E4FD8' },
  { name: 'Tomas Reyes', email: 'tomas@demo.mentorshipmatch.org', industry: 'Engineering', job_title: 'Civil Engineer', company: 'Harborline Infrastructure', years: 11, school: 'Cal Poly', headline: 'Bridges, public works, and what engineering looks like day to day', interests: 'engineering, cad, physics, manufacturing, public speaking', bio: 'I design pedestrian bridges and manage construction crews. Most students only hear about software engineering, so I like showing what the other branches do.', color: '#4A72E8' },
  { name: 'Naomi Clarke', email: 'naomi@demo.mentorshipmatch.org', industry: 'Healthcare', job_title: 'Registered Nurse, Pediatric ICU', company: 'St. Clare Children\'s Hospital', years: 9, school: 'Villanova University', headline: 'Nursing, patient care, and the health careers nobody tells you about', interests: 'medicine, biology, public health, pre-med, research', bio: 'I work nights in a pediatric ICU. Medicine is not only medical school, and I can walk you through nursing, respiratory therapy, and PA routes.', color: '#1741B8' },
  { name: 'Devin Walsh', email: 'devin@demo.mentorshipmatch.org', industry: 'Business & Finance', job_title: 'Startup Founder', company: 'Crate & Current', years: 5, school: 'Babson College', headline: 'Founded two companies, one of which failed well', interests: 'entrepreneurship, business, marketing, finance, public speaking', bio: 'My first company closed after fourteen months and I learned more from that than from the one that worked. Good person to talk to about business plans and pitch competitions.', color: '#2B2E36' },
  { name: 'Aisha Rahman', email: 'aisha@demo.mentorshipmatch.org', industry: 'Law & Government', job_title: 'Policy Analyst', company: 'State Office of Education', years: 6, school: 'American University', headline: 'Policy, government internships, and getting paid to care about rules', interests: 'policy, government, law, debate, public speaking', bio: 'I write education policy briefs for state legislators. If you like debate but are not sure you want to be a lawyer, there is a whole field for you.', color: '#0B3AA6' },
  { name: 'Marco Bianchi', email: 'marco@demo.mentorshipmatch.org', industry: 'Arts & Design', job_title: 'Motion Designer', company: 'Lumen Field Creative', years: 8, school: 'Savannah College of Art and Design', headline: 'Motion graphics, animation reels, and freelance survival', interests: 'design, art, portfolios, ux, media', bio: 'I animate title sequences and brand spots. I can review a reel honestly and explain how freelance rates and contracts actually work.', color: '#2B6CF0' },
];

const mentees = [
  { name: 'Aiden Brooks', email: 'aiden@demo.mentorshipmatch.org', level: 'High School', school: 'Lakeview High School', industry: 'Technology', interests: 'computer science, web development, ai, internships', goals: 'I want to major in computer science and land a software engineering internship by sophomore year of college.', color: '#3A63DD' },
  { name: 'Maya Johnson', email: 'maya@demo.mentorshipmatch.org', level: 'College', school: 'State University', industry: 'Healthcare', interests: 'medicine, biology, research, public health', goals: 'Pre-med junior preparing for the MCAT and looking for clinical research experience.', color: '#0B3AA6' },
  { name: 'Lucas Nguyen', email: 'lucas@demo.mentorshipmatch.org', level: 'High School', school: 'Westbrook Academy', industry: 'Engineering', interests: 'robotics, engineering, cad, physics', goals: 'Captain of my robotics team. I want to study mechanical engineering and work on autonomous systems.', color: '#2B2E36' },
  { name: 'Zoe Carter', email: 'zoe@demo.mentorshipmatch.org', level: 'College', school: 'Metro Community College', industry: 'Business & Finance', interests: 'entrepreneurship, finance, business, marketing', goals: 'I want to transfer to a four-year business program and eventually start my own company.', color: '#163FB5' },
  { name: 'Noah Patel', email: 'noah@demo.mentorshipmatch.org', level: 'High School', school: 'Lakeview High School', industry: 'Law & Government', interests: 'law, debate, public speaking, government', goals: 'I compete in debate and want to become a civil rights attorney.', color: '#163FB5' },
];

function seed() {
  if (one('SELECT COUNT(*) AS n FROM users').n > 0) return false;
  const pw = hashPassword(DEMO_PASSWORD);

  transaction(() => {
    // Signups are spread backwards over the past few months rather than all
    // landing at the moment the database is created. Otherwise the admin
    // reports show every member joining today while their mentorships and
    // sessions are dated weeks earlier, which reads as broken data. Mentors
    // join before the students they go on to mentor.
    const addUser = (name, email, role, daysAgo) =>
      Number(run(
        'INSERT INTO users (name, email, password_hash, role, created_at, last_login) VALUES (?, ?, ?, ?, ?, ?)',
        name, email, pw, role, dayOffset(-daysAgo, '19:05'), dayOffset(-1, '18:30')).lastInsertRowid);
    // Evenly spaced across a window, oldest first.
    const spread = (i, total, oldest, newest) =>
      Math.round(oldest - ((oldest - newest) * i) / Math.max(1, total - 1));

    const adminId = addUser('Site Administrator', 'admin@demo.mentorshipmatch.org', 'admin', 180);
    run(`INSERT INTO profiles (user_id, headline, bio, job_title, company) VALUES (?, ?, ?, ?, ?)`,
      adminId, 'Platform moderator', 'I keep MentorshipMatch safe and welcoming.', 'Program Coordinator', 'MentorshipMatch Nonprofit');

    const M = {};
    mentors.forEach((m, i) => {
      const id = addUser(m.name, m.email, 'mentor', spread(i, mentors.length, 165, 38));
      M[m.name.split(' ')[0]] = id;
      run(`INSERT INTO profiles (user_id, headline, bio, education_level, school, industry, job_title, company,
             years_experience, interests, location, max_mentees, avatar_color)
           VALUES (?, ?, ?, 'Professional', ?, ?, ?, ?, ?, ?, 'Remote', 5, ?)`,
        id, m.headline, m.bio, m.school, m.industry, m.job_title, m.company, m.years, m.interests, m.color);
      // Weekday evening + weekend availability
      run(`INSERT INTO availability (mentor_id, weekday, start_time, end_time) VALUES (?, 2, '17:00', '20:00')`, id);
      run(`INSERT INTO availability (mentor_id, weekday, start_time, end_time) VALUES (?, 4, '17:00', '20:00')`, id);
      run(`INSERT INTO availability (mentor_id, weekday, start_time, end_time) VALUES (?, 6, '10:00', '14:00')`, id);
    });

    const S = {};
    mentees.forEach((s, i) => {
      const id = addUser(s.name, s.email, 'mentee', spread(i, mentees.length, 70, 4));
      S[s.name.split(' ')[0]] = id;
      run(`INSERT INTO profiles (user_id, headline, bio, education_level, school, industry, interests, career_goals, avatar_color)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        id, `${s.level} student interested in ${s.industry}`, s.goals, s.level, s.school, s.industry, s.interests, s.goals, s.color);
    });

    // Mentorship connections
    const req = (mentee, mentor, status, msg) => run(
      `INSERT INTO mentorship_requests (mentee_id, mentor_id, message, status, created_at, responded_at)
       VALUES (?, ?, ?, ?, ?, ?)`, S[mentee], M[mentor], msg, status, dayOffset(-30, '10:00'),
      status === 'pending' ? null : dayOffset(-29, '12:00'));
    req('Aiden', 'Priya', 'accepted', 'Hi Priya! I am a junior learning JavaScript and would love advice on internships.');
    req('Maya', 'Marcus', 'accepted', 'I am pre-med and would value your perspective on emergency medicine.');
    req('Lucas', 'David', 'accepted', 'I am a FIRST robotics captain and want to learn about mechanical engineering careers.');
    req('Zoe', 'Elena', 'accepted', 'I am interested in finance and entrepreneurship. Could you mentor me?');
    req('Noah', 'James', 'pending', 'I compete in Lincoln-Douglas debate and want to go to law school. Would you be my mentor?');
    req('Aiden', 'Ryan', 'pending', 'I am curious about cybersecurity and CyberPatriot. Can I ask you some questions?');

    // Past (completed) sessions with reviews, plus upcoming ones
    const sess = (mentor, mentee, when, dur, format, topic, status) => Number(run(
      `INSERT INTO sessions (mentor_id, mentee_id, scheduled_at, duration_min, format, topic, status, meeting_link)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, M[mentor], S[mentee], when, dur, format, topic, status,
      format === 'video' ? `https://meet.jit.si/MentorshipMatch-demo${mentor.toLowerCase()}${mentee.toLowerCase()}` : null).lastInsertRowid);
    const review = (sid, reviewer, reviewee, rating, comment) => run(
      'INSERT INTO reviews (session_id, reviewer_id, reviewee_id, rating, comment) VALUES (?, ?, ?, ?, ?)',
      sid, reviewer, reviewee, rating, comment);

    let s1 = sess('Priya', 'Aiden', dayOffset(-21, '17:30'), 45, 'video', 'Planning my first coding portfolio', 'completed');
    review(s1, S.Aiden, M.Priya, 5, 'Priya helped me pick three portfolio projects and showed me how to write a README. Super encouraging!');
    review(s1, M.Priya, S.Aiden, 5, 'Aiden came prepared with great questions. Excited to see his projects.');
    let s2 = sess('Priya', 'Aiden', dayOffset(-7, '18:00'), 30, 'chat', 'Reviewing my GitHub projects', 'completed');
    review(s2, S.Aiden, M.Priya, 5, 'Really specific feedback on my code. I fixed my folder structure the same night.');
    run(`INSERT INTO session_messages (session_id, sender_id, body, created_at) VALUES
         (?, ?, 'Hi Priya! Here is my repo: github.com/example/weather-app', ?),
         (?, ?, 'Nice work! Let''s start with your README — add screenshots and a "how to run" section.', ?),
         (?, ?, 'Got it. Should I also add tests?', ?),
         (?, ?, 'Yes — even two or three tests show reviewers you think about quality.', ?)`,
      s2, S.Aiden, dayOffset(-7, '18:01'), s2, M.Priya, dayOffset(-7, '18:03'),
      s2, S.Aiden, dayOffset(-7, '18:05'), s2, M.Priya, dayOffset(-7, '18:06'));
    let s3 = sess('Marcus', 'Maya', dayOffset(-14, '18:00'), 60, 'video', 'MCAT study plan and clinical hours', 'completed');
    review(s3, S.Maya, M.Marcus, 5, 'Dr. Bell was honest and practical. I now have a 12-week MCAT schedule.');
    let s4 = sess('David', 'Lucas', dayOffset(-10, '11:00'), 45, 'video', 'Choosing an engineering major', 'completed');
    review(s4, S.Lucas, M.David, 4, 'Great talk about mechanical vs. electrical engineering. Wish we had more time!');
    let s5 = sess('Elena', 'Zoe', dayOffset(-5, '17:00'), 30, 'chat', 'Transfer planning for business school', 'completed');
    review(s5, S.Zoe, M.Elena, 5, 'Elena walked me through transfer credit and scholarship options. Very helpful.');

    // Upcoming sessions: next Tuesday/Thursday/Saturday from today
    const nextWeekday = (wd) => { const d = new Date(); const diff = ((wd - d.getDay() + 7) % 7) || 7; return diff; };
    sess('Priya', 'Aiden', dayOffset(nextWeekday(2), '17:30'), 45, 'video', 'Mock technical interview', 'scheduled');
    sess('Marcus', 'Maya', dayOffset(nextWeekday(4), '18:00'), 30, 'chat', 'Research lab application essays', 'scheduled');
    sess('David', 'Lucas', dayOffset(nextWeekday(6), '10:30'), 60, 'video', 'Robot arm CAD design review', 'scheduled');

    // Forums
    const icons = ['💻', '🩺', '📈', '⚙️', '⚖️', '🍎', '🎨', '🔬', '📰', '🛠️'];
    const G = {};
    INDUSTRIES.forEach((ind, i) => {
      G[ind] = Number(run('INSERT INTO forum_groups (industry, description, icon) VALUES (?, ?, ?)',
        ind, `Questions, advice, and opportunities for students and professionals in ${ind.toLowerCase()}.`, icons[i]).lastInsertRowid);
    });
    const post = (group, user, title, body, days) => Number(run(
      'INSERT INTO forum_posts (group_id, user_id, title, body, created_at) VALUES (?, ?, ?, ?, ?)',
      G[group], user, title, body, dayOffset(days, '15:00')).lastInsertRowid);
    const reply = (p, user, body, days) => run(
      'INSERT INTO forum_replies (post_id, user_id, body, created_at) VALUES (?, ?, ?, ?)', p, user, body, dayOffset(days, '16:00'));

    let p1 = post('Technology', S.Aiden, 'Which language should I learn after JavaScript?', 'I am comfortable with JS and built a few websites. Should I learn Python or Java next for internships?', -6);
    reply(p1, M.Priya, 'Python is a great second language — it is used for data, automation, and most intro college courses. Pick a project you care about and build it in Python.', -6);
    reply(p1, M.Ryan, 'Seconding Python. It is also the main language for security scripting if you ever get curious about cyber!', -5);
    let p2 = post('Healthcare', S.Maya, 'How did you find clinical volunteering?', 'Most hospitals near me have waitlists. Any tips for getting patient-facing hours?', -4);
    reply(p2, M.Marcus, 'Look at hospice organizations, free clinics, and EMT certification. EMT is the fastest path to real patient care.', -3);
    let p3 = post('Engineering', M.David, 'Summer engineering programs — apply by March!', 'Many universities run summer engineering camps for high schoolers, and scholarships are often available. Start your applications early.', -2);
    reply(p3, S.Lucas, 'Thanks! Just found one at a nearby university with a robotics track.', -1);
    post('Business & Finance', S.Zoe, 'Business competitions worth entering?', 'I am at a community college. Which business competitions are good for building a resume?', -1);

    // Resume review requests
    run(`INSERT INTO resume_reviews (mentee_id, mentor_id, target_role, resume_text, questions, status, feedback, score, created_at, completed_at)
         VALUES (?, ?, 'Summer Software Engineering Intern', ?, 'Is my projects section strong enough?', 'completed', ?, 4, ?, ?)`,
      S.Aiden, M.Priya,
      encryptField('AIDEN BROOKS\nLakeview High School — Class of 2027 — GPA 3.8\n\nPROJECTS\nWeather App — JavaScript, OpenWeather API\nClub Website — HTML/CSS, used by 120 members\n\nEXPERIENCE\nTech Support Volunteer, Lakeview Library (2025–present)\n\nSKILLS\nJavaScript, HTML, CSS, Git'),
      'Strong start! 1) Add one measurable result to each project (users, load time, etc.). 2) Move Projects above Experience — it is your strongest section. 3) Add a link to your GitHub at the top. 4) List Python once you finish your next project.',
      dayOffset(-12, '09:00'), dayOffset(-10, '20:00'));
    run(`INSERT INTO resume_reviews (mentee_id, mentor_id, target_role, resume_text, questions, created_at)
         VALUES (?, ?, 'Clinical Research Assistant', ?, 'How should I describe lab work I did in a class?', ?)`,
      S.Maya, M.Marcus,
      encryptField('MAYA JOHNSON\nState University — B.S. Biology, expected 2027\n\nEXPERIENCE\nCNA, Sunrise Senior Living (2024–present)\nPeer Tutor, Biology Department\n\nACTIVITIES\nPre-Med Society, Treasurer'),
      dayOffset(-1, '10:00'));

    // Notifications for the demo accounts
    run(`INSERT INTO notifications (user_id, message, link) VALUES (?, 'Noah Patel requested you as a mentor.', '/requests')`, M.James);
    run(`INSERT INTO notifications (user_id, message, link) VALUES (?, 'Maya Johnson requested a resume review.', '/resume')`, M.Marcus);
    run(`INSERT INTO notifications (user_id, message, link, is_read) VALUES (?, 'Priya Raman completed your resume review.', '/resume', 1)`, S.Aiden);

    // A forum post that was auto-flagged and a user report, so the admin queue has content
    let bad = post('Technology', S.Noah, 'Need help with homework', 'Text me at 555-123-4567 or add me on snapchat so we can talk privately.', 0);
    run(`INSERT INTO reports (reporter_id, target_type, target_id, reason, details) VALUES
         (NULL, 'forum_post', ?, 'Automatic flag', 'Auto-moderation: shares a phone number; asks to move to a private app')`, bad);
    run(`INSERT INTO reports (reporter_id, target_type, target_id, reason, details) VALUES
         (?, 'user', ?, 'Unprofessional behavior', 'Sent several messages late at night that felt pushy.')`, S.Zoe, S.Noah);

    // Saved ("bookmarked") mentors and onboarding status
    run('INSERT INTO saved_mentors (mentee_id, mentor_id) VALUES (?, ?), (?, ?), (?, ?)',
      S.Aiden, M.Priya, S.Aiden, M.Hannah, S.Maya, M.Sofia);
    run('UPDATE users SET onboarded = 1');

    // Career questions: a public one that has an accepted answer, a public one
    // still open, and a private one that only Aiden and his mentors can see.
    const ask = (userId, title, body, industry, visibility) => Number(
      run('INSERT INTO questions (user_id, title, body, industry, visibility) VALUES (?, ?, ?, ?, ?)',
        userId, title, body, industry, visibility).lastInsertRowid);
    const answer = (questionId, userId, body, accepted) => run(
      'INSERT INTO answers (question_id, user_id, body, is_accepted) VALUES (?, ?, ?, ?)',
      questionId, userId, body, accepted ? 1 : 0);

    const q1 = ask(S.Aiden, 'Is a computer science degree still worth it if I can already build things?',
      'I have shipped two web apps and I am teaching myself React. People keep telling me a degree is optional now. I am not sure whether to apply to four-year programs or go straight to work.',
      'Technology', 'public');
    answer(q1, M.Priya, 'Both routes work, but they open different first doors. A degree gets your resume past filters at large companies and gives you four years to fail at things cheaply. Building on your own gets you hired faster at small companies that will look at your code. Since you already ship, apply to programs with co-op terms so you get both. Whatever you choose, keep shipping.', true);
    answer(q1, M.David, 'I hire engineers without degrees, so it is genuinely possible. What I almost never hire is someone who cannot explain why they built something a particular way. Write up your two apps: the problem, what you tried, what broke.', false);

    const q2 = ask(S.Maya, 'How early should I start shadowing if I want to apply to medical school?',
      'I am a sophomore studying biology and I work part time as a CNA. I keep reading that shadowing hours matter but nobody says how many or when to start.',
      'Healthcare', 'public');
    answer(q2, M.Marcus, 'Your CNA work already counts as clinical experience, which many applicants lack, so you are ahead. Start shadowing now but keep it light, maybe one physician a semester across different specialties. Admissions committees look for sustained exposure over time rather than a block of hours the summer before you apply.', false);

    const q3 = ask(S.Aiden, 'I think I am behind everyone else in my class. Is that normal?',
      'Everyone in my robotics club seems to already know what they want to do. I change my mind every month and it is starting to stress me out.',
      'Technology', 'private');
    answer(q3, M.Priya, 'It is normal, and the people who look certain usually are not. I changed direction twice before my first job and once after. Changing your mind every month is what exploring looks like from the inside. Pick something to go deep on for one semester, then judge.', true);

    run(`INSERT INTO audit_log (admin_id, action, details) VALUES (?, 'System', 'Database seeded with demo data')`, adminId);
  });
  return true;
}

module.exports = { seed, DEMO_PASSWORD };

if (require.main === module) {
  console.log(seed() ? 'Seeded demo data.' : 'Database already has data — skipped seeding.');
}
