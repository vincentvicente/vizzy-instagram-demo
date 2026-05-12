# vizzy-instagram-demo

Standalone full-stack SvelteKit demo of a direct Instagram API (Instagram
Login flow) integration. Built for Vizzy's long-term monitoring use case:
signed UGC creators authorize Vizzy via Instagram OAuth, then their account
info, media list, per-media insights, and account insights are fetched on
demand and rendered inline.

Sibling to `vizzy-TikTok-demo` and `vizzy-youtube-demo`. Deploys to Vercel.

---

## What this demo does

1. **Connect Instagram** — OAuth 2.0 against `www.instagram.com/oauth/authorize`. The server exchanges the code for a 1-hour short-lived token, immediately swaps it for a 60-day long-lived token, then encrypts `{user_id, access_token, expires_at}` into an HttpOnly cookie.
2. **Account info** — `username`, `name`, `account_type`, `profile_picture_url`, `followers_count`, `follows_count`, `media_count`, `biography`, `website`.
3. **Media list** — cursor-paginated list of the creator's own posts with `like_count` / `comments_count`, plus type / timestamp / thumbnail / permalink. Prev/Next buttons drive IG's `before` / `after` cursors.
4. **Per-media insights** — click a media tile to fetch `reach`, `saved`, `likes`, `comments`, `shares`, `total_interactions` (+ `views` for Reels/Video, `replies` for Stories). The endpoint picks the right metric set for the media_type.
5. **Account insights (28 d)** — `reach`, `profile_views`, `website_clicks`, `accounts_engaged`, `total_interactions` aggregated as `total_value` over the last 28 days.
6. **Refresh token** — manual `GET /refresh_access_token` to roll the long-lived token forward (IG requires it to be ≥24h old, ≤60d old).

## Constraints inherited from Instagram

- **Business or Creator account only.** Personal IG accounts cannot be queried by any IG API. Switching is one tap in the IG app: Settings → Account type and tools → Switch to professional account → Creator.
- **Tester role until app review.** Until you submit the app for App Review, only IG accounts you've added as **Instagram Tester** in the Meta Developer console (and who've accepted the invite in IG → Settings → Apps and websites → Tester invites) can complete the OAuth flow.
- **Long-lived token refresh window.** The token must be ≥24h old to refresh, and refreshing an expired token doesn't work — the user has to re-consent. The `/refresh` endpoint enforces the 24h check client-side so the UI shows a clean error.

---

## Running locally vs. on Vercel

This demo is built for Vercel. **You don't need ngrok** — Vercel gives you a real HTTPS URL that IG's OAuth redirect accepts.

The intended development loop:

1. `npm run dev` for editor feedback / TypeScript check.
2. Push to a `dev` branch on GitHub.
3. Vercel auto-deploys to a stable preview URL (`https://vizzy-instagram-demo-git-dev-<scope>.vercel.app`).
4. Test the OAuth flow on that URL.
5. Merge to `main` for the production deployment.

Running `npm run dev` against `http://localhost:5173` directly **will not work** for OAuth — IG rejects non-HTTPS / non-public redirect URIs. The local dev server is only useful for compiling and for endpoints that don't involve OAuth.

---

## Setup

You'll do three setups in parallel:

1. Clone + install this repo
2. Create a Meta Developer app with the **Instagram** product configured
3. Connect the repo to Vercel

### 1. Clone and install

```bash
git clone <this repo>
cd vizzy-instagram-demo
npm install
cp .env.example .env
```

You'll fill `.env` after the Meta + Vercel steps below. The local file is only needed if you ever want to run things that don't require IG OAuth (e.g. `npm run check`).

### 2. Create the Meta Developer app

Go to <https://developers.facebook.com/apps> → **Create app**.

1. **Use case**: choose **Other** → **Next**.
2. **App type**: choose **Business** → **Next**.
3. Name the app (e.g. `vizzy-instagram-demo`), pick a contact email → **Create app**.
4. Inside the app, **Add product** → **Instagram** → **Set up**.
5. On the Instagram product page, scroll to **API setup with Instagram login** and click **I want to use Instagram Login**.
6. **Generate access tokens** panel → **Add account** → log in with your IG Creator/Business account → IG will send a tester invite. Open IG app → Settings → Apps and websites → Tester invites → **Accept**.
7. **Business login settings** panel:
   - **OAuth redirect URIs** → paste both:
     - `https://vizzy-instagram-demo.vercel.app/api/instagram/auth/callback` (production)
     - `https://vizzy-instagram-demo-git-dev-<your-scope>.vercel.app/api/instagram/auth/callback` (dev branch — fill in your Vercel scope after step 3)
   - Permissions: ensure `instagram_business_basic` and `instagram_business_manage_insights` are checked.
8. Copy the **Instagram App ID** and **Instagram App Secret** from this panel. ⚠️ These are different from the Facebook App ID/Secret shown at the top of the dashboard.

### 3. Deploy to Vercel

1. Push the repo to GitHub.
2. <https://vercel.com/new> → **Import** the repo.
3. Project name: `vizzy-instagram-demo` (matches the URLs above).
4. **Environment Variables** — add:
   ```
   INSTAGRAM_CLIENT_ID         = <Instagram App ID from step 2>
   INSTAGRAM_CLIENT_SECRET     = <Instagram App Secret from step 2>
   INSTAGRAM_REDIRECT_ORIGIN   = https://vizzy-instagram-demo.vercel.app
   SESSION_SECRET              = <run the command below>
   ```
   Generate `SESSION_SECRET`:
   ```bash
   node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
   ```
