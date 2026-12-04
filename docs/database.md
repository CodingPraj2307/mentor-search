# Database design

The schema is defined in one place, `db.js`, which creates it on first run. There are 20
tables. Foreign keys are enforced (`PRAGMA foreign_keys = ON`) and the database runs in
write-ahead logging mode so reads are not blocked by writes.

## Conceptual model

```mermaid
erDiagram
    users ||--|| profiles : "has one"
    users ||--o{ availability : "mentor publishes"
    users ||--o{ mentorship_requests : "mentee sends"
    users ||--o{ mentorship_requests : "mentor receives"
    users ||--o{ sessions : "mentor hosts"
    users ||--o{ sessions : "mentee attends"
    users ||--o{ session_messages : writes
    users ||--o{ reviews : "writes as reviewer"
    users ||--o{ reviews : "receives as reviewee"
    users ||--o{ forum_posts : writes
    users ||--o{ forum_replies : writes
    users ||--o{ resume_reviews : "mentee requests"
    users ||--o{ resume_reviews : "mentor answers"
    users ||--o{ reports : files
    users ||--o{ notifications : receives
    users ||--o{ email_outbox : "is mailed"
    users ||--o{ audit_log : "admin performs"
    users ||--o{ saved_mentors : "mentee bookmarks"
    users ||--o{ saved_mentors : "mentor is bookmarked"

    users ||--o{ endorsements : "gives"
    users ||--o{ endorsements : "receives"
    users ||--o{ questions : asks
    users ||--o{ answers : writes
    questions ||--o{ answers : receives

    sessions ||--o{ session_messages : contains
    sessions ||--o{ reviews : "is rated in"
    forum_groups ||--o{ forum_posts : holds
    forum_posts ||--o{ forum_replies : receives

    users {
        INTEGER id PK
        TEXT name
        TEXT email UK "UNIQUE, case-insensitive"
        TEXT password_hash "scrypt$salt$hash"
        TEXT role "mentee | mentor | admin"
        TEXT status "active | suspended"
        INTEGER email_notifications
        INTEGER onboarded
        TEXT created_at
        TEXT last_login
    }
    profiles {
        INTEGER user_id PK,FK
        TEXT headline
        TEXT bio
        TEXT education_level
        TEXT school
        TEXT industry
        TEXT job_title
        TEXT company
        INTEGER years_experience
        TEXT interests "comma-separated tags"
        TEXT career_goals
        TEXT location
        INTEGER max_mentees
        INTEGER accepting
        TEXT avatar_color
    }
    availability {
        INTEGER id PK
        INTEGER mentor_id FK
        INTEGER weekday "0 = Sunday"
        TEXT start_time "HH:MM"
        TEXT end_time "HH:MM"
    }
    mentorship_requests {
        INTEGER id PK
        INTEGER mentee_id FK
        INTEGER mentor_id FK
        TEXT message
        TEXT status "pending | accepted | declined | ended"
        TEXT created_at
        TEXT responded_at
    }
    sessions {
        INTEGER id PK
        INTEGER mentor_id FK
        INTEGER mentee_id FK
        TEXT scheduled_at
        INTEGER duration_min
        TEXT format "video | chat"
        TEXT topic
        TEXT status "scheduled | completed | cancelled"
        TEXT meeting_link
        TEXT cancel_reason
    }
    session_messages {
        INTEGER id PK
        INTEGER session_id FK
        INTEGER sender_id FK
        TEXT body
        INTEGER hidden
    }
    reviews {
        INTEGER id PK
        INTEGER session_id FK
        INTEGER reviewer_id FK
        INTEGER reviewee_id FK
        INTEGER rating "1-5"
        TEXT comment
        INTEGER hidden
    }
    forum_groups {
        INTEGER id PK
        TEXT industry UK
        TEXT description
    }
    forum_posts {
        INTEGER id PK
        INTEGER group_id FK
        INTEGER user_id FK
        TEXT title
        TEXT body
        INTEGER hidden
    }
    forum_replies {
        INTEGER id PK
        INTEGER post_id FK
        INTEGER user_id FK
        TEXT body
        INTEGER hidden
    }
    resume_reviews {
        INTEGER id PK
        INTEGER mentee_id FK
        INTEGER mentor_id FK
        TEXT target_role
        TEXT resume_text
        TEXT status "requested | completed | declined"
        TEXT feedback
        INTEGER score "1-5"
    }
    reports {
        INTEGER id PK
        INTEGER reporter_id FK "NULL = automatic flag"
        TEXT target_type
        INTEGER target_id
        TEXT reason
        TEXT status "open | resolved | dismissed"
        INTEGER resolved_by FK
    }
    notifications {
        INTEGER id PK
        INTEGER user_id FK
        TEXT message
        TEXT link
        INTEGER is_read
    }
    email_outbox {
        INTEGER id PK
        INTEGER user_id FK
        TEXT to_email
        TEXT subject
        TEXT body
        TEXT status
    }
    audit_log {
        INTEGER id PK
        INTEGER admin_id FK
        TEXT action
        TEXT details
    }
    saved_mentors {
        INTEGER mentee_id PK,FK
        INTEGER mentor_id PK,FK
    }
    questions {
        INTEGER id PK
        INTEGER user_id FK
        TEXT title
        TEXT body
        TEXT industry
        TEXT visibility "public | private"
        INTEGER hidden
    }
    answers {
        INTEGER id PK
        INTEGER question_id FK
        INTEGER user_id FK
        TEXT body
        INTEGER is_accepted "at most one per question"
        INTEGER hidden
    }
    endorsements {
        INTEGER endorser_id PK,FK
        INTEGER endorsee_id PK,FK
        TEXT skill PK
        TEXT created_at
    }
    web_sessions {
        TEXT sid PK
        TEXT data
        INTEGER expires
    }
```

