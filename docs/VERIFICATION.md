# Getting salat-calendar verified by Google

Until Google verifies the app, strangers see a warning screen at sign-in and only 100 users can ever connect. The preview and the `.ics` download are not affected. Verification is paperwork, done in the Google Cloud console; the code needs no changes. This guide replaces the short version in `docs/PLAN.md` section 8.4.

Checked on 2026-12-14 against Google's pages (links at the end). What I could not confirm is marked **(check)**.

```mermaid
flowchart LR
    A[1 Own a domain] --> B[2 Deploy on it]
    B --> C[3 Verify the domain<br/>Search Console, DNS]
    C --> D[4 Branding]
    D --> E[5 Data access:<br/>justify each scope]
    E --> F[6 Demo video]
    F --> G[7 Submit in<br/>Verification Center]
    G --> H[8 Answer Google's emails]
    H --> I[Verified]
```

## What is already done in the code

| Google asks for | Where it is |
| --- | --- |
| A public home page that explains the app, not only a login page | `/en` and `/ar` (the wizard works without signing in) |
| A privacy policy on the same domain, linked from the home page | `/en/privacy`, `/ar/privacy`; footer link and a note beside the Connect button |
| Terms of use | `/en/terms`, `/ar/terms` |
| The policy says how Google data is accessed, used, stored and shared | Privacy page, sections "Google permissions we ask for, and why" and "What we do with your Google access" |
| Compliance with the API Services User Data Policy and Limited Use | Privacy page, section "Google API Services User Data Policy" |
| Only the scopes the app uses | `scopesFor()` in `src/lib/google/googleAuth.ts` |

## Steps for you

1. **Domain.** Buy one (for example `salat.example.com` or the apex). A `*.workers.dev` address cannot be verified because you do not own it. Google's Domain Verification page says to verify the **Domain property (DNS-level)**, not a URL prefix, and that a project **Owner** must do it. The fetched pages never mention `workers.dev`; that it fails is my inference **(check)**.
2. **Deploy on the domain** (see the README "Deploy" section). Use the domain as a Worker custom domain. This also turns on the timings cache (see below).
3. **Verify the domain.** In Google Search Console add a **Domain** property and add the DNS TXT record Google gives you. Use the Google account that owns the Cloud project. The domain must also be in **Authorized domains** (the limit is ten).
4. **Branding.** Cloud console, Google Auth Platform, **Branding** (`https://console.developers.google.com/auth/branding`). Fill in: app name `salat-calendar` (it must match the name on the home page), logo 120x120, a support email **(you choose it; the repo has none)**, home page link, privacy link `https://<domain>/en/privacy`, terms link `https://<domain>/en/terms`, authorized domain. Google's page says branding must be **published** before you can request verification for data access, and that the automatic branding check usually takes minutes.
5. **Data access.** Same console, **Data Access** (`/auth/scopes`). Add the three scopes and paste the justifications below. Google rejects "future enhancements": every scope must be used in the shipped app, and each justification must say why a narrower scope will not do.
6. **Audience.** Move the publishing status from **Testing** to **In production** when you are ready for strangers. Until verification finishes they see the warning screen.
7. **Demo video.** Record it with the script below, upload to YouTube Studio, visibility **Unlisted**.
8. **Submit** in the **Verification Center** (`/auth/verification`) with the video link. Google says sensitive-scope verification can take up to about 10 days, and compliant results are valid for 7 days, so submit when you can answer emails quickly. Expect one or two rounds of questions from the Trust and Safety team.
9. **Later scope changes** mean submitting again.

Cost: free. The page I read names reading calendar events as a **sensitive** scope; restricted scopes (security assessment, paid) are the other category. `calendar.events` and `calendar.events.readonly` are sensitive per that page; `calendar.app.created` is not named there, so confirm its category on the Data Access page **(check)**. If any shows as restricted, stop and re-plan before recording.

## Scope justifications (paste into Data Access)

Write them in English. They match what the code does today.

**`https://www.googleapis.com/auth/calendar.app.created`** (always requested)

> salat-calendar creates a separate secondary calendar named "Salat" in the user's account and writes the user's prayer-time events into it (up to 12 months, five prayers a day, created, updated and deleted when the user syncs again or presses Remove all). This scope is the narrowest one that lets an app create a calendar and manage events in it: it gives no access to the user's other calendars or events. A broader scope such as calendar or calendar.events is not needed for this.

**`https://www.googleapis.com/auth/calendar.events.readonly`** (only when the user turns on "skip prayers during vacation")

> When the user turns on vacation skip, the app reads events on the user's primary calendar around the dates being synced, to find all-day out-of-office and vacation events and timed out-of-office blocks, and leaves out prayer events on those days. The event titles, dates and types are used in memory for that request and are not stored. Free/busy data is not enough because it cannot tell an out-of-office day from a meeting, and the app would then skip prayers during every meeting. The scope is read-only and is requested only when the option is on.

**`https://www.googleapis.com/auth/calendar.events`** (only when the user chooses their primary calendar as the target)

