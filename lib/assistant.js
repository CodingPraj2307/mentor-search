// "Em" — the MentorshipMatch helper (the M from our logo, with eyes).
// Uses the Claude API when ANTHROPIC_API_KEY is set; otherwise answers with
// a built-in rule-based guide so the demo works offline.
const { one, all } = require('../db');
const { recommendMentors, screenContent } = require('./services');

const MODEL = 'claude-opus-5-5';
let client = null;
function getClient() {
  if (process.env.MM_ASSISTANT === 'off') return null;
  if (!process.env.ANTHROPIC_API_KEY && !process.env.ANTHROPIC_AUTH_TOKEN) return null;
  if (!client) {
    const Anthropic = require('@anthropic-ai/sdk');
    client = new Anthropic({ timeout: 45_000, maxRetries: 1 });
  }
  return client;
}

// Stable system prompt (kept byte-identical between requests).
const SYSTEM = `You are Em, the friendly guide inside MentorshipMatch, a website that connects high school and college students with professional mentors. You look like the letter M with two big eyes.

How you help:
- Help students find the right mentor, using only the mentor list in <context>. Refer to mentors by name; never invent people.
- Draft short, polite messages: mentorship requests, intro emails, thank-you notes, follow-ups. Put the draft between lines that say "--- draft ---" and "--- end ---" so it can be copied.
- Help students prepare for sessions with a few specific questions, and explain how the site works (booking, sessions, reviews, resume reviews, forums, badges).
- Ask one short follow-up question when the request is unclear.

Style: warm, encouraging, plain language for teenagers. Keep replies under 140 words unless writing a draft. No markdown headings or tables; short paragraphs or a short list are fine.

Safety: users may be minors. Keep all contact on the platform. Never encourage sharing phone numbers, home addresses, social media handles, or moving to private apps, and never suggest meeting in person alone. If someone describes feeling unsafe or being pressured by a mentor, tell them to use the Report button and talk to a trusted adult, and give that advice first. Do not give medical, legal, or financial advice beyond general career information.`;

const PAGES = {
  mentors: { label: 'Browse mentors', href: '/mentors' },
  requests: { label: 'My requests', href: '/requests' },
  sessions: { label: 'My sessions', href: '/sessions' },
  resume: { label: 'Request a resume review', href: '/resume/new' },
  forums: { label: 'Community forums', href: '/forums' },
  badges: { label: 'Badges', href: '/badges' },
  profile: { label: 'Edit my profile', href: '/profile/edit' },
  availability: { label: 'Set availability', href: '/availability' },
  guidelines: { label: 'Safety guidelines', href: '/guidelines' },
  register: { label: 'Create an account', href: '/register' },
};

function userContext(user) {
  if (!user) return { text: 'The visitor is not signed in.', mentors: [], profile: {} };
  const profile = one('SELECT * FROM profiles WHERE user_id = ?', user.id) || {};
  const mentors = user.role === 'mentee' ? recommendMentors(user.id, 5) : [];
  const upcoming = one(`SELECT COUNT(*) AS n FROM sessions WHERE (mentor_id = ? OR mentee_id = ?) AND status = 'scheduled'`, user.id, user.id).n;
  const connected = user.role === 'mentee'
    ? all(`SELECT u.name FROM mentorship_requests r JOIN users u ON u.id = r.mentor_id WHERE r.mentee_id = ? AND r.status = 'accepted'`, user.id).map(r => r.name)
    : all(`SELECT u.name FROM mentorship_requests r JOIN users u ON u.id = r.mentee_id WHERE r.mentor_id = ? AND r.status = 'accepted'`, user.id).map(r => r.name);
  const lines = [
    `Signed-in user: ${user.name.split(' ')[0]} (role: ${user.role === 'mentee' ? 'student' : user.role}).`,
    profile.industry ? `Field of interest: ${profile.industry}.` : '',
    profile.interests ? `Interests: ${profile.interests}.` : '',
    profile.career_goals ? `Career goals: ${String(profile.career_goals).slice(0, 300)}` : '',
    profile.education_level ? `Education: ${profile.education_level}${profile.school ? ' at ' + profile.school : ''}.` : '',
    `Connected ${user.role === 'mentee' ? 'mentors' : 'mentees'}: ${connected.join(', ') || 'none yet'}. Upcoming sessions: ${upcoming}.`,
    mentors.length ? 'Recommended mentors (best match first):\n' + mentors.map(m =>
      `- ${m.name}, ${m.job_title}${m.company ? ' at ' + m.company : ''} (${m.industry}); match ${m.score}%; ${m.reasons.slice(0, 2).join('; ')}`).join('\n') : '',
  ];
  return { text: lines.filter(Boolean).join('\n'), mentors, profile };
}

