# Deployment

The submitted entry needs a clickable URL that works on **January 15, 2027**. This app is
hosted on [Railway](https://railway.app), which runs Node directly from this repository
and gives the SQLite file a persistent disk.

## Why a volume is required

Railway rebuilds the container on every deploy. Anything written to the container's own
filesystem is thrown away when that happens. The database must therefore live on a mounted
volume, and `DB_PATH` must point at it — otherwise every deploy would silently reset the
site to seed data.

## One-time setup

```bash
railway login                       # opens a browser
railway init                        # create the project
railway up                          # first deploy
```

Then in the Railway dashboard:

1. **Add a volume.** Service → Settings → Volumes → mount it at `/data`.
2. **Set the variables** under Service → Variables:

| Variable | Value | Why |
|---|---|---|
| `DB_PATH` | `/data/mentorshipmatch.db` | Puts the database on the volume |
| `SESSION_SECRET` | output of `openssl rand -hex 32` | Signs session cookies. The app refuses to start without it in production |
| `NODE_ENV` | `production` | Enables secure cookies and proxy trust |
| `FIELD_ENCRYPTION_KEY` | *(optional)* another `openssl rand -hex 32` | Encrypts resume text at rest. Falls back to `SESSION_SECRET` if unset. Changing it makes existing resumes unreadable |
| `ANTHROPIC_API_KEY` | *(optional)* | Em answers with the Claude API when set, and with the built-in rule-based guide when not |

3. **Generate a domain.** Service → Settings → Networking → Generate Domain.

`PORT` is injected by Railway and read by `server.js`; do not set it yourself.

## What the config does

`railway.json` pins the build to Nixpacks, starts the app with `npm start`, and points
Railway's uptime probe at `/healthz`, which returns `{"ok":true}` as soon as the server is
listening. A deploy that fails the probe is restarted up to three times rather than being
left serving errors.

`.node-version` pins Node 24. The app stores data through `node:sqlite`, which needs an
`--experimental-sqlite` flag on Node 22 and runs unflagged from Node 24 onward.

## Deploying an update

Pushing to `main` triggers a deploy if the GitHub repository is connected. Otherwise:

```bash
railway up
```

## After the first deploy

- Open the URL and confirm the seeded demo accounts can sign in (`Demo1234`).
- Redeploy once and sign in again. If the session survives and the data is still there,
  the volume and `SESSION_SECRET` are both correct.
- Check `/healthz` returns `{"ok":true}`.

## Backups

The database is one file on the volume. To take a copy before a risky change:

```bash
railway ssh "cat /data/mentorshipmatch.db" > backup-$(date +%F).db
```
