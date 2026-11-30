# Deploying DappDrill

The web app runs on Vercel. The engine's server runs the worker and Postgres. The web app reaches the database
over TLS, checking the server against its own certificate (`DATABASE_CA`). The worker writes videos, screenshots
and traces to its disk and serves them over HTTPS: the web app checks who is asking, then sends the browser on to
a link signed with `DAPPDRILL_SECRET`, which both sides hold.

```
browser ──► Vercel (apps/web) ──TLS :5432──► server: Postgres ◄── worker
   │                                                               │
   └──────────── signed link, HTTPS :443 ──► caddy ────────────────┘
```

## 1. The server

Any Linux with Docker and 8 GB of RAM. On Alpine, as root:

```sh
apk add docker docker-cli-compose git
rc-update add docker default && service docker start
# 4 GB of swap, so a peak slows things down instead of a browser being killed
fallocate -l 4G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile
echo '/swapfile none swap sw 0 0' >> /etc/fstab && rc-update add swap boot
```

Point `ENGINE_DOMAIN` (say `engine.dappdrill.com`) at the server with an A record, and open ports 80, 443 and 5432.
Then put the repo on it, fill in `deploy/.env` from `deploy/env.example`, and start it:

```sh
cd dappdrill/deploy
cp env.example .env   # and fill it in
docker compose up -d --build
docker compose logs -f worker   # "ready: real engine, … served on port 8080"
docker compose exec db cat /certs/server.crt   # the DATABASE_CA for Vercel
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

Leave `DAPPDRILL_DEV` unset. Vercel's Hobby plan is for non-commercial use; with paying clients it is Pro.

## Backups

Every night the server dumps the database into the `backups` volume and keeps the last 14. They are on the same
disk as everything else, so copy one off now and then, or take the provider's snapshot:

```sh
docker compose cp nightly:/backups ./backups
```