// Links offered under a reply, chosen from what was asked.
function actionsFor(message, ctx, user) {
  const q = message.toLowerCase();
  const out = [];
  for (const m of ctx.mentors) if (q.includes(m.name.split(' ')[0].toLowerCase())) out.push({ label: `View ${m.name}`, href: `/users/${m.id}` });
  if (/mentor|match|find|who should/.test(q) && !out.length) {
    ctx.mentors.slice(0, 2).forEach(m => out.push({ label: `View ${m.name}`, href: `/users/${m.id}` }));
    out.push(PAGES.mentors);
  }
  if (/book|schedul|session|prep|prepare/.test(q)) out.push(PAGES.sessions);
  if (/resume|cv/.test(q)) out.push(PAGES.resume);
  if (/forum|community|question/.test(q)) out.push(PAGES.forums);
  if (/badge|level|points/.test(q)) out.push(PAGES.badges);
  if (/profile|bio|goal/.test(q)) out.push(PAGES.profile);
  if (/safe|report|uncomfortable|creepy|pressur/.test(q)) out.push(PAGES.guidelines);
  if (!user) out.push(PAGES.register);
  const seen = new Set();
  return out.filter(a => !seen.has(a.href) && seen.add(a.href)).slice(0, 3);
}

// ---------- Offline guide (no API key) ----------
function ruleReply(message, ctx, user) {
  const q = message.toLowerCase();
  const first = user ? user.name.split(' ')[0] : 'there';
  const top = ctx.mentors[0];
  if (/safe|uncomfortable|creepy|pressur|harass|scared/.test(q)) {
    return `I'm sorry that happened. Please use the Report button on that person's profile or chat so our team can review it right away, and tell a parent, teacher, or another adult you trust. You never have to keep talking to someone who makes you uncomfortable.`;
  }
  if (/draft|email|write|message|intro|request|thank/.test(q)) {
    const to = top ? top.name.split(' ')[0] : '[mentor name]';
    const field = ctx.profile.industry || (top && top.industry) || 'your field';
    if (/thank/.test(q)) {
      return `Here's a thank-you note you can tweak:\n--- draft ---\nHi ${to},\n\nThank you for taking the time to meet with me today. Your advice about ${field.toLowerCase()} gave me a clear next step, and I'm going to start on it this week. I'd love to check in again in a few weeks to share how it went.\n\nThanks again,\n${first}\n--- end ---`;
    }
    return `Here's a request message you can personalize:\n--- draft ---\nHi ${to},\n\nI'm ${first}, a student interested in ${field.toLowerCase()}. I read your profile and${top && top.reasons[0] ? ' noticed we share some interests' : ' really liked your background'}. I'm hoping to learn what your first years in the field were like and what I can do now to prepare.\n\nWould you be open to mentoring me? I can meet by video or chat at a time that works for you.\n\nThank you,\n${first}\n--- end ---\nTip: add one specific question about their work so it stands out.`;
  }
  if (/prep|prepare|ask|question/.test(q)) {
    return `Great idea to prepare! Try bringing 3 of these:\n• What does a normal week in your job look like?\n• What do you wish you knew at my age?\n• Which classes or projects helped you most?\n• What's one skill I could start building this month?\n• How did you get your first internship or job?\nWrite down one goal for the session so you leave with a clear next step.`;
  }
  if (/resume|cv/.test(q)) {
    return `Mentors can review your resume for you. Upload it as a PDF on the resume review page and add a note about the role you're aiming for. Quick wins: start bullets with action verbs, add numbers ("led a team of 6"), and keep it to one page.`;
  }
  if (/book|schedul/.test(q)) {
    return `Once a mentor accepts your request, open their profile and choose "Book". Pick a video or chat session and an open time from their weekly availability. You'll both get a reminder, and you can leave a review afterward.`;
  }
  if (/mentor|match|find|who/.test(q)) {
    if (!user) return `I can match you with mentors once you create a free account and tell me your interests. You can also browse every mentor by field.`;
    if (!ctx.mentors.length) return `You're already connected with your top matches! Browse all mentors to find more, or fill in your interests on your profile so I can match you better.`;
    return `Based on your interests, here are your best matches:\n` + ctx.mentors.slice(0, 3).map(m => `• ${m.name}, ${m.job_title} (${m.score}% match)${m.reasons[0] ? ': ' + m.reasons[0].toLowerCase() : ''}`).join('\n') + `\nWant me to draft a request message to ${top.name.split(' ')[0]}?`;
  }
  if (/badge|level/.test(q)) return `You earn badges by doing things on MentorshipMatch, like saving a mentor, booking your first session, and leaving a review. Every 2 badges raises your level.`;
  return `Hi ${first}! I can help you:\n• find a mentor who fits your goals\n• draft a request, intro, or thank-you message\n• prepare questions for a session\n• figure out how booking, resume reviews, or badges work\nWhat would you like to do?`;
}

