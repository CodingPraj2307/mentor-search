# MentorshipMatch

**Student-to-Professional Mentorship Platform** — Business Professionals of America,
(V04) Virtual Web Application Team entry.

**Live site: https://mentorshipmatch-1ak6.onrender.com**

MentorshipMatch is a database-driven web app for a nonprofit. It connects high school and college students with professionals in the fields they're interested in. Students build a profile, get matched with mentors, request mentorship, book video or chat sessions, and leave reviews afterward. Admins manage users and moderate flagged activity.

## Quick start

Requires **Node.js 22.5 or newer**, which includes the built-in `node:sqlite` database module.

```bash
npm install
npm start
```

Then open http://localhost:3000. The first time it runs, the app creates the SQLite database at `data/mentorshipmatch.db` and fills it with fictional demo data.

| Command | What it does |
|---|---|
| `npm start` | Run the server |
| `npm run dev` | Run with auto-restart on file changes |
| `npm run reset` | Delete the database and re-seed the demo data |
| `npm test` | Run the end-to-end test suite (7 tests covering every feature) |

### Demo accounts (password for all: `Demo1234`)

| Email | Role | Good for showing |
|---|---|---|
| aiden@demo.mentorshipmatch.org | Student | Recommendations, booking, chat, resume feedback |
| priya@demo.mentorshipmatch.org | Mentor | Mentees, sessions, reviews, availability |
| james@demo.mentorshipmatch.org | Mentor | Accepting a pending mentorship request |
| marcus@demo.mentorshipmatch.org | Mentor | Answering an open resume review |
| admin@demo.mentorshipmatch.org | Admin | Admin panel, moderation queue, audit log |

On the login page you can click any demo email to fill in the form.

## Features

### Required
| Requirement | Where it lives |
|---|---|
| **User registration and login** | `routes/auth.js`. Passwords are hashed with scrypt and a per-user salt; resumes are encrypted at rest with AES-256-GCM. Includes password rules, login throttling (5 failed tries means a 10-minute lockout), a new session ID on login, and accounts that persist across server restarts |
| **Mentor/mentee profile management** | `/profile/edit`, `/users/:id`. Each role gets its own fields: interests, career goals, school, industry, job title, experience, mentee capacity, and an "accepting mentees" toggle |
| **Browse and request mentors** | `/mentors`: keyword search plus filters for field, rating, and "accepting mentees", with sorting. Requests require an introduction. Mentors accept or decline, and the app enforces their capacity |
| **Session booking (video or chat)** | `/sessions/book/:id`. Mentors set weekly availability. The server checks that each booking is inside that availability, in the future, within 90 days, and doesn't overlap the mentor's or the student's other sessions. Video sessions get a private Jitsi Meet room. Chat sessions use a built-in live chat room |
| **Reviews after meetings** | 1–5 stars plus a comment. Allowed only after a session is completed, one review per person per session, and both sides can review. Ratings appear on profiles |
| **Reports** | `/admin/analytics`: membership, sessions, hours mentored, answer rate, ratings and moderation over a chosen window (7/30/90 days or all time), with weekly charts, a mentor leaderboard, the questions nobody has answered, the requests mentors have left waiting, and CSV export of any of it. Every figure is computed at request time, and the window is printed as real dates so a reader can check one by hand |
| **Admin panel** | `/admin`: platform stats and charts, user search, suspend/reactivate (suspending logs the user out and cancels their upcoming sessions), role changes, deletion that requires typing the user's email, session and review oversight, and an audit log of every admin action |
| **Flag inappropriate activity** | Every profile, review, forum post, reply, and chat message has a Report link. **Auto-moderation** also flags phone numbers, requests to move to private apps, mentions of money, secrecy language, and offensive words. Reviews of 2 stars or lower go to moderators. Admins can hide content, dismiss or resolve reports, or suspend the author |

### Optional enhancements (all four built)
- **Recommendation algorithm** (`lib/services.js → recommendMentors`). Scores each mentor from 0 to 100 using: shared interest tags (45), same industry (25), rating smoothed so a mentor with one review doesn't count as a perfect 5 (15), open capacity (10), posted availability (5), plus a bonus when words from the student's career goals appear in the mentor's profile. Each match shows the reasons it was suggested.
- **Industry-based group forums**: 10 forums, one per industry, with posts and replies. Mentor replies are highlighted, and all forum content goes through auto-moderation.
- **Resume review requests**: students send a pasted resume to one of their mentors. The mentor returns written feedback and a 1–5 readiness score.
- **Email notifications**: every in-app notification is also written to an email outbox for users who opted in (users can turn this off in settings). Admins can read the outbox at `/admin/emails`. A production deployment would connect an SMTP provider to deliver these.

