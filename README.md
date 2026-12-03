# Twinfinder backend

Backend for a site where people who got a Spotify Wrapped "Audio Twin" can find each other. Runs on **Vercel** (API) and **Supabase** (Postgres). It has **no npm dependencies**, so there is nothing to install.

How it works in one paragraph: a person posts a card with what they know about themselves and what Wrapped showed about their twin. The server looks for another card that says the same thing in reverse (a "mirror"), scores it, and offers the pair to both people. Nobody sees the other person's Instagram or Discord handle until **both** say yes.

## What's inside

```
api/            seven Vercel functions (one file = one endpoint)
lib/match.js    the matching engine (pure functions, no I/O)
lib/service.js  the rules: rate limits, auth, double-blind views, reports, email alerts
lib/mailer.js   sends email (Resend, or a test outbox on your laptop)
lib/email.js    the three emails, address hashing, the "stop all emails" token
lib/store-*.js  memory store (dev/tests) and Supabase store (production)
supabase/schema.sql   tables, indexes, locked-down security rules
public/index.html     the site: sample-card demo, or live when the API is there
test/           56 tests: engine, full API flows, email, Supabase queries, page contract
test/e2e/       optional real-browser test (Playwright, Python)
```

## Run it on your computer

```
npm run dev      # http://localhost:3000, in-memory data, no accounts needed
npm test
```

Without Supabase settings the server keeps everything in memory and forgets it on restart. On Vercel it refuses to start that way, so you can't launch by accident with a store that loses data.

## Deploy

**Before anything else: what the top of your GitHub repo must look like.** After you upload, the first screen of the repo must show these directly (not inside another folder): `api`, `lib`, `public`, `package.json`, `vercel.json`. If you see one folder instead, your files are nested: either move them up, or in Vercel set *Settings > General > Root Directory* to that folder's name and redeploy. A nested upload is the usual reason for a `404 NOT_FOUND` on the home page.

**Fastest way (one command).** Do step 1 below once, then from this folder run:

```
bash scripts/deploy.sh
```

It logs you in to Vercel, creates the project, makes the two random secrets on your machine, asks you to paste your Supabase secret key (hidden), checks that key against your database *before* deploying, saves the four environment variables, deploys to production, and runs the smoke test. You need Node 20+ and a terminal with `bash` (Mac, Linux, or Git Bash / WSL on Windows). Re-running is safe.

Run `npm run smoke -- https://YOUR-SITE.vercel.app` any time to test the live site end to end. It posts two test cards, checks the handles stay hidden until both say yes, then deletes them. Each run uses 2 of the 5 card posts your IP gets per hour.

**By hand** (what the script does, if you prefer clicking):

1. **Supabase.** Create a project. Open *SQL Editor*, paste `supabase/schema.sql`, run it. Then *Project Settings > API* and copy the project URL and the **service_role** key.
2. **GitHub.** Push this folder to a new repository (the `.gitignore` already keeps secrets out).
3. **Vercel.** *Add New > Project*, import the repository. Framework preset **Other**, leave the build command empty. Add these environment variables (see `.env.example`):
   - `SUPABASE_URL`
   - `SUPABASE_SERVICE_ROLE_KEY` (secret: it bypasses row level security, so only ever put it in Vercel)
   - `IP_SALT` (random, 32+ characters)
   - `CRON_SECRET` (random)
4. Deploy. The daily cleanup in `vercel.json` runs by itself.
5. Check it: open `https://YOUR-SITE/api/stats`. You should see `{"activeCards":0,"mutualMatches":0,"email":false}`.
6. **Optional: email alerts.** Make a free account at resend.com, add and verify your domain (the DNS records Resend shows you are what stop mail landing in spam), create an API key, then add three more Vercel variables and redeploy:
   - `RESEND_API_KEY`
   - `EMAIL_FROM` (an address on that domain, for example `Twinfinder <hello@yourdomain.com>`)
   - `PUBLIC_URL` (the site address, for example `https://yourdomain.com`; it goes into the links inside emails)

   When all three are set, `/api/stats` shows `"email":true` and the page shows the email options. Leave any out and the site simply has no email option.
   If you ran `schema.sql` before email existed, run `supabase/upgrade-email.sql` once as well.

Generate the random values with `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`.

## API

All bodies are JSON. After posting you get a **token** (`<cardId>.<secret>`). It is shown once, so the page should keep it (for example in `localStorage`) and send it as `Authorization: Bearer <token>`.