5. Deploy.

### 4. (Optional) Wire up the `dev` branch for an iteration loop

If you want to test against a preview deploy before merging:

1. Create a `dev` branch and push.
2. In Vercel project → Settings → Environment Variables, for the `dev` branch only, override `INSTAGRAM_REDIRECT_ORIGIN` to the dev branch URL: `https://vizzy-instagram-demo-git-dev-<scope>.vercel.app`.
3. Make sure that URL is also in the Meta console's OAuth redirect URIs list.

---

## Endpoints

All endpoints are server-side proxies. The browser never sees `client_secret` or `access_token` — both are kept server-side, with the token traveling inside an AES-256-GCM-encrypted HttpOnly cookie.

| Method | Path | Forwards to |
|---|---|---|
| GET  | `/api/instagram/auth/url`                    | builds `www.instagram.com/oauth/authorize` URL + sets CSRF state cookie |
| GET  | `/api/instagram/auth/callback`               | `POST /oauth/access_token` (short-lived) → `GET /access_token` (long-lived) |
| POST | `/api/instagram/auth/refresh`                | `GET /refresh_access_token` (24h-old guard enforced server-side) |
| GET  | `/api/instagram/auth/me`                     | reports session state to UI |
| POST | `/api/instagram/auth/logout`                 | clears the encrypted cookie |
| GET  | `/api/instagram/my/profile`                  | `GET /v23.0/me?fields=...` |
| GET  | `/api/instagram/my/media?limit=N&after=...`  | `GET /v23.0/me/media?fields=...` (cursor-paged) |
| GET  | `/api/instagram/my/media/{id}`               | `GET /v23.0/{media-id}?fields=...` |
| GET  | `/api/instagram/my/media/{id}/insights?media_type=...` | `GET /v23.0/{media-id}/insights?metric=...` (metric set chosen by media_type) |
| GET  | `/api/instagram/my/insights?days=N`          | `GET /v23.0/{ig-user-id}/insights?metric=...&metric_type=total_value` |

---

## Project layout

```
src/
  lib/server/
    instagram.ts          # endpoints, scopes, fetch helpers (graph.instagram.com + api.instagram.com)
    instagramSession.ts   # AES-256-GCM encrypted cookie session + CSRF state cookie
  routes/
    +page.svelte          # the demo UI
    +layout.svelte
    api/instagram/
      auth/
        url/+server.ts          # builds authorize URL with CSRF state
        callback/+server.ts     # code → short-lived → long-lived token
        refresh/+server.ts      # ig_refresh_token (24h-old guard)
        me/+server.ts           # session probe for the UI
        logout/+server.ts       # clear session cookie
      my/
        profile/+server.ts                # /me
        media/+server.ts                  # /me/media (paginated)
        media/[id]/+server.ts             # single media
        media/[id]/insights/+server.ts    # per-media insights
        insights/+server.ts               # account-level insights
static/
```

---

## Troubleshooting

| Symptom | Cause / Fix |
|---|---|
| `Invalid redirect_uri` on the authorize screen | The URI in the Meta console must EXACTLY match `${INSTAGRAM_REDIRECT_ORIGIN}/api/instagram/auth/callback` (no trailing slash, scheme matches, host matches). |
| Authorize screen loads but says the account isn't eligible | The IG account is still Personal, or it's not on the app's Tester list, or the tester invite hasn't been accepted in IG → Settings → Apps and websites. |
| `connect_error=long_token_exchange_failed` | Almost always means `INSTAGRAM_CLIENT_SECRET` is wrong (e.g. you copied the Facebook App Secret by mistake — they're different fields on the Meta dashboard). |
| `/refresh` returns `token_too_fresh` | Long-lived token is < 24h old. Wait, or re-consent if you just generated it for testing. |
| Account insights returns empty `data: []` | Account hasn't had enough activity in the window. Either widen `?days=` or test against a more active account. |
| Per-media insights returns `(#100) The value must be a valid insights metric` | The media_type sent by the UI doesn't match what IG considers the post to be. Refresh the media list (the type comes from the `/me/media` response) — for very new posts IG sometimes reports them differently. |
| Encrypted cookie not validating after a deploy | `SESSION_SECRET` changed between deploys. Every signed-in user is logged out. Re-connect. |

---

## From demo to production

- **Persist per-creator tokens** in a DB (encrypted) keyed by `user_id`. The cookie approach is fine for demo / single-user-per-browser but doesn't scale to monitoring N creators from a single back-end job.
- **Background refresh**: scheduled job that refreshes any long-lived token > 24h old and < 50d old. Tokens that have lapsed past 60d require the user to re-consent.
- **App Review** to lift the Tester restriction: `instagram_business_basic` is approvable without business verification; `instagram_business_manage_insights` typically needs a recorded demo + business verification.
- **Rotate `SESSION_SECRET`** on a regular cadence (it forces re-login but limits cookie-replay blast radius).
- **Webhook integration** for real-time post / comment / mention events instead of polling — IG exposes these via Meta Webhooks.

---

## License

Internal demo, unlicensed.