### Career questions and search
- **Career questions (Q&A)**: students ask, members answer, and the asker marks the one answer that helped. Mentor answers are labeled. Everything goes through the same auto-moderation as the forums.
- **Public or private questions**: each question is public to members, or private to the asker and the mentors they are connected to. The rule lives in one place (`lib/services.js`) and is applied by the list, the page and search alike, so a private question cannot leak. Someone who may not read one gets a 404 rather than a page confirming it exists.
- **Site-wide search** (`/search`): mentors, questions and forum posts together, filterable by type. LIKE wildcards in the query are escaped, and question results are filtered in SQL by the same visibility rule.

### Profile depth
- **Profile completeness**: each role is scored against the fields that actually affect matching, and the dashboard names the single most useful next step rather than a bare percentage.
- **Skill endorsements**: someone you have completed a session with can vouch for a skill you list. Endorsements are a toggle, can only be given after a real session, can never be given to yourself, and can only name a skill the person actually lists. A composite primary key makes a duplicate impossible.

### Engagement features
- **Pick-3 onboarding**: new students choose at least three fields of interest, can add skill tags, and are then shown matched mentors right away.
- **Saved mentors**: students can bookmark mentor cards to come back to later (`/saved`).
- **Badges**: six milestone badges per role. They are calculated live from what each user has actually done, and a progress banner on the dashboard shows the next steps (`/badges`).
- **Tabbed views**: the dashboard has a chip-tab row of fields, and the session page is a "player" layout with About, Chat, and Reviews tabs. Booking uses a checkout-style summary panel.

## Brand & design
- **Logo**: two rounded figures forming an "M", joined by a handshake (`views/partials/logo.ejs`, favicon `public/img/logo-icon.svg`). The wordmark is set in Nunito 900, whose rounded letter ends match the icon.
- **Triadic palette**, anchored on dark violet `#504E76` (hue 243°):
  - Accent: saturated orange `#F1642E` (17°), used for calls to action.
  - Support: green `#64B568` (123°), used for success states and progress.
  - Tints: `#C4C3E3`, `#FCDD9D`, and `#DDEEDD`, on a light beige `#FDF8E2` page background.
  - Text colors were checked for WCAG AA contrast. For example, dark ink on orange buttons is 5.15:1.
- **Layout references**: UI patterns were studied from public Mobbin captures of Skillshare and SchoolAI. All markup, copy, artwork, and branding in this project are original.

## Security
- All SQL uses parameterized queries.
- All output is HTML-escaped by EJS.
- Every form is protected by a CSRF token.
- Session cookies are HttpOnly and SameSite=Lax.
- Security headers are set, including a strict Content-Security-Policy with no inline scripts.
- Access is checked server-side by role on every route. Users can only see sessions, chats, and resume reviews they are part of.

## Architecture
```
server.js            Express setup, security headers, sessions, view helpers
db.js                SQLite schema (20 tables) + query helpers
seed.js              Fictional demo data
lib/security.js      Password hashing, auth/role middleware, CSRF, login throttling
lib/session-store.js Stores login sessions in SQLite
lib/services.js      Notifications/email, auto-moderation, recommendations, booking rules
routes/              auth, main (dashboard/profiles), mentorship, sessions, community (forums), admin
views/               EJS templates
public/              CSS + small JavaScript (works without JS; JS adds live chat, slot picking, confirmations)
test/app.test.js     End-to-end tests
```

**Database tables (20):** users, profiles, availability, mentorship_requests, sessions, session_messages, reviews, forum_groups, forum_posts, forum_replies, resume_reviews, reports, notifications, email_outbox, audit_log, saved_mentors, questions, answers, endorsements, web_sessions.

### Design documents
| Document | What it covers |
|---|---|
| [docs/architecture.md](docs/architecture.md) | System diagram, how a request travels through the layers, design patterns used, the security model |
| [docs/database.md](docs/database.md) | Conceptual model (entity-relationship diagram), why the schema is shaped this way, normalization, keys, indexes |
| [docs/deployment.md](docs/deployment.md) | Hosting on Render's free plan, the two limits that come with it, and what to switch to if a persistent database is needed |

## Accessibility
The app uses semantic HTML landmarks and has a skip link. Every form field has a label, and keyboard focus is clearly visible. Star ratings can be set from the keyboard. The layout works on phones, and animations turn off for users who prefer reduced motion.

## Sources & credits
- Node.js, Express, express-session, EJS: MIT license. SQLite: public domain.
- Jitsi Meet for video rooms: Apache 2.0.
- Figtree and Nunito typefaces (Google Fonts): SIL Open Font License.
- Icons are Unicode emoji. All people, companies, and schools in the demo data are fictional.