| Endpoint | What it does |
|---|---|
| `POST /api/cards` | Post a card. Returns `{ card, token, matches }`. |
| `GET /api/matches` | Your matches. Poll this (about once a minute): your twin may post later. |
| `POST /api/respond` | `{ matchId, choice: "yes" \| "no" }`. |
| `POST /api/report` | `{ matchId, reason: "fake" \| "underage" \| "harassment" \| "other", note? }`. |
| `DELETE /api/cards` | Delete your card and every match it is in. |
| `POST /api/email` | Email alerts: `{action: "set", email}`, `"resend"`, `"off"` (need your key) and `"verify"` / `"unsubscribe"` with `token` (from the links in emails). |
| `GET /api/stats` | `{ activeCards, mutualMatches, email }` for the home page (cached 60 s). `email` says whether alerts are available. |
| `GET /api/cron-cleanup` | Daily job, needs `CRON_SECRET`. |

Body for `POST /api/cards`:

```json
{
  "adult": true,
  "me":   { "country": "Japan", "city": "Osaka", "age": 25, "sign": "Libra", "since": 2018, "time": "Evening",
            "arts": ["Radiohead"], "songs": ["Karma Police"] },
  "twin": { "country": "Portugal", "city": "Lisbon", "age": 22, "sign": "Gemini", "since": 2019, "time": "Late night",
            "song": "Let Down", "artist": "Radiohead", "common": ["Beach House"] },
  "contact": { "type": "instagram", "handle": "@yourname" }
}
```

Optional: `email` (switches on alerts after the person confirms it). Required: `adult: true`, your own `age` (18+), at least 2 more details about you, at least 3 about your twin, and a contact handle. Everything else is optional. Do not send a field named `website`: it is a hidden honeypot, and any card that fills it in is rejected.

Each match you get back:

```json
{ "id": "...", "score": 100, "confidence": "confirmed", "status": "new",
  "them": { "country": "Japan", "city": "Osaka", "age": 25, "sign": "Libra", "time": "Evening", "since": 2018 },
  "shared": { "artists": ["Radiohead"] }, "fields": { "age": { "fit": 1, "both": true } }, "contact": null }
```

