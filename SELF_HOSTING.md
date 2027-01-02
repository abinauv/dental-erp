# Self-hosting DentalERP

Running DentalERP on your own server, from a published image, with no build
step.

This is the operator's guide. If you want to _develop_ DentalERP, read the
[README](README.md) instead — the development stack is a different file and a
different set of trade-offs.

---

## What you need

- A Linux host with Docker Engine 24+ and the Compose plugin. 2 GB RAM is
  workable for one clinic; 4 GB is comfortable.
- A domain name pointing at that host, if you want HTTPS — and you do.
- 20 minutes.

You do **not** need Node.js, a build toolchain, or a checkout of the source.

---

## 1. Get the files

Only four files matter. Fetch them into an empty directory:

```bash
mkdir -p /opt/dental-erp && cd /opt/dental-erp

BASE=https://raw.githubusercontent.com/abinauv/dental-erp/main
curl -fsSLO $BASE/docker-compose.yml
curl -fsSLO $BASE/docker-compose.caddy.yml
curl -fsSLO $BASE/Caddyfile
curl -fsSL  $BASE/.env.production.example -o .env
```

(Cloning the repository works too and gets you the backup scripts as well —
see [Backups](#5-backups-do-this-before-you-need-it).)

## 2. Fill in `.env`

```bash
chmod 600 .env
```

Every value marked REQUIRED has to be set; the stack refuses to start
otherwise, rather than falling back to something weak. Generate the secrets:

```bash
# Database passwords — base64url, so no characters that break a URL
node -e "console.log(require('crypto').randomBytes(24).toString('base64url'))"

# NEXTAUTH_SECRET
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"

# ENCRYPTION_KEY — exactly 64 hex characters
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"

# CRON_SECRET
node -e "console.log(require('crypto').randomBytes(16).toString('hex'))"
```

No Node.js on the host? `openssl rand -base64 24`, `openssl rand -base64 32`
and `openssl rand -hex 32` produce the same thing.

Two that are easy to get wrong:

- **`NEXTAUTH_URL` must be the public HTTPS URL**, exactly as a browser will
  see it. Wrong value means redirect loops, cookies set on the wrong host, and
  sign-in refused. Serving more than one address (say the public name and a LAN
  IP)? List the others, comma-separated, in `BETTER_AUTH_TRUSTED_ORIGINS`.
- **`ENCRYPTION_KEY` cannot be rotated casually.** It encrypts stored
  payment-gateway credentials; change it and they become undecryptable. Keep a
  copy somewhere other than this server.

Then pin your version. `latest` means the next `docker compose pull` changes
what you are running without asking. Image tags are the version number
without a leading `v` (`3.3.1`, or `3.3` / `3` to follow patch or minor
releases):

```bash
DENTAL_ERP_VERSION="3.3.1"
```

## 3. Start it

```bash
docker compose up -d
```

That pulls the image, waits for MySQL to be healthy, runs the database
migrations as a one-shot `migrate` container, and only then starts the app.

```bash
docker compose ps
```

`migrate` shows as `Exited (0)` — that is success, not a failure. `mysql` and
`app` show as healthy.

```bash
curl -fsS localhost:3000/api/health   # {"status":"ok",...}
curl -fsS localhost:3000/api/ready    # {"status":"ready",...}
```

The app is bound to `127.0.0.1` and is not reachable from outside the host yet.
That is deliberate — the next step puts TLS in front of it.

### Creating the first account

Open the app and use the sign-up flow to create the first clinic and its admin
user. There is no seeded account in a production deployment, on purpose: a
default login that ships with the software is a default login that ends up in
production. Do this right after the first start: whoever signs up first is the
admin.

After that, sign-up is closed, and staff join by invitation (Staff → Invites). If
this server is meant to take in more clinics, set `CLINIC_SIGNUP="open"` in
`.env`. Anyone who can reach the address can then create a clinic and a login on
your server, so leave it out otherwise. `CLINIC_SIGNUP="closed"` refuses even the
first.

### Email

Password resets, staff invitations and reminders need a mail server. Each
clinic can set its own in Settings → Communications; the `SMTP_*` values in
`.env` are the fallback for any clinic that hasn't. With neither, nothing is
emailed. A staff member who forgets their password then needs an admin to set
a temporary one on the Staff page, and chooses their own at their next sign-in.

## 4. HTTPS

Point your domain's A record (and AAAA, if you have IPv6) at the host **first**
— certificate issuance is an HTTP challenge on port 80 and cannot succeed
before DNS resolves. Then:

```bash
# in .env
DENTAL_ERP_DOMAIN="dental.example.com"
ACME_EMAIL="you@example.com"
```

```bash
docker compose -f docker-compose.yml -f docker-compose.caddy.yml up -d
```

Caddy obtains and renews a Let's Encrypt certificate by itself. There is no
certbot to install and no renewal cron entry to forget about.

Keep passing both `-f` flags on every subsequent command, or export
`COMPOSE_FILE=docker-compose.yml:docker-compose.caddy.yml` once in your shell
profile — otherwise the next `docker compose up -d` will quietly remove Caddy
as an orphan.

Already run nginx or Traefik? Skip this file and proxy to `127.0.0.1:3000`
yourself. Forward `X-Forwarded-Proto`, or the app will build `http://` URLs
behind your `https://` and the login flow will break.

Rate limits (sign-in, OTP, booking, payments) key on the client's IP from
`X-Forwarded-For`. The simplest correct setup is a proxy that **overwrites**
it with the client address, as the bundled Caddy file does — nginx:
`proxy_set_header X-Forwarded-For $remote_addr;`. If your proxy appends
instead (`$proxy_add_x_forwarded_for`), or you have more than one hop (a CDN in
front of nginx), set `TRUSTED_PROXIES` in `.env` to the proxies' addresses or
CIDR ranges so the client can be found from the right of the chain. Without
either, requests that arrive with a forwarded chain share one rate-limit
bucket rather than trusting an address the client wrote.

## 5. Backups — do this before you need it

The scripts live in the repository:

```bash
curl -fsSLO https://raw.githubusercontent.com/abinauv/dental-erp/main/scripts/backup.sh
curl -fsSLO https://raw.githubusercontent.com/abinauv/dental-erp/main/scripts/restore.sh
chmod +x backup.sh restore.sh
```

```bash
./backup.sh                 # -> ./backups/<timestamp>/
./backup.sh /mnt/backups    # or somewhere else
```

Each backup holds a `mysqldump` of the database, a tar of the uploads volume, a
manifest, and SHA-256 checksums. The database dump uses `--single-transaction`,
so the clinic keeps working while it runs.

Nightly, via cron:

```cron
15 2 * * * cd /opt/dental-erp && ./backup.sh /mnt/backups >> /var/log/dental-backup.log 2>&1
```

**A backup on the same machine as the thing it protects is not a backup.** Copy
it off the host — object storage, another server, anywhere with a different
failure mode.

### Restoring

```bash
./restore.sh ./backups/20260803T101500Z          # says what it would do, changes nothing
./restore.sh ./backups/20260803T101500Z --yes    # actually restores
```

It verifies checksums before touching anything, stops the app, drops and
recreates the database, replaces the uploads volume, and starts the app again.

**Exercise this once, on purpose, now.** Take a backup, restore it, confirm the
app comes back. A restore path you have never run is a hypothesis. The safe way
to practise is on a second copy of the stack rather than the live one:

```bash
docker compose -p dental-erp-drill -f docker-compose.yml up -d
```

### Using S3 storage?

`backup.sh` skips the uploads tar and tells you so — the files are in your
bucket, and protecting them is the bucket's job. Turn on versioning or a
lifecycle policy there. The database backup still covers everything else.

## 6. Upgrading

```bash
./backup.sh                          # first, always
# edit .env: DENTAL_ERP_VERSION="3.3.1"
docker compose pull
docker compose up -d
```

The `migrate` container runs the new migrations before the app starts. Watch it
if you want to see them applied:

```bash
docker compose logs migrate
```

**Rolling back** means putting the old version back in `.env` and running
`docker compose up -d` again — but only if the release did not migrate the
database. A migration that dropped or rewrote a column cannot be undone by
running older code against it; that is what the backup you took first is for.
Release notes call out migrations that are not backward compatible.

**Security updates.** The sidebar shows the version you run. When that version has
a known security problem, admins see a notice on the dashboard with the version to
update to. For this the app reads DentalERP's published security advisories on
GitHub (`api.github.com`) twice a day. Nothing about your clinic is sent. To turn
it off, set `UPDATE_CHECK="false"` in `.env`. To hear about updates by email
instead, choose **Watch → Custom** on the
[GitHub page](https://github.com/abinauv/dental-erp) and tick **Releases** and
**Security alerts**.

## 7. Health checks

Two endpoints, and the difference matters:

| Endpoint      | Purpose   | Checks the database | Use for                             |
| ------------- | --------- | ------------------- | ----------------------------------- |
| `/api/health` | Liveness  | No                  | "Is this process alive?"            |
| `/api/ready`  | Readiness | Yes                 | "Should this instance get traffic?" |

Point liveness probes at `/api/health` and readiness probes at `/api/ready`.
Pointing a liveness probe at `/api/ready` means a brief database outage makes
your orchestrator kill and restart otherwise healthy containers, turning a short
blip into a restart loop. `/api/ready` returns `503` when the database is
unreachable; it never throws.

The image has a `HEALTHCHECK` against `/api/health`, so `docker ps` reports
container health with no extra configuration.

## Running the image without Compose

```bash
docker run -p 3000:3000 --env-file .env -v dental-uploads:/app/uploads   ghcr.io/abinauv/dental-erp:3.3.1
```

**Mount a volume at `/app/uploads`.** On the default `STORAGE_DRIVER=local`,
uploaded files (patient documents, scans, signed consent forms) are written to
the container filesystem. Without a volume they are destroyed the moment the
container is replaced, which is every redeploy. Already running without one?
Copy the files out before you next redeploy:

```bash
docker cp <container>:/app/uploads ./uploads-backup
```

then recreate the container with the volume mounted and copy them back.
`STORAGE_DRIVER=s3` removes this whole class of problem; see
[docs/STORAGE.md](docs/STORAGE.md).

Running the image this way does not migrate the database. The image carries the
Prisma CLI to do it:

```bash
docker run --rm --env-file .env ghcr.io/abinauv/dental-erp:3.3.1   node node_modules/prisma/build/index.js migrate deploy
```

---

## Sizing and scaling

**One instance** is the right shape for a single clinic, and it is what the
defaults assume. Local disk for uploads, no Redis, one app container.

**More than one app replica** needs two changes, and they are not optional:

1. **`STORAGE_DRIVER=s3`.** Two containers do not share a local disk, so a file
   uploaded through one is a 404 through the other. Copy your existing files
   across _before_ switching — see [docs/STORAGE.md](docs/STORAGE.md).
2. **Database connections.** Each replica opens its own pool. The arithmetic:

   ```
   replicas × DB_CONNECTION_LIMIT + headroom < MYSQL_MAX_CONNECTIONS
   ```

   `DB_CONNECTION_LIMIT` defaults to 10 and `MYSQL_MAX_CONNECTIONS` to 151, so
   four replicas is comfortable and eight is not. Leave a dozen spare for the
   migrate job and your own `mysql` shell.

   Count them all as in use: each replica opens its `DB_CONNECTION_LIMIT`
   connections when it starts and keeps them open.

**A MySQL server outside Compose** (a managed database, say): the bundled
MySQL is reached over Compose's private network without encryption. If you
point `DATABASE_URL` at a server elsewhere, add `sslaccept=strict` to it, which
verifies the server's certificate (for a private CA, add
`sslcert=/path/to/ca.pem` too). Without one of them the connection is not
encrypted. `DATABASE_URL` also takes `connection_limit`, `pool_timeout` and
`connect_timeout` (in seconds).

---

## Troubleshooting

**`migrate` exits non-zero and the app never starts.** That is the design — a
failed migration stops the deployment instead of leaving a half-migrated
database under running code. `docker compose logs migrate` has the reason.

**`/api/ready` returns 503 but `/api/health` returns 200.** The process is fine
and the database is not. Check `docker compose logs mysql`. Point liveness
probes at `/api/health` and readiness at `/api/ready` — pointing liveness at
`/api/ready` turns a brief database blip into a restart loop.

**Login redirects in a loop, or the session never sticks.** `NEXTAUTH_URL` does
not match the URL in the browser, or your proxy is not forwarding
`X-Forwarded-Proto`.

**Sign-in says DentalERP "isn't set up to be opened at" this address.** The
address in the browser is not `NEXTAUTH_URL`, and sign-in is refused from any
address the server was not told about, to stop other sites signing people in.
Open the app at its `NEXTAUTH_URL`, or set `NEXTAUTH_URL` to the address you
use and restart the app (`docker compose up -d`); list any further addresses in
`BETTER_AUTH_TRUSTED_ORIGINS`. Your data and passwords are untouched: there is
nothing to reset or restore. Version 3.2.1 and earlier reported this as
"Invalid email or password", even for the right password (#131).

**`Access denied for user` after changing a database password.** The MySQL
volume keeps the user created on first start; changing `MYSQL_PASSWORD` in
`.env` afterwards does not change it in the database. Change it in MySQL, or
start from a fresh volume and restore a backup.

**Uploaded files vanished after a redeploy.** The `uploads` volume was not
mounted. If the container still exists, rescue them before doing anything else:

```bash
docker cp <container>:/app/uploads ./uploads-backup
```

**A scheduled email or SMS was not sent.** The app sends them itself, checking
every minute; `docker compose logs app | grep outbox` shows each run that did
something. Check that `OUTBOX_INTERVAL_SECONDS` is not `0`, and that the clinic
has filled in Settings → Communications: each clinic sends through its own
SMTP server and SMS gateway. A message that failed or was not sent says why in
its log entry. The deliberate cases:

- SMS only go out between 9 AM and 9 PM IST, so a due SMS waits for 9 AM.
- A message more than 24 hours past its time, for example after the app was
  down for a day, is cancelled rather than sent late.
- A message is cancelled if the patient has since turned that channel off.

**The image will not pull on a Raspberry Pi or an ARM server.** It should —
releases publish `linux/amd64` and `linux/arm64`. Check what you actually asked
for: `docker buildx imagetools inspect ghcr.io/abinauv/dental-erp:<version>`.

---

## What this does not do yet

Stated plainly, because finding out later is worse:

- **No built-in log shipping or metrics.** Logs go to the container's stdout;
  collect them with whatever you already run.
- **The other scheduled jobs need a scheduler you provide.** Scheduled email
  and SMS are sent by the app itself. The rest (appointment reminders, recalls,
  payment reminders, automations, the daily briefing, inventory alerts and
  cleanup) are authenticated HTTP endpoints under `/api/cron/` that only run
  when something calls them. This stack does not call them yet.
- **No job queue in this stack.** Email and SMS are sent inline on the request.
  The optional Redis queue needs a worker process that is not in the image yet,
  so leave `REDIS_URL` unset here.
- **No SSO.** Credentials login only. Phase 6, also not committed.
- **No automated backup verification.** `backup.sh` checks that the dump is not
  truncated; it does not restore it somewhere to prove it works. That is the
  drill above, and it is on you to run it.
