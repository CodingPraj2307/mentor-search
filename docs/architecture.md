# System architecture

MentorshipMatch is a server-rendered Node.js web application. Every page is built on
the server from data held in a SQLite database; the browser receives finished HTML plus
a small amount of JavaScript for the parts that need to feel live (the assistant panel,
the chat room, dismissible banners).

There is no client-side framework and no build step. That is a deliberate choice, not a
shortcut: the event scrutinises source code, and a reader can follow a request from the
URL to the SQL and back without first learning a framework's conventions.

## System diagram

```mermaid
flowchart TB
    subgraph browser["Browser"]
        UI["HTML pages<br/>(rendered by the server)"]
        JS["app.js · em.js<br/>progressive enhancement"]
    end

    subgraph app["Node.js / Express application"]
        direction TB
        MW["Middleware chain<br/>security headers → static files → body parsing →<br/>session → flash → loadUser → csrf → level"]
        subgraph routes["Route modules"]
            R1["auth.js<br/>register · login · logout"]
            R2["discover.js<br/>browse · search · recommendations"]
            R3["mentorship.js<br/>requests · saved · resume reviews"]
            R4["sessions.js<br/>booking · chat · reviews"]
            R5["community.js<br/>forums · reports"]
            R9["questions.js<br/>Q&A · visibility"]
            R10["search.js<br/>site-wide search"]
            R6["main.js<br/>dashboard · profile · notifications"]
            R7["admin.js<br/>moderation · users · audit · reports"]
            R8["assistant.js<br/>Em"]
        end
        subgraph lib["Service layer (lib/)"]
            S1["services.js<br/>matching · moderation · badges · notifications"]
            S2["security.js<br/>scrypt · CSRF · throttling · access control"]
            S3["assistant.js<br/>prompt assembly · fallback guide"]
            S4["session-store.js<br/>sessions persisted to SQLite"]
        end
        V["EJS views<br/>layouts · partials · pages"]
    end

    subgraph data["Persistence"]
        DB[("SQLite<br/>20 tables<br/>db.js")]
    end

    EXT["Jitsi Meet<br/>video rooms"]
    AI["Claude API<br/>optional"]

    UI --> MW --> routes
    JS -. "fetch (JSON)" .-> R8
    JS -. "fetch (JSON)" .-> R4
    routes --> lib
    routes --> V
    lib --> DB
    V --> UI
    R4 -. "generates room URL" .-> EXT
    S3 -. "when API key is set" .-> AI
```

### How a request travels

Booking a session is the fullest example, and it touches every layer:

1. **Middleware** attaches the session, loads the signed-in user from `users`, and
   verifies the CSRF token on the POST.
2. **`routes/sessions.js`** checks the student actually has an accepted mentorship with
   this mentor, then hands the proposed time to the service layer.
3. **`lib/services.js`** validates it against the mentor's weekly `availability` rows,
   rejects times in the past or more than 90 days out, and refuses any slot that overlaps
   an existing session for either person.
4. **`db.js`** writes the row inside a transaction, so a session and its notification are
   never half-created.
5. The route redirects, and the next page render reads the new state back out of SQLite.

Validation lives in step 3, not in the browser, because the browser is the one place a
user can edit. Client-side checks exist as well, but only to give faster feedback.

## Layers and what belongs in each

| Layer | Directory | Responsibility | Rule it follows |
|---|---|---|---|
| Routing | `routes/` | Read the request, check permission, choose a view | No SQL beyond simple reads; no business rules |
| Services | `lib/` | Matching, moderation, scheduling rules, badges, notifications | Pure functions where possible, so they can be tested directly |
| Data | `db.js` | Schema, prepared statements, transactions | Every query is parameterized; no string-built SQL |
| Views | `views/` | Presentation only | No database access inside a template |

## Design patterns used

These are the patterns the team can point to and explain, which is what the presentation
rubric asks for under Logical Design and Code Structures.

- **Front controller with a middleware chain.** `server.js` composes one ordered pipeline
  that every request passes through. Cross-cutting concerns (headers, session, current
  user, CSRF) are written once rather than repeated in each route.
- **Layered architecture.** Routing, business rules and data access are separated as in
  the table above, so a scheduling rule can change without touching a template.
- **Repository-style data helpers.** `one`, `all` and `run` in `db.js` wrap prepared
  statements, so no route constructs SQL by concatenation.
- **Template method for access control.** `requireLogin` and `requireRole(...)` wrap
  handlers so each route declares the role it needs instead of re-checking by hand.
- **Strategy with graceful degradation.** The assistant picks a live Claude client when an
  API key is present and a built-in rule-based guide when it is not. Callers do not know
  which one answered.
- **Post/Redirect/Get.** Every mutation redirects afterwards, so a refresh cannot
  double-book a session or repost a message.
- **Server-side session store.** Session data lives in SQLite (`web_sessions`); the cookie
  carries only a signed identifier, so no user data rides in the browser. Sessions therefore
  survive a restart or a redeploy, and a browser that refuses cookies is told exactly that
  instead of being bounced between the form and the dashboard.

## Security model

| Concern | How it is handled |
|---|---|
| Password storage | scrypt with a 16-byte random salt per user; compared with `timingSafeEqual` |
| Resume contents at rest | AES-256-GCM per row with a random IV (`lib/field-crypto.js`); the key is derived from `FIELD_ENCRYPTION_KEY`, falling back to `SESSION_SECRET` |
| Cookies disabled | A POST with no cookie is rejected and explained, rather than failing as a generic expired form |
| Session hijacking | Session ID regenerated on login; `httpOnly`, `sameSite=lax`, `secure` in production |
| Cross-site request forgery | Per-session token required on every state-changing POST |
| Brute force | Five failed logins locks an account for ten minutes |
| Injection | Parameterized prepared statements everywhere; EJS escapes output by default |
| Clickjacking and XSS | `X-Frame-Options: DENY` and a Content-Security-Policy that blocks inline script |
| Privilege escalation | Role checked server-side on every protected route, never in the template |
| Abuse between users | Automatic moderation plus one-click reporting, with an admin audit log |

## Why SQLite

The event requires a real database and forbids flat-file storage. SQLite is a full
relational engine with foreign keys, transactions, constraints and indexes; it simply
stores the database in one file instead of running a separate server process. Node 24
includes it as `node:sqlite`, so there is no third-party database driver in the
dependency list. On the hosted deployment that file lives on a persistent volume.

## Deployment

See [deployment.md](deployment.md).
