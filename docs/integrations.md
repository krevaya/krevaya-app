# Integrations

Each of these is opt-in. Add the settings to `.env`, then restart the API.

## Bucket storage

Uploads, thumbnails and fonts can live in an S3-compatible bucket (AWS S3, Cloudflare R2, Backblaze B2,
MinIO and similar) rather than the local `uploads` volume. Outside Docker, install the extra first:
`uv pip install -r pyproject.toml --extra s3`. The container image already includes it.

```
S3_BUCKET=krevaya-uploads
S3_ENDPOINT_URL=https://<account>.r2.cloudflarestorage.com   # leave empty on AWS
S3_REGION=auto
S3_ACCESS_KEY=...
S3_SECRET_KEY=...
S3_PUBLIC_URL=https://media.example.net                       # public base URL for objects
```

Browsers load these files straight from `S3_PUBLIC_URL`, and the editor paints them onto a canvas, so the
objects have to be publicly readable and served with a CORS rule that names your site, for example:

```json
[{ "AllowedOrigins": ["https://krevaya.example.net"], "AllowedMethods": ["GET"], "AllowedHeaders": ["*"] }]
```

Switching an install that already has uploads: sync the files under `media/` in the uploads volume into the
bucket with the same paths, then add the settings. Existing designs keep the `/media/...` addresses they
were saved with, so leave the volume attached as long as old designs still use them.

## Signing in

### Google

1. Create an OAuth client ("Web application") in the Google Cloud console.
2. Give it the redirect URI `<SITE_URL>/api/auth/google/callback`.
3. Put the client id and secret in `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`.

The sign-in page then offers Google. Someone signing in this way lands in the account with the same
verified email, or gets a fresh account when `ALLOW_SIGNUP` is on.

### OpenID Connect

Any OIDC provider works: Keycloak, Authentik, Authelia, Okta, Entra ID, Zitadel and so on.

```
OIDC_ISSUER=https://auth.example.net/realms/main
OIDC_CLIENT_ID=krevaya-app
OIDC_CLIENT_SECRET=...        # empty for a public (PKCE) client
OIDC_LABEL=Work account       # text on the sign-in button
```

The redirect URI to register is `<SITE_URL>/api/auth/oidc/callback`, and the issuer is everything before
`/.well-known/openid-configuration`. People are matched to accounts by verified email. If `ALLOW_SIGNUP` is
off, only people who already have an account get in; leave it on to create accounts on first sign-in.

## Stock photos and sounds

```
UNSPLASH_KEY=...    # https://unsplash.com/developers
PEXELS_KEY=...      # https://www.pexels.com/api/
FREESOUND_KEY=...   # https://freesound.org/apiv2/apply/
```

One photo key turns on search in the Photos pane; with both, people can pick the source. The Freesound key
adds a sound search to the Audio pane, CC0 results only by default. Searches go through the server, so the
keys never reach the browser.

## Webhooks

The self-hosted edition doesn't schedule or publish posts. It can hand a finished design to something that
does: an automation tool such as n8n, a scheduler with an incoming webhook, or a script of yours.

```
WEBHOOKS=true
WEBHOOK_PRIVATE_HOSTS=n8n:5678    # only for tools on your own network
```

Each person adds their own under Settings → Webhooks and copies the secret, which is shown once. From then on
the Download dialog has a Send button: pick the file type and pages as usual, add a caption, and choose where
it goes. Pages of a PNG, JPG or SVG are sent as separate files, in order.

### What arrives

A `POST` with a `multipart/form-data` body:

| field | value |
|---|---|
| `event` | `design.sent`, or `test` for the test button |
| `title` | the design's title |
| `caption` | what was typed in the dialog, may be empty |
| `design_id`, `design_url` | the design and its editor link (`design_id` is empty in a test) |
| `sent_at` | time in UTC, ISO 8601 |
| `file_count` | how many files follow |
| `file_1`, `file_2`, … | the files, with their names and content types |

The secret comes along as `Authorization: Bearer kw_...`. Check it before you trust the rest.

Answer with any 2xx status within 30 seconds. If the work takes longer, answer first and do it afterward.
Anything else, redirects included, shows up as an error in the dialog. Nothing is retried, so if an answer
came too late, look at the other end before sending again.

One send can carry up to 50 files and `UPLOAD_LIMIT_MB` in total.

### n8n

1. Add a Webhook node, set the method to POST and the authentication to Header Auth. In the credential, the
   name is `Authorization` and the value is `Bearer ` followed by the secret.
2. Add the node's production URL in Krevaya. To see the fields while you build the workflow, add its test URL
   as a second webhook, with its own credential.
3. The text fields are under `body` in the node's output, and the files are binary fields named `file_1`,
   `file_2` and so on.

### Addresses on your own network

Anyone with an account can add a webhook, so the server only connects to public https addresses unless you
say otherwise. List the hosts you trust in `WEBHOOK_PRIVATE_HOSTS`, separated by commas. Listed hosts can use
plain http too. Add the port where you can: `n8n:5678` opens that one service, `n8n` opens every port on the
host.

These requests don't go through `HTTP_PROXY`. If a host uses a certificate from your own CA, point
`SSL_CERT_FILE` at a bundle that includes it.

## Headless export

`POST /api/designs/<id>/export` returns a PNG, JPG or PDF made on the server, handy for scripts. It runs
Chromium through Playwright, which is heavy, so it stays off unless you ask for it.

```bash
uv pip install -r pyproject.toml --extra export
.venv/bin/playwright install chromium     # or set HEADLESS_BROWSER_PATH to a Chrome you have
```

```
HEADLESS_EXPORT=true
SNAPSHOT_URL=http://webapp:8460   # base URL the server can load the frontend from (compose sets this)
```

For containers, build the server image with the extra and a browser:

```bash
docker compose build --build-arg EXTRAS="s3 redis qr export" --build-arg BROWSER=1 server
docker compose up -d
```

Under the hood the server opens `/snapshot/<id>` on the frontend with a token that expires after five
minutes, waits for it to finish drawing and captures the page.

## Mail

Address confirmation and password resets are sent by email.

```
SMTP_HOST=smtp.example.net
SMTP_PORT=587
SMTP_USER=...
SMTP_PASSWORD=...
SMTP_TLS=true
EMAIL_FROM=Krevaya <noreply@example.net>
```

Leave `SMTP_HOST` empty while trying things out and the messages are printed to the API log instead.