> By default the app writes to its own Salat calendar and does not need this scope. If the user explicitly chooses to put prayer events on their primary calendar instead, the app must create, update and delete events there, which calendar.app.created cannot do. The app changes only events it created: each carries a private extended property (app = "salat-calendar") and the app ignores all others. The scope is requested only for that choice.

Be ready for these reviewer questions:

- *Why not `calendar.events.owned.readonly` / `calendar.events.owned`?* Google's scope list may offer these narrower variants for events the user owns **(check the current scope list)**. Vacation events are normally owned by the user, so the read scope could probably be narrowed. Decide before submitting; changing a scope later means submitting again. If you switch, change `SCOPES` in `src/lib/google/googleAuth.ts`, the privacy page and this file together (a test keeps the privacy page and `SCOPES` in step).
- *Where is Google data stored?* Nowhere. The token is held in tab memory, sent per request and forgotten; the app does not request a refresh token; Disconnect revokes it.

## Demo video script

Google's requirements (from its Demo Video and Verification requirements pages): English; shows the whole OAuth grant flow including the **full consent screen**, with the language at the bottom left of the consent screen set to English; the browser address bar on the consent screen shows the app's **client ID**; the app shown is the one submitted (same name and branding); each requested scope's use is demonstrated; narration (voice or on-screen text) helps. Use a test Google account with a few ordinary events and one all-day "Vacation" event next week, on the production domain, signed in fresh (use a private window).

Record at 1080p. Zoom the browser to 125% so text is readable.

| Shot | What is on screen | Say or caption |
| --- | --- | --- |
| 1 | `https://<domain>/en` home page, address bar visible | "This is salat-calendar. It turns prayer times into Google Calendar events." |
| 2 | Wizard step 1: type a city, pick it, show the adhan times | "I pick my city. The times come from the AlAdhan prayer-times service." |
| 3 | Steps 2 to 4 quickly: prayers, timing, calendar. On Calendar, leave **Write to** = a separate "Salat" calendar, turn **Skip days I am away** on | "I choose my rules. I turn on vacation skip." |
| 4 | Step 6 Get it. Point at the privacy and terms links under the button, click Privacy, scroll to the permissions section, go back | "Before connecting, the privacy policy explains each permission." |
| 5 | Click **Connect Google and sync** | "I click Connect." |
| 6 | The Google consent screen, **whole screen**, address bar with `client_id=` visible, language bottom-left set to English. Pause two seconds. Scroll to show both permissions | "Google asks for two permissions: manage calendars created by this app, and read events for vacation skip." |
| 7 | Click Allow. Progress bar runs, summary shows created counts | "The app syncs month by month." |
| 8 | Open Google Calendar in another tab. Show the new **Salat** calendar with prayer events at the adhan times; open one event | "calendar.app.created: the app made a separate Salat calendar and wrote these events." |
| 9 | In Google Calendar, show next week's all-day Vacation event and that Salat has no prayer events on those days | "calendar.events.readonly: the app read my primary calendar to find the vacation and skipped those days." |
| 10 | Back to the app, sync again: summary shows 0 created, unchanged counts | "Syncing again changes nothing; events are matched by a private tag." |
| 11 | Optional second take, same account in a private window: Calendar step, **Write to** = **My primary calendar**, Connect, show the consent screen now listing the extra permission, allow, sync, show events on the primary calendar | "calendar.events: only when I choose my primary calendar does the app ask to write events there." |
| 12 | Press **Remove all Salat events**, show the confirm dialog with the count, confirm. Show Google Calendar: prayer events gone, the personal events untouched, Salat calendar gone | "Remove all Salat events deletes only the events the app created, and the empty Salat calendar." |
| 13 | Press **Disconnect Google**; show the "access was revoked" message. Optionally show `myaccount.google.com/permissions` | "Disconnect revokes the access token at Google. Nothing is stored on our side." |

Check the video against the justifications: every scope you ask for appears at consent and is visibly used (shots 8, 9, 11, 12).

## Checklist before you submit

- [ ] Domain verified in Search Console (DNS), listed in Authorized domains
- [ ] Production site live on the domain; `/en/privacy` and `/en/terms` load without signing in
- [ ] Branding published; support email set
- [ ] Authorized JavaScript origins on the OAuth client include `https://<domain>`
- [ ] Data Access lists exactly the three scopes, each with its justification
- [ ] Scope categories checked (none restricted)
- [ ] Demo video uploaded, **Unlisted**, link ready
- [ ] You can answer Google's email within a day or two

## Sources

- https://developers.google.com/identity/protocols/oauth2/production-readiness/sensitive-scope-verification
- https://support.google.com/cloud/answer/13464321 (verification requirements)
- https://support.google.com/cloud/answer/13804565 (demo video)
- https://support.google.com/cloud/answer/13804266 (domain verification)
- https://developers.google.com/terms/api-services-user-data-policy (last updated February 15, 2024 on the page I read). The page's Limited Use list is summarised on our privacy page in our own words; I could not quote the standard one-sentence affirmation from the page itself, so the privacy page states compliance in plain wording.
- Console names in step 4 to 8 come from the sensitive-scope page. It does not use the words "Audience" or "Verification Center" as menu names; the names above are the ones the console showed when the plan was written **(check)**.