async function claudeReply(message, history, ctx) {
  const c = getClient();
  if (!c) return null;
  const Anthropic = require('@anthropic-ai/sdk');
  try {
    const response = await c.beta.messages.create({
      model: MODEL,
      max_tokens: 2000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'low' },
      system: SYSTEM,
      messages: [
        ...history,
        { role: 'user', content: `<context>\n${ctx.text}\n</context>\n\n${message}` },
      ],
    });
    if (response.stop_reason === 'refusal') return null;
    const text = response.content.filter(b => b.type === 'text').map(b => b.text).join('').trim();
    return text || null;
  } catch (err) {
    if (err instanceof Anthropic.RateLimitError) console.warn('[Em] rate limited; using offline guide');
    else if (err instanceof Anthropic.AuthenticationError) console.warn('[Em] API key rejected; using offline guide');
    else if (err instanceof Anthropic.APIError) console.warn(`[Em] API error ${err.status}; using offline guide`);
    else console.warn('[Em] request failed; using offline guide:', err.message);
    return null;
  }
}

async function ask({ message, user, session }) {
  const text = String(message || '').trim().slice(0, 1000);
  if (!text) return { reply: 'Ask me anything about finding a mentor or using MentorshipMatch!', actions: [], source: 'guide' };
  const ctx = userContext(user);

  // Never pass contact details or risky content on to the model.
  const flags = screenContent(text);
  if (flags.length) {
    return {
      reply: 'Let\'s keep personal contact info and payments off the chat, so everyone stays safe. If someone asked you for this, please use the Report button and tell a trusted adult. What else can I help you with?',
      actions: [PAGES.guidelines], source: 'guide',
    };
  }

  const history = (session.emHistory || []).slice(-8);
  const ai = await claudeReply(text, history, ctx);
  const reply = ai || ruleReply(text, ctx, user);
  session.emHistory = [...history, { role: 'user', content: text }, { role: 'assistant', content: reply }].slice(-8);
  return { reply, actions: actionsFor(text, ctx, user), source: ai ? 'ai' : 'guide' };
}

module.exports = { ask, aiEnabled: () => !!getClient() };
