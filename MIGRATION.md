# Move the web app to Cloudflare Workers

`apps/web` (shtatat.al) leaves Vercel and runs on Cloudflare Workers through the OpenNext adapter (`@opennextjs/cloudflare`). `apps/api` stays on Railway with Postgres, Redis, and BullMQ. Do not deploy from this repo until the steps below are done by someone with the Cloudflare and Railway accounts. No secrets belong in git.

The owner accepts downtime while nameservers move.

## What is already in the repo

- `apps/web/wrangler.jsonc` is the Worker (`bastal-web`): `nodejs_compat`, `global_fetch_strictly_public`, static assets, a self-reference service binding, and logs/traces. The old root `wrangler.toml` targeted Cloudflare Pages (`pages_build_output_dir`) and is gone. Pages cannot run this SSR app.
- `apps/web/open-next.config.ts` uses the default OpenNext config. The root layout is `force-dynamic`, so there is no ISR cache and no R2 bucket.
- `output: "standalone"` stays in `next.config.mjs`. OpenNext reads that output (including in this monorepo), and `apps/web/Dockerfile` still copies it.
- Scripts, from the repo root:
  - `npm run preview --workspace @bastal/web` builds and serves the Worker locally (`opennextjs-cloudflare build` then `preview`, which is Wrangler).
  - `npm run deploy --workspace @bastal/web` builds and deploys. Do not run this until secrets and the zone are ready.
  - `npm run cf:build --workspace @bastal/web` is the build only.
  - `npm run cf:deploy --workspace @bastal/web` deploys an existing `.open-next` build (Workers Builds should use this so it does not build twice).

`npm run dev` is still the Next.js dev server on Node. Use `preview` to see the Workers runtime.

