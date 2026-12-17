# Deploying DappDrill

The web app runs on Vercel. The engine's server runs the worker and Postgres. The web app reaches the database
over TLS, checking the server against its own certificate (`DATABASE_CA`). The worker writes videos, screenshots
and traces to its disk and serves them over HTTPS: the web app checks who is asking, then sends the browser on to
a link signed with `DAPPDRILL_SECRET`, which both sides hold.

```
browser ──► Vercel (apps/web) ──TLS :5432──► server: Postgres ◄── worker
   │                                                               │
   └──────────── signed link, HTTPS :443 ──► caddy (edge) ─────────┘
```

The server may host other projects too. One Caddy, on its own in `/opt/edge`, holds ports 80 and 443 for all of
them, and each project adds a site file. DappDrill is one project among them: its repo is in `/opt/dappdrill`,
its compose file is `deploy/compose.yml`, and its worker joins the `edge` network.

## 1. The server

Ubuntu 24.04 with Docker, and 8 GB of RAM or more. As root:

```sh
curl -fsSL https://get.docker.com | sh
# 4 GB of swap, so a peak slows things down instead of a browser being killed
fallocate -l 4G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile
echo '/swapfile none swap sw 0 0' >> /etc/fstab
ufw allow 22/tcp && ufw allow 80/tcp && ufw allow 443 && ufw allow 5432/tcp && ufw enable
```

The shared Caddy, if the server doesn't have it yet:

```sh
docker network create edge
mkdir -p /opt/edge/sites && cd /opt/edge
echo 'import sites/*.caddy' > Caddyfile
cat > compose.yml <<'EOF'
services:
  caddy:
    image: caddy:2-alpine
    restart: unless-stopped
    ports: ["80:80", "443:443", "443:443/udp"]
    volumes: [./Caddyfile:/etc/caddy/Caddyfile:ro, ./sites:/etc/caddy/sites:ro, data:/data, config:/config]
    networks: [edge]
networks: { edge: { external: true } }
volumes: { data: {}, config: {} }
EOF
docker compose up -d
```

Point `ENGINE_DOMAIN` (say `engine.dappdrill.com`) at the server with an A record. Then put the repo in
`/opt/dappdrill`, fill in `deploy/.env` from `deploy/env.example`, and start it:

```sh
cd /opt/dappdrill/deploy
cp env.example .env   # and fill it in
docker compose up -d --build
docker compose logs -f worker   # "ready: real engine, … served on port 8080"
docker compose exec db cat /certs/server.crt   # the DATABASE_CA for Vercel
printf 'engine.dappdrill.com {\n\treverse_proxy dappdrill-worker:8080\n}\n' > /opt/edge/sites/dappdrill.caddy
cd /opt/edge && docker compose exec caddy caddy reload --config /etc/caddy/Caddyfile
```

Making and repairing tests needs Claude: put a Claude Code login in `CLAUDE_CODE_OAUTH_TOKEN` (run
`claude setup-token` on your own machine) or an API key in `ANTHROPIC_API_KEY`. Running tests needs neither.

The first start makes the database's certificate, builds the worker image (Chromium, the wallet extensions) and
applies the migrations. To update: `git pull && docker compose up -d --build`.

Before moving an app here, check that its bot check lets a server through:

```sh
docker compose run --rm worker corepack pnpm probe https://app.example.com
```

## 2. Vercel

Import the repo with **Root Directory** `apps/web` (Next.js is found on its own). Set the function region nearest
the server. Environment variables:

| Name | Value |
| --- | --- |
| `DATABASE_URL` | `postgres://dappdrill:<POSTGRES_PASSWORD>@<ENGINE_DOMAIN>:5432/dappdrill` |
| `DATABASE_CA` | the certificate printed above, all of it |
| `DAPPDRILL_SECRET` | the same as on the server |
| `ARTIFACTS_URL` | `https://<ENGINE_DOMAIN>` |
| `BETTER_AUTH_SECRET` | `openssl rand -hex 32` |
| `BETTER_AUTH_URL`, `APP_URL` | the web app's address, `https://app.example.com` |
| `SITE_URL` | the marketing site's address |
| `SMTP_URL`, `EMAIL_FROM` | for invites and password resets |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | optional, for Google sign-in |
| `ENABLE_EXPERIMENTAL_COREPACK` | `1`, so the build uses the repo's pnpm |

Leave `DAPPDRILL_DEV` unset, here and on the server: it also lets an app's URL open addresses inside the server's
network, the cloud's metadata service among them. Vercel's Hobby plan is for non-commercial use; with paying clients it is Pro.

## The phone

Tests with a wallet on a phone (Xaman) run on the `phone` service: an Android emulator with `/dev/kvm`, whose adb
server the worker reaches as `adb://phone:5037`. The server needs KVM (`ls /dev/kvm`) and 4 GB for it.

The wallets' builds come from Play only, so they are put on the server by hand, once per pinned version, under the
names their drivers give them (`pnpm phone pull xaman` makes one from a phone that has it):

```bash
mkdir -p /opt/dappdrill/deploy/builds
scp xaman-5.4.0-base.apk bigsassman:/opt/dappdrill/deploy/builds/
```

`phone-prepare` sets each wallet up on the phone the first time it boots and exits; a wallet that is set up is left
as it is. The phone's disk is the `phone` volume: Xaman counts its calls to its server, so a phone is never put
back to an earlier state, and deleting the volume means setting the wallets up again, as new installs.

```bash
docker compose logs phone-prepare         # what the set-up did
docker compose exec phone adb devices     # the emulator, once it has booted (about a minute)
```

## Moving to another server

Nothing on Vercel changes: copy the repo, `deploy/.env` and the `pgdata`, `dbcerts` and `artifacts` volumes (with
the stack stopped), start it there, then point the A record at the new server. The database keeps its role, its
password and its certificate, so `DATABASE_URL` and `DATABASE_CA` stay as they are.

## Backups

Every day the server dumps the database into `BACKUPS_DIR` (`/srv/backups/dappdrill`, or a volume of its own when
unset) and keeps the last 14. They are on the same disk as everything else, so copy them off now and then:

```sh
rsync -a root@<server>:/srv/backups/dappdrill/ ./backups/
```
