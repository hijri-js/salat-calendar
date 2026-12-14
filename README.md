# salat-calendar

Turn a full year of prayer times into real Google Calendar events — or a downloadable `.ics` file. One pass, your own rules, one-click removal.

Open source under the Apache-2.0 licence. Part of the [hijri-js](https://github.com/hijri-js) family.

---

## What is Salat?

Salat is the five daily prayers in Islam. Their times are not fixed clock times — they follow the sun. Each prayer is tied to a position of the sun in the sky, so the time shifts a few minutes every day and drifts by hours across a year.

```mermaid
flowchart LR
    SUN[Sun position<br/>changes every day] --> F[Fajr: first light, before sunrise]
    SUN --> D[Dhuhr: just after the sun peaks]
    SUN --> A[Asr: afternoon, as shadows lengthen]
    SUN --> M[Maghrib: sunset]
    SUN --> I[Isha: after the last glow of dusk]
```

The same day, drawn as a sun arc:

```text
 sun elevation
      |
      |              * Dhuhr (sun at its highest)
      |          *         *
      |      *                 * Asr (afternoon)
      |   * Fajr (dawn)             *
      | *                               * Maghrib (sunset)
      +--------------------------------------- time
      dawn      morning     noon    afternoon   sunset
                                       Isha comes after dark: the sun plays no part
```

That is why a normal calendar event that repeats daily at 12:30 is wrong within a week. salat-calendar computes the true time for every day of the year.

## How it works

```mermaid
flowchart LR
    W[Wizard: city + rules<br/>/en and /ar] --> P[Live 7-day preview<br/>with skip reasons]
    W --> G[Google sync<br/>13 month chunks]
    W --> I[.ics download<br/>no login]
    G --> C[One-click remove all]
```

- A wizard collects a city (Open-Meteo search or GPS) and a few rules: which prayers, which days, offset, duration, rounding, a time window, Friday (Jummah) handling, and out-of-office skipping.
- Prayer times come from the AlAdhan API, cached 30 days, with a local `adhan` library fallback.
- The `prayer-engine` is a set of pure functions, shared by the browser (preview, `.ics`) and the server (Google sync). The server never trusts client times.
- Google sync writes month by month, paced by your browser. Every event is tagged `app=salat-calendar`, so re-syncing is safe and "Remove all" touches only our events.
- The Google access token lives in browser memory for the open tab only. It is never stored — no cookies, no `localStorage`, no server, no logs, no refresh token.
- No database. Your rules are saved in your own browser (`localStorage`, settings only; "Reset to defaults" clears them). Event ownership lives on the event tags.

## Status

| Works today | Coming next |
| --- | --- |
| Six-step wizard in English and Arabic, city search and GPS, live preview with real adhan times, settings saved in the browser, `.ics` download for a rolling year, Google sync, one-click removal and Disconnect, privacy and terms pages, Cloudflare Worker build (PR 9) | Your first deploy, a custom domain, and Google verification (your steps: see Deploy and [docs/VERIFICATION.md](docs/VERIFICATION.md)) |

By default every event starts exactly at the adhan; offsets, rounding and a fixed Friday time are opt-in.

## Setup

### Prerequisites

- Node 24 or newer
- pnpm (this project uses pnpm only — please never generate `package-lock.json` or `yarn.lock`)
- git

### Install and run

```bash
git clone https://github.com/hijri-js/salat-calendar.git
cd salat-calendar
pnpm install
cp .env.example .env.local
pnpm dev
```

The wizard, the live preview and the `.ics` download work without any Google setup. The Google sync additionally needs a client ID (next section).

### Google client ID (only needed for the sync)

1. Open [console.cloud.google.com](https://console.cloud.google.com), create a project named `salat-calendar`.
2. **APIs & Services → Library** → enable the **Google Calendar API**.
3. **Google Auth Platform**: set up branding (app name `salat-calendar`, your support email), audience type **External**, status **Testing**, and add your own Gmail as a **test user**.
4. **Data access**: add the scopes `calendar.app.created`, `calendar.events.readonly`, and `calendar.events`.
5. **Clients → Create client** → type **Web application** → under **Authorized JavaScript origins** add `http://localhost:3000`. Leave redirect URIs empty.
6. Copy the **Client ID** into `.env.local`:

```bash
NEXT_PUBLIC_GOOGLE_CLIENT_ID=your-client-id.apps.googleusercontent.com
```

**Why there is no client secret.** Sign-in uses the Google Identity Services token popup. The browser gets an access token directly from Google; our server only forwards it per request and forgets it. No secret is ever exchanged, so there is none to save or leak. The client ID is public by design — it ships in the page.

Until Google verifies the app, sign-in is limited to the test users you listed (100 users in total for an unverified app). The preview and the `.ics` download work for everyone.

## Development

```bash
pnpm dev          # start the dev server
pnpm lint         # ESLint
pnpm test         # Vitest with coverage
pnpm build        # production build
```

TypeScript is strict. Routes live under `src/app/` (routing only). Feature code sits together in `src/features/<feature>/`, and shared framework-free logic in `src/lib/`. The UI uses Tailwind CSS v4, native HTML elements, and Lucide icons (see [ADR 0001](docs/adr/0001-native-ui-over-shadcn.md)), with `next-intl` for English (`/en`) and Arabic (`/ar`, right-to-left).

## Tests

Tests use Vitest. `src/lib/prayer-engine/` holds pure functions only — no I/O, no framework imports — and CI enforces a **100% coverage gate** (lines, branches, and functions) on that folder. The convention for the rest of the codebase: fixtures and unit tests where it matters — cache behaviour, reconcile logic, chunk maths, and route validation.

```bash
pnpm test
```

## Deploy

The app runs as a Cloudflare Worker through [`@opennextjs/cloudflare`](https://opennext.js.org/cloudflare). The Worker is named `salat-calendar` (`wrangler.jsonc`); there are no secrets and no bindings to create.

```bash
pnpm cf:build      # build for Workers (.open-next/)
pnpm cf:preview    # build, then run on the Worker runtime locally
pnpm cf:deploy     # build, then deploy (needs wrangler login)
```

Use `pnpm cf:deploy`, not `pnpm deploy` (that is a different pnpm command).

### First deploy

1. Create a free Cloudflare account, then run `pnpm wrangler login` and approve it in the browser.
2. Set the two **build-time** variables in the shell that runs the build. Both are baked into the pages, so they cannot live in `wrangler.jsonc` and need no Worker secret:
   - `NEXT_PUBLIC_GOOGLE_CLIENT_ID`: the client ID from the section above (public by design).
   - `SITE_URL`: the public origin, for example `https://salat.example.com`. It feeds the canonical and hreflang links.
3. Run `pnpm cf:deploy`. Wrangler prints the live URL (`https://salat-calendar.<your-subdomain>.workers.dev`).
4. In the Google client, add that URL under **Authorized JavaScript origins**.
5. Sign in with Google in your own browser to test the sync. (Google blocks sign-in inside automated browsers.)

If the build fails on Windows with exit code `-1073740791` while running `next build`, run it again; the crash did not repeat in testing.

### Custom domain (needed for caching and for Google verification)

Attach your domain as a Worker custom domain (Cloudflare dashboard, Workers, `salat-calendar`, Settings, Domains and Routes), then rebuild with `SITE_URL` set to it and add it to the Google client origins.

- **The timings cache only works on a custom domain.** The Cloudflare Cache API does nothing on `*.workers.dev`. There the app still works: every month request goes to AlAdhan, and the local fallback covers failures.
- Google will not verify an app on `*.workers.dev`. See [docs/VERIFICATION.md](docs/VERIFICATION.md).
- Add a rate-limit rule for `/api/prayers/preview` (plan section 10, PR 9): Cloudflare dashboard, your domain, Security, WAF, Rate limiting rules, match URI path equals `/api/prayers/preview`, for example 60 requests per 10 seconds per IP, action Block. It needs a zone, which is why it waits for the domain.

### Notes on the Worker build

- Cache Components and Partial Prefetching are switched off in `next.config.ts`: OpenNext's Cloudflare adapter (1.21) cannot serve those pages yet (they time out with a 500). The app does not use `use cache`. Turn them back on when the adapter supports them.
- OpenNext prints a warning that Node.js middleware (Next 16's `proxy.ts`, used for the `/en` and `/ar` routing) is experimental on Cloudflare. It worked in testing.
- The security headers from `next.config.ts` are present on pages and API responses from the Worker. Static files (`/_next/static/...`) are served by Cloudflare's asset layer without them, which is harmless for JavaScript and fonts.

## License

[Apache-2.0](./LICENSE)