OpenNext warns that Node.js middleware is experimental. That is `apps/web/proxy.ts` (Clerk on almost every request). A local `wrangler dev` still ran it: `/` rendered, `/dashboard` redirected to `/sign-in`, and `/api/backend/...` without a session returned 401. A dry-run package of this build was about 20 MiB uncompressed (about 4.3 MiB gzip) and 454 static files, inside the current [64 MiB / 100,000 file](https://developers.cloudflare.com/workers/platform/limits/) paid limits. The live Railway stream was not called; that needs the real API and a signed-in session.

Workers Free allows 10 ms of CPU per request. Rendering this app needs **Workers Paid** (default 30 s CPU, no HTTP wall-clock limit while the browser stays connected). See [Workers limits](https://developers.cloudflare.com/workers/platform/limits/).

## Workers Builds

In the Cloudflare dashboard, create a Worker named `bastal-web` and connect this Git repository (Workers Builds). Settings:

| Setting | Value |
| --- | --- |
| Root directory | repository root (the npm workspaces lockfile lives here, not in `apps/web`) |
| Build command | `npm run cf:build --workspace @bastal/web` |
| Deploy command | `npm run cf:deploy --workspace @bastal/web` |
| Preview command | `npm exec --workspace @bastal/web -- opennextjs-cloudflare upload` |

The preview command uploads a version and does not promote it to production. Preview URLs are public unless you put Access in front of them. Build variables below must also be available to preview builds, or `NEXT_PUBLIC_*` will be baked in as empty.

Build caching can stay on. Watch paths can be limited to `apps/web/**` so API-only commits do not rebuild the site.

## Environment variables

Next.js inlines every `NEXT_PUBLIC_*` at **build** time. Putting one only in `wrangler secret put` does not change the running site; change it in the build environment and rebuild.

`NEXT_PUBLIC_API_URL` is not committed. `.env.example` and `docker-compose.yml` use `http://localhost:4000`. Production is whatever is set on Vercel today: the Railway service's public origin, with no path and no `/api` suffix. The browser calls same-origin `/api/backend/...`; the Worker and server components call `${NEXT_PUBLIC_API_URL}/api/...`.

### Set on the Worker

Build environment (Workers Builds → Build variables) and, for the two secrets, also the runtime:

| Name | Where | Notes |
| --- | --- | --- |
| `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` | Build variable, and a plain Worker variable | Public. Copy from Vercel. |
| `NEXT_PUBLIC_CLERK_SIGN_IN_URL` | Build variable and Worker variable | `/sign-in` |
| `NEXT_PUBLIC_CLERK_SIGN_UP_URL` | Build variable and Worker variable | `/sign-in` (public sign-up is off) |
| `NEXT_PUBLIC_API_URL` | Build variable and Worker variable | Railway origin. Copy from Vercel. |
| `NEXT_PUBLIC_SENTRY_DSN` | Build variable, optional | Not on the Vercel list you have, but the web app reads it. Empty disables Sentry. |
| `CLERK_SECRET_KEY` | Build variable **and** `wrangler secret put` | Server-only. |
| `REQUEST_INTEGRITY_SECRET` | `wrangler secret put` | 64 hex chars. Same value as on Railway, or the API will reject signed mutations. |

From `apps/web` (so Wrangler reads `wrangler.jsonc`):

```bash
npx wrangler secret put CLERK_SECRET_KEY
npx wrangler secret put REQUEST_INTEGRITY_SECRET
```

Each `secret put` deploys a new version. Prefer the dashboard secret UI if you do not want a deploy yet. Do not pass the secret on the command line.

Plain variables (the `NEXT_PUBLIC_*` names) can be set in the dashboard under the Worker's Settings → Variables, or with `npx wrangler secret put` if you would rather not keep them in config. They are public in the browser bundle anyway.

### Leave on Railway

The web app does not read these. They stay on the API service:

`DATABASE_URL`, `REDIS_URL`, `BOOTSTRAP_SECRET`, `SECURITY_FAIL_LIMIT`, `SECURITY_FAIL_WINDOW_MS`, `SECURITY_BAN_MS`, `MFA_ENFORCEMENT_ENABLED`, `API_FOOTBALL_KEY`, `ODDS_API_KEY`, `GREYHOUND_API_KEY`, `CORS_ORIGIN`, `NODE_ENV`.

`NODE_ENV` on the Worker is set by the runtime (`production` when deployed).

## CORS and preview hosts

The browser does not call Railway. It calls `/api/backend` on the web origin, and the Worker fetches Railway from the server with no `Origin` header. Nest's CORS list (`CORS_ORIGIN` in `apps/api/src/main.ts`, comma-separated) does not apply to that hop.

Still set `CORS_ORIGIN` on Railway to the web origins you expect a browser to call the API from:

- `https://www.shtatat.al`
- `https://shtatat.al`
- `http://localhost:3000` if you still develop locally against that API

A `*.workers.dev` preview does **not** need to be listed for the normal signed-in app, because those pages also use `/api/backend` on the preview host. Add the preview origin only if some page starts calling the Railway URL directly from the browser. If `CORS_ORIGIN` is unset, the API allows only `http://localhost:3000`.

Clerk is separate. In the Clerk dashboard, allow `https://www.shtatat.al` (and any `*.workers.dev` host you will actually sign in on). The Clerk DNS records below stay as they are.

## Domains and DNS

`shtatat.al` is registered at [host.al](https://host.al/en/). Nameservers today are `ns1.vercel-dns.com` and `ns2.vercel-dns.com`.

1. Add the zone `shtatat.al` to the same Cloudflare account as the Worker. Cloudflare shows two assigned nameservers (they are specific to the account; do not guess them).
2. Recreate the records below in that zone **before** switching nameservers, or mail and Clerk break as soon as DNS moves.
3. In the host.al control panel, replace `ns1.vercel-dns.com` and `ns2.vercel-dns.com` with those two Cloudflare nameservers. This is the cut-over. Resolution fails until the new nameservers answer, which is the accepted downtime.
4. Remove the old Vercel records for the site itself (the apex A/ALIAS and the `www` CNAME to Vercel). Do not proxy the Clerk records.

Clerk CNAMEs, all **DNS only** (grey cloud):

| Name | Target |
| --- | --- |
| `clerk` | `frontend-api.clerk.services` |
| `accounts` | `accounts.clerk.services` |
| `clk._domainkey` | `dkim1.l881ac0l21jw.clerk.services` |
| `clk2._domainkey` | `dkim2.l881ac0l21jw.clerk.services` |
| `clkmail` | `mail.l881ac0l21jw.clerk.services` |

Then attach the hostnames to the Worker. In `apps/web/wrangler.jsonc`, uncomment the `routes` block and deploy, or add both as custom domains in the dashboard:

- `www.shtatat.al`
- `shtatat.al`

Custom domains only succeed after the zone is on this account. Attaching them creates proxied (orange-cloud) DNS for those two names. Do that after step 3, not before.

### Apex to www (308)

`next.config.mjs` permanently redirects `shtatat.al` to `https://www.shtatat.al` (Next.js `permanent: true` is a 308) for `/` and every other path. Query strings are kept. Both hostnames must reach the Worker for that redirect to run.

A Cloudflare Redirect Rule does the same job before the request hits the Worker, if you would rather not serve the apex from the app: match hostname `shtatat.al`, status 308, target `https://www.shtatat.al/${path}` (preserve the query). One of the two is enough. The app redirect is already in the build.

## After the site is on the Worker

The live stream is proxied with `fetch` and streamed through. `node:http` / `node:https` are not a working outbound client on workerd, and the API already ends the stream well inside Node's fetch timeout (a ping every 15 s). `maxDuration` on the route is a Vercel hint; Workers ignore it. HTTP Workers have no wall-clock limit while the browser stays connected.

On Railway, `REALTIME_STREAM_MS` defaults to `50000` so a Vercel function would not be killed at 60 s and show as a browser error (`apps/api/src/realtime/realtime.controller.ts`). Once Vercel is no longer in front, set `REALTIME_STREAM_MS=240000` on the API. Browsers then reconnect every 4 minutes instead of every 50 seconds. Leave it at 50 s until the cut-over, or Vercel will keep cutting the longer stream.

Every reconnect, including that timed close, still refetches. The API does not replay events published in the gap, so skipping that refetch would leave a balance, a bet, or a notification stale.

Signed client IP/geo uses `cf-connecting-ip` and `request.cf`, then the old Vercel headers. Country is on `CF-IPCountry` by default. For city and region on server-rendered calls, turn on the Cloudflare managed transform "Add visitor location headers", or rely on `request.cf` (the proxy and server components both read it when the Worker context is present).

## Local check without real secrets

```bash
cd apps/web
NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY=pk_test_Y2xlcmsuZXhhbXBsZS5jb20k \
CLERK_SECRET_KEY=sk_test_placeholder \
NEXT_PUBLIC_CLERK_SIGN_IN_URL=/sign-in \
NEXT_PUBLIC_CLERK_SIGN_UP_URL=/sign-in \
NEXT_PUBLIC_API_URL=http://localhost:4000 \
npm run cf:build
npx wrangler dev --port 8787
```

Clerk and the API will not be real. A response from `/` (sign-in redirect or the public page) is enough to show the Worker is serving the build. Do not point this at production secrets.