`web_sessions` is deliberately not linked to `users`. It is infrastructure for the session
store, and its contents are opaque to the rest of the schema.

## Design decisions

**Why `users` and `profiles` are separate tables.** Every account needs a name, email,
password and role. Only a *person* needs a bio, school, industry and career goals, and
mentors and students fill in different halves of that. Splitting them keeps the row the
login path reads narrow, and lets profile fields be added without touching
authentication. It is a one-to-one relationship, enforced by making `profiles.user_id`
both the primary key and a foreign key.

**One table for both roles.** A mentor and a student differ by one column, `role`, not by
structure. Two tables would mean duplicating the password, email and status logic and
would make `mentorship_requests` reference two different tables. The `CHECK` constraint on
`role` keeps the values honest.

**Availability is rows, not a blob.** A mentor's weekly schedule could have been stored as
JSON in one column. Storing one row per window instead means the booking validator can ask
the database a direct question — is there a window on this weekday that contains this
time? — rather than parsing text in application code.

**Interests are a comma-separated string.** This is the one intentional denormalisation.
Tags are only ever read as a set for matching and display, never joined or aggregated, so
a `tags` table plus a join table would add two tables and a join to every mentor card for
no gain. `lib/services.js` splits and trims them in one helper.

## Normalisation

The schema is in third normal form apart from the tagging exception noted above.

- Every table has a single-column surrogate primary key, except `saved_mentors`, which
  uses the natural composite key `(mentee_id, mentor_id)` — that pair *is* the fact being
  recorded, and making it the primary key is what prevents the same mentor being saved
  twice.
- No repeating groups: a mentor with four availability windows has four rows, not four
  columns.
- No derived values are stored. A mentor's average rating and session count are computed
  with `AVG` and `COUNT` when read, so they can never drift from the reviews themselves.
- Facts live in exactly one place. A session's topic is on `sessions`; the review of that
  session is a separate row pointing at it.

## Keys and constraints

| Mechanism | Where | What it guarantees |
|---|---|---|
| `UNIQUE COLLATE NOCASE` | `users.email` | One account per address, so `Priya@` and `priya@` cannot both register |
| `UNIQUE (session_id, reviewer_id)` | `reviews` | One review per person per session |
| `UNIQUE` | `forum_groups.industry` | One forum per industry |
| Composite primary key | `saved_mentors` | A mentor can be bookmarked once per student |
| Partial `UNIQUE` index | `answers(question_id) WHERE is_accepted = 1` | A question can have at most one accepted answer |
| Composite primary key | `endorsements(endorser_id, endorsee_id, skill)` | One person can endorse one skill on one profile once |
| `CHECK (endorser_id <> endorsee_id)` | `endorsements` | Nobody endorses their own skills |
| `CHECK` | role, status, format, rating, weekday | Invalid values are rejected by the database, not just the form |
| `ON DELETE CASCADE` | most child rows | Deleting an account removes its sessions, messages and posts |
| `ON DELETE SET NULL` | `reports.reporter_id`, `audit_log.admin_id` | Moderation history survives the deletion of the account that caused it |

## Indexes

Added for the queries that run on every page rather than speculatively:

| Index | Serves |
|---|---|
| `idx_sessions_mentor (mentor_id, scheduled_at)` | A mentor's upcoming sessions; overlap checks when booking |
| `idx_sessions_mentee (mentee_id, scheduled_at)` | The student dashboard's "up next" |
| `idx_requests_pair (mentee_id, mentor_id)` | Checking whether a pair is already connected |
| `idx_notifications_user (user_id, is_read)` | The unread badge in the header, read on every page |
| `idx_reports_status (status)` | The moderation queue |
| `idx_questions_feed (visibility, hidden, created_at)` | The question list, which filters on visibility before sorting |
| `idx_answers_question (question_id, hidden)` | Counting and listing the answers on a question |

## Transactions

`db.js` exposes a `transaction()` helper that wraps `BEGIN`/`COMMIT` and rolls back on any
error. It is used wherever one user action writes several rows — booking a session and its
notification, accepting a request, resolving a report — so a failure halfway through
cannot leave the data inconsistent.

## Content visibility

Every question is `public` or `private`. A private one is readable only by its
author, by the mentors that author is connected to, and by admins. The rule is written
once, in `lib/services.js`:

- `canSeeQuestion(viewer, question)` guards a single question.
- `visibleQuestionsClause(viewer)` returns the matching SQL fragment and its parameters,
  so list pages and site-wide search filter in the database rather than fetching rows and
  hiding them afterwards.

A viewer who may not read a question gets a 404, not a "forbidden" page, so the response
does not confirm that the question exists. Students may also set `profiles.visibility` to
`connections`, which hides their profile from members they are not working with; mentors
stay listed so that they remain findable.

## Encryption at rest

Passwords are hashed with scrypt and never recovered. Resumes cannot be hashed, because a
mentor has to read one back, so `resume_reviews.resume_text` is encrypted instead:
AES-256-GCM, a fresh 12-byte IV per row, stored as `enc:v1:<iv>:<tag>:<ciphertext>`.
GCM authenticates as well as encrypts, so a tampered row fails to decrypt rather than
returning altered text, and `lib/field-crypto.js` reports that instead of showing
ciphertext. Values written before encryption existed are returned unchanged, so the
change needed no data migration.

## Schema changes

The schema is created with `CREATE TABLE IF NOT EXISTS`, so starting the app against an
existing database is safe. Columns added after the first release are applied as guarded
migrations at the bottom of `db.js`; the `onboarded` flag on `users` is the current
example.

To start over locally: `npm run reset`.