`status` is `new` (you haven't answered), `waiting` (you said yes), or `mutual` (both said yes, and `contact` is filled in).

Errors look like `{ "error": { "code": "invalid", "message": "...", "field": "twin" } }`. Always put API text on the page with `textContent`, never as HTML.

## How matching works

If A and B really are twins, what A read about their twin equals what B says about themselves, and the other way round.

- **Fields that must agree:** country, age, star sign. If either direction disagrees, the pair is rejected. Age one year off, or a neighbouring sign (born on the cusp), is allowed with a lower score.
- **Fields that can be fuzzy:** city (typos and accents are forgiven), join year (±1), listening time (±1 slot).
- **Weights:** age 22, city 18, music 16, sign 14, join year 14, country 8, listening time 8. Fields one side left blank are skipped, and evidence seen from one side only counts 70%.
- **Music only adds:** a shared library artist, song, or "artists in common" raises the score. A missing song never lowers it, because a top-5 list can't prove a song is absent.
- **Confidence:** `confirmed` (score 92+, 5+ fields compared, no mismatches), `likely` (80+), `possible` (60+). Below 45 points of evidence nothing is listed, even if what's there agrees.
- **Speed:** a cheap database filter (country, age ±2, neighbouring sign) shortlists up to 400 cards; only those are scored.

A test scores nearly 80,000 random pairs of made-up people: none were listed.

## The front end (`public/index.html`)

One page, two modes. On load it asks `/api/stats`. If the API answers, the page goes **live**; if not (opened as a file, or a static host with no backend), it stays a **sample-card demo** and says so on the page. So the same file works both places.

In live mode:
- Posting a card shows the private key once and keeps it in `localStorage` (`twinfinder.v1`). If the browser blocks storage, the key is held in memory for that tab and the page tells people to save it. A box on the finder page lets someone paste a key to open their card on another device.
- Returning visitors with a saved key skip the form and see their matches. The page re-checks every 60 seconds while it is open and visible, and has a "Check for new matches" button.
- Each match has Say yes / Not them, Report, and (after both said yes) the other person's handle with a copy button, plus an Instagram link when it is an Instagram handle.
- Delete needs two clicks. If the server says the card is gone or expired (401), the page forgets the key and shows the form again.
- Everything that comes from the server is put on the page with `textContent` / `createElement`, never HTML. A test fails if `innerHTML` appears in the live code.
- Screenshots people attach stay on their device (they only help the person copy details into the form).

The demo's fake "95,000 cards" scan counter is not shown in live mode, and the home page's "twins found" number becomes the real count of mutual matches.

## Email alerts

Optional, and off unless you set the three variables above. People can add an address when they post, or later from their card page.

- **Double opt-in.** The address does nothing until the person presses **Confirm** on the page the email links to. The link opens a page with a button instead of confirming on open, so mail scanners that "click" links can't switch alerts on for someone. The link works for 48 hours.
- **What gets emailed.** Only three messages: the confirmation, "you have a new match", and "you both said yes". None contains a city, handle, name or any detail about the other person. They just say there is news and link to the site.
- **Double blind still holds.** If you say yes, nothing is sent to the other person. Only a mutual yes sends mail, and only to the person who answered first (the second person is looking at the screen).
- **No spam.** At most one "new match" mail per 12 hours per card, at most 8 per card, and confirmation mails are limited per address (3 a day) and per connection (6 an hour, 15 a day).
- **"Stop all emails".** Every mail has a link that blocks that address for good and wipes it from every card. A blocked address can't be added again by anyone, so Twinfinder can't be used to pester someone. Only a keyed hash of the address is kept in the block list.
- **Privacy.** The address is stored on the card, never shown to other people, shown back to its owner only masked (`a***@gmail.com`), and deleted with the card. "Turn off alerts" on the card page forgets it straight away.
- **Locally** the emails go to a test outbox instead of the internet. See them at `http://localhost:3000/api/dev/outbox` (this route does not exist on Vercel).

## Privacy and safety

| Concern | What the code does |
|---|---|
| Contact handles | Stored in `cards`, never selected for anyone else until both people said yes. |
| Double blind | You can't tell if the other person said yes before you did. Declines, blocks, flags and deletions just make a match disappear. |
| Tokens | 256-bit random secret. Only a hash is stored. Compared in constant time. Every failure returns the same 401. |
| IP addresses | Never stored. A salted hash is kept for rate limits and the duplicate check. |
| Expiry | Cards expire after 60 days and are deleted by the daily job. |
| Delete | `DELETE /api/cards` removes the card and its matches for both sides. |
| Adults only | Own age must be 18+, twin age must be 18+, and the person must confirm. This is self-declared, not verified. |
| Rate limits | 5 cards/hour and 12/day, 3 active cards per connection, 20 wrong tokens/hour. They live in the database, so they hold across serverless instances. |
| Flooding | At most 10 matches per card, counted on both sides, so a stranger can't pile pending matches onto someone. |
| Reports | Reporting hides the match for both people. 3 different reporters flag a card out of matching. |
| Database | Row level security is on with no policies, so Supabase's public keys can read and write nothing. |
| Injection | Every input is validated and length-limited. Filters sent to Supabase quote their values (tested). |

What a match shows before consent: city, country, age, sign, listening time and join year of the other card, plus artists you both list. Country, age and sign must already agree with what your own Wrapped said, so this is mostly what you typed in yourself.

## Not done yet (honest list)

- **Not run against a live Supabase.** The SQL (`schema.sql`, `upgrade-email.sql`) was run on a real PostgreSQL 16: fresh and upgraded databases end up identical, every column the code reads or writes exists, the app's own rows insert cleanly, the CHECK rules reject bad rows, and the public keys are locked out while the server key works. What has *not* been run is the HTTP layer (Supabase's PostgREST) against the code in `lib/store-supabase.js`, which I tested against a fake `fetch`. Your first real deploy is the first live test of that part: check `/api/stats`, post a card, look in the Supabase table editor.
- **The front end was tested in a real browser against the dev server (in-memory store), not against your deployed site.** The globe on the home page still shows sample cards, and says so.
- **Email sending is tested with a fake Resend, not the real one.** The request shape, errors and limits are tested; I have not sent a real email. Do one test run with your own address after you add the Resend settings. Resend's free test sender only delivers to your own address until you verify a domain.
- **No push or SMS alerts.**
- **No CAPTCHA.** Add Cloudflare Turnstile on `POST /api/cards` if bots show up.
- **No Content-Security-Policy header** (the page uses inline scripts).
- **Rate limiting writes a row per request.** Fine for a hobby site; at large scale move it to Redis/Upstash.
- **Moderation is manual.** Use the queries at the bottom of `schema.sql`.
- **Legal.** If you have users in the EU, add a privacy notice that covers what's stored, why, for how long, and how to delete it. This code gives you deletion, expiry and data minimisation; it isn't legal advice.

## Settings

`CARD_TTL_DAYS` (60), `MAX_MATCHES_PER_CARD` (10), `MAX_ACTIVE_CARDS_PER_IP` (3), `REPORTS_TO_FLAG` (3). Rate-limit windows are in `lib/config.js`.
