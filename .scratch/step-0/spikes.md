# Step 0 — Spike results

Status line format: `Status: open | resolved`. Findings committed with PR 1.

## Spike 5: Google daily cap and verification requirements

Status: resolved

Checked 2026-11-14 against https://developers.google.com/calendar/quota (official):

- Per minute per user per project: **600 requests** ✅ (matches plan §5)
- Per minute per project: **10,000 requests** ✅
- Daily threshold: **1,000,000 requests** per project per 24h before charges apply ✅ — the plan's "reported by a third party (confirm)" figure is now confirmed from Google directly. Under the threshold no charges apply.
- Unverified app ceiling: 100 total test users (plan §5, unchanged).

No changes needed to the plan's capacity table.

## Spike 6: `caches.default` under OpenNext on Workers

Status: resolved

Evidence: OpenNext's own Cloudflare adapter uses the Cache API inside the Worker it generates
(`packages/cloudflare/src/api/overrides/incremental-cache/regional-cache.ts`, `caches.open("incremental-cache")`).
So Cache API calls from our route-handler code run fine under OpenNext on Workers.

Conclusions:

- `TimingsCache` Cache-API implementation is viable as planned. No need to switch to KV.
- Re-tested in PR 9 (2026-12-14) by running the OpenNext build under `wrangler dev`: a POST to `/api/prayers/preview` stored the month in `caches.default` (visible as a cache blob holding the timings JSON) and repeats were faster. Caveat from Cloudflare's docs: Cache API operations have no effect on `*.workers.dev`, only on a custom domain or route.
- Local dev (`next dev` / `wrangler dev`) still uses the in-memory `Map` implementation, exactly as the plan specifies — no change.
- Backlog note stays: KV swap-in remains possible behind the same interface.

## Spike 7: Open-Meteo geocoding timezone field

Status: resolved

Checked 2026-11-14, live call:
`https://geocoding-api.open-meteo.com/v1/search?name=London&count=5&language=en&format=json`

- Every result carries a top-level `"timezone"` field with an IANA name (e.g. `"Europe/London"`, `"America/Toronto"`).
- Also returns `latitude`, `longitude`, `country`, `admin1` — everything Step 1 needs in one call.

Conclusions:

- Field name confirmed: `timezone` (not `timezones`, not nested). The plan's geocoding design works as written.
- Fair-use limit still unconfirmed precisely (Open-Meteo states free-for-non-commercial fair use; debounce + browser-side calls keep us well within it). Marked `(confirm)` only for the exact number; not blocking.

## Spikes 1–4 (Google behaviour)

Status: resolved (spike 4 partly). Run 2026-12-13 against the owner's Google account (production build, localhost:3200, app in Testing mode).

- **Spike 1, rediscovering the calendar: resolved, no.** After a page reload the app created a new "Salat" calendar each time (three after three syncs), so `calendar.app.created` does not let us find it again. The browser keeps the calendar id in `localStorage` (`calendarMemory.ts`); it is not a credential. Cost: clearing site data, or another browser, makes a new calendar.
- **Spike 3, batch size and time: resolved for size, proxy for CPU.** A 31-day month (155 events, four batches of 50) fits one request and took 11–17 s wall clock, mostly Google's write time (a month of 5 events took 1.7 s). One month in thirteen got `rateLimitExceeded` inside a batch; the retry finished it, and the re-run reported the already-written events as unchanged (151), so the retry is safe. A 1 s pause between batches was added. Worker CPU is not measured: it needs wrangler (PR 9). Chunk size stays a parameter.
- **Spike 4, popup for an unverified app: worked.** The popup, the unverified-app step and the three-scope consent worked for a test user. The exact wording and whether scopes can be unticked were not noted; the code handles an unticked scope (`hasGrantedAllScopes`) and shows a message.
- **Spike 2, updating a deleted event's id: resolved, yes.** An event deleted by hand came back when synced again: the list shows it as cancelled, and the update sets it confirmed (summary: 1 updated, 1,819 already correct). No version suffix is needed. After the calendar id fix, a full year was 1,820 added the first time, and a reload plus re-sync used the same single calendar.
