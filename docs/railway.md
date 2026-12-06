# Railway

How to run the open-source editor on [Railway](https://railway.com) from this repository. This page
covers the self-hosted editor only; it has nothing to do with Krevaya Cloud.

**Status (2026-11-28):** these steps were rehearsed locally with the same images, variables and a
root-owned volume, the way Railway runs them. They have not yet been run on a Railway account, so
treat this as a first install guide and see [Check a new install](#check-a-new-install).

## What you set up

Railway does not run `docker-compose.yml`. Dropping the file on a project canvas only imports a
starting point ([Railway: Dockerfiles](https://docs.railway.com/builds/dockerfiles#docker-compose)),
so you create the services yourself:

| Railway service | Built from | Role |
|---|---|---|
| `Postgres` | Railway's PostgreSQL database | the database |
| `server` | `backend/Dockerfile` | the API and live editing; one process, with a volume at `/data` for uploads, fonts and thumbnails |
| `webapp` | `frontend/Dockerfile` | nginx serving the editor and passing `/api`, `/ws`, `/media`, `/mcp` and `/admin` to `server`; the only public service |

Both Dockerfiles build from the repository root, so leave each service's **Root Directory** empty and
pick the Dockerfile with `RAILWAY_DOCKERFILE_PATH`.

There is no `railway.json` in this repository on purpose. Railway has deprecated config files for
services, and new services can't use them
([Railway: Config as Code](https://docs.railway.com/config-as-code)), so the settings below go in
the dashboard. Keep the service names exactly as above, because the variables refer to them.

Redis is not needed: the server runs one worker, and live editing lives in that process.

## Plans and cost

Prices and limits from [railway.com/pricing](https://railway.com/pricing) and
[Railway: Plans](https://docs.railway.com/pricing/plans), checked 2026-11-28:

- **Trial:** $5 of credit for 30 days, no credit card. Volumes up to 0.5 GB, 5 services per project
  (this install uses 3), and a crashed service restarts at most 10 times. When the credit or the 30
  days run out, the services stop, and Railway deletes Trial volumes 30 days later. Good for trying it.
- **Free:** doesn't fit. It allows one volume per project and this install needs two (the database
  and `/data`), unless uploads go to S3. It also has $1 of usage a month and services that sleep
  after 5 to 10 minutes without outbound traffic.
- **Hobby:** $5 a month, which includes $5 of usage. Volumes up to 5 GB.
- **Pro:** $20 a month per workspace. Needed for outgoing email over SMTP, which Railway blocks on
  Free, Trial and Hobby ([Railway: Outbound networking](https://docs.railway.com/networking/outbound-networking)).
  The pricing page lists built-in volume and database backups on Pro and Enterprise only.

Usage is billed as it happens: memory $10 per GB a month, CPU $20 per vCPU a month, volumes $0.15 per
GB a month, outbound traffic $0.05 per GB. Builds are free.

For a sense of scale, measured locally with `docker stats` after seeding, at rest: Postgres about
45 MB of memory, `server` about 91 MB, `webapp` about 19 MB, and 12 MB on the `server` volume. That is
about $1.50 a month of memory if nothing else happens, which fits inside Hobby's included $5. Real
usage grows with editors, uploads and exports, so check the project's **Usage** page after a week.

## Set it up

You need a Railway account and this repository (or your fork) on GitHub. Start a **new project**:
Railway's private network in projects created before October 16, 2025 is IPv6 only, and this setup
uses IPv4. Create all three services and the `webapp` domain before the first deploy, because
`server`'s settings refer to that domain. When Railway offers to import variables it found in
`.env.example`, skip it: those are local defaults (a sample `SECRET_KEY`, a localhost `SITE_URL`).

### 1. Database

New project → **Deploy PostgreSQL**. Keep the service name `Postgres`.

### 2. The `server` service

**Create** → **GitHub Repo** → this repository. Rename the service to `server`. Under
**Variables** → **Raw Editor**, paste this:

```env
RAILWAY_DOCKERFILE_PATH=/backend/Dockerfile
RAILWAY_RUN_UID=0
DATABASE_URL=postgresql+asyncpg://${{Postgres.PGUSER}}:${{Postgres.PGPASSWORD}}@${{Postgres.PGHOST}}:${{Postgres.PGPORT}}/${{Postgres.PGDATABASE}}
DATA_DIR=/data
SECRET_KEY=REPLACE_WITH_A_LONG_RANDOM_VALUE
SITE_URL=https://${{webapp.RAILWAY_PUBLIC_DOMAIN}}
COOKIE_SECURE=true
PORT=8000
```

- **`SECRET_KEY`:** replace the placeholder with the output of
  `python3 -c "import secrets; print(secrets.token_urlsafe(48))"` before you deploy. The server
  accepts any value, even an empty one, without a warning, and it signs every session with it.
- **`RAILWAY_RUN_UID=0`** runs the container as root. Railway mounts volumes as root, and the image's
  own user (uid 10001) can't write to them.
- **`DATABASE_URL`** is put together from the database's parts because the app needs the asyncpg
  driver in the URL (`postgresql+asyncpg://`), and Railway's own `DATABASE_URL` says `postgresql://`.
- **`PORT`** is the port the server listens on, so Railway's health check finds it.

Then, in the service:

- **Volume:** right-click the project canvas (or use the command palette) → create a volume, attach it
  to `server` with mount path `/data`. Uploads, thumbnails and the bundled fonts live there.
- **Settings → Deploy → Healthcheck Path:** `/api/health`.
- Leave the start command empty. The image's entrypoint applies database migrations before it starts
  the server, on every deploy. A custom start command would replace that entrypoint.
- Leave replicas at 1. Railway doesn't allow replicas with a volume, and every editor of a design has
  to reach the same process.
- No public domain: only `webapp` talks to it, over Railway's private network.

`RAILWAY_RUN_UID=0` is required. Without it the server stops at start with
`PermissionError: [Errno 13] Permission denied: '/data/media'`.

### 3. The `webapp` service

**Create** → **GitHub Repo** → the same repository. Rename it to `webapp`. Variables:

```env
RAILWAY_DOCKERFILE_PATH=/frontend/Dockerfile
API_UPSTREAM=${{server.RAILWAY_PRIVATE_DOMAIN}}:8000
WEB_LISTEN=8460
PORT=8460
```

- **Settings → Networking → Generate Domain**, target port `8460`. This is the address people use.
- **Settings → Deploy → Healthcheck Path:** `/`.

nginx looks up `server`'s private address while it runs, so `webapp` starts even if `server` isn't up
yet, and keeps working after `server` redeploys to a new address.

### 4. Deploy

Check that `SECRET_KEY` is set, then deploy the staged changes. The first `server` deploy creates the
database tables.

### 5. Load the starter content, once

`seed` adds the starter templates and copies the bundled fonts onto the volume. It must run inside the
running `server`, because Railway's pre-deploy commands don't get the volume. With the
[Railway CLI](https://docs.railway.com/cli) installed:

```bash
railway login
railway link          # pick this project
railway ssh --service server -- python -m app.cli seed
```

It prints `templates: 12 added or updated` and `fonts: 101 added or updated`, and it's safe to run
again after an upgrade.

`server` has no public domain, and Railway's SSH page says such a service is reached by its service
instance ID instead (copy it from the command palette, **Copy Service Instance ID**, and see
[Railway: SSH](https://docs.railway.com/cli/ssh)). If the command above can't connect, the simplest
way out is to set this as `server`'s **Custom Start Command** for one deploy, then clear it again:

```
/bin/sh -c "python -m app.cli migrate && python -m app.cli seed && exec uvicorn app.main:app --host 0.0.0.0 --port 8000 --proxy-headers --forwarded-allow-ips=*"
```

Don't leave it set: `seed` updates the starter templates by title, so it would undo an admin's edits
to them on every deploy.

### 6. First account

Open the `webapp` domain and sign up. The first account on a new server becomes the admin, and
registration is open to anyone who finds the address, so do this straight away. Afterwards set
`ALLOW_SIGNUP=false` on `server` if only invited people should get in; admins can still add people
in `/admin`. You can also make an admin
later with `railway ssh --service server -- python -m app.cli create-admin`, which asks for an email
and a password.

## Where your data lives

- **Designs, accounts, comments:** the `Postgres` service, on its own Railway volume.
- **Uploads, thumbnails, fonts:** the `server` volume at `/data`. To keep files out of the volume,
  set the `S3_*` variables ([configuration](configuration.md)) and back up the bucket instead.
- **Guest designs** stay in the visitor's browser and never reach the server.

Back up both. Railway's own scheduled backups are listed on Pro only. On any plan you can turn on the
database's public access (the `Postgres` service's **Networking**, which fills in
`DATABASE_PUBLIC_URL`), dump it with `pg_dump`, and turn public access off again; and copy the files
in `/data` out over `railway ssh`. Neither of these was tried on Railway yet.

## Email

Railway blocks SMTP below Pro. With `SMTP_HOST` empty, the server writes each email (sign-up checks,
password resets) to its log instead, which you can read under the service's **Logs**. Accounts work
without email; password resets need either Pro with SMTP, or an admin.

## Known limits

- **Visitor addresses.** Railway's edge passes the visitor's address in `X-Real-IP`, but nginx in
  `webapp` replaces it with the address of Railway's proxy. Every per-address limit then counts all
  visitors together: sign-in tries, sign-ups and share-link passwords (`RATE_LIMIT_LOGIN`, 10 a
  minute), password-reset emails (5 an hour for the whole install), and comments from people without
  an account on a shared link (30 a minute). Fine for a small team; worth fixing before a public
  install.
- **Headless export** (`HEADLESS_EXPORT`) needs a server image built with Chromium
  (`--build-arg BROWSER=1`), which these steps don't cover.
- A redeploy of `server` has a short downtime, because a service with a volume can't run old and new
  side by side.

## Check a new install

Run these on a fresh Railway project before telling anyone the address:

1. `https://<webapp domain>/api/health` returns `{"ok":true}`, and the editor opens.
2. After the seed step, the template gallery shows the starter templates.
3. Sign up, open a starter template as a new design, add a headline, rename the design, and upload a
   photo. The editor shows "All changes saved".
4. Redeploy `server` only (its **Deployments** → **Redeploy**). Without restarting `webapp`, the editor
   reconnects within a minute and the design is still there.
5. Restart `Postgres` and redeploy `webapp`. Sign in again: the design, its title, the headline and
   the photo are all there, and the photo's `/media/...` address still loads.
6. Read `server`'s logs for errors, and the project's **Usage** page for what the test cost.
