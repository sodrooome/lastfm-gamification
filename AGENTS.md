# AGENTS.md

## Project Overview

**tastecheck.me** (formerly lastfm-achievements) is a web application that transforms Last.fm listening data into a gamified profile: unlockable achievements, a 10-level XP progression system, an opt-in AI "roast" of your listening habits, and a two-user compare/joint-roast feature.

- **Backend:** FastAPI (Python) — proxies Last.fm API, computes achievements and XP, generates AI roasts via OpenRouter
- **Frontend:** Static SPA — vanilla HTML/CSS/JS, no build step, no frameworks
- **Design:** Warm paper canvas, cream and dark "night" cards, one coral accent; Fraunces serif display, JetBrains Mono labels, Inter body. One stylesheet (`frontend/revamp.css`) for every page, see DESIGN.md
- **Mobile:** Flutter Android app in `mobile/` (search → profile → achievements → roast), see `mobile/README.md`

## Project Structure

```
lastfm-gamification/
├── backend/
│   ├── .env              # Last.fm / OpenRouter credentials (gitignored)
│   ├── Makefile          # serve-dev, serve-prod, format, test targets
│   ├── requirements.txt  # Python dependencies
│   ├── pytest.ini        # Pytest config
│   ├── config.py         # Env var loading (LASTFM_API_KEY, LASTFM_SHARED_SECRET, LLM_API_KEY)
│   ├── main.py           # FastAPI app, routes, mounts frontend as static files
│   ├── achievements.py   # Achievement conditions, XP calculation, level thresholds
│   ├── lastfm.py         # Async Last.fm API client (httpx)
│   ├── llm.py            # AI roast generation (OpenRouter) + per-key daily rate limit/cache
│   ├── exceptions.py     # RoastLimitExceededError, RoastNotConfiguredError, RoastServiceUnavailableError
│   ├── helpers.py        # Small route helpers: raise_if_lastfm_unavailable(), safe_int()
│   ├── _logging.py       # Logging setup
│   └── tests/            # Pytest suite (test_achievements.py, test_helpers.py, test_lastfm.py, test_llm.py, test_roast_prompt.py, test_user_routes.py)
├── frontend/
│   ├── index.html        # Landing + dashboard (profile card, achievement grids)
│   ├── compare.html      # Two-user compare + joint roast
│   ├── how-to.html       # Achievement guide
│   ├── about.html        # About page
│   ├── support.html      # Support / Ko-fi donation page
│   ├── privacy.html, terms.html, 404.html
│   ├── revamp.css        # The only stylesheet: tokens, components, every page (`body.rv`)
│   ├── share-card.js     # Canvas kit for the solo + joint roast share PNGs
│   ├── theme.js          # Dark mode: sets <html data-theme>, wires the nav toggle
│   ├── config.js         # Shared API_BASE resolution (loaded before app.js/compare.js)
│   ├── app.js            # Main app: fetch API data, DOM rendering, roast dialogs, share card
│   ├── compare.js        # Compare page logic + joint roast
│   ├── release.html      # Release notes / changelog, linked from every page's footer
│   ├── tracking.js       # Analytics (Mixpanel)
│   └── achievements-data.js
├── e2e/                  # Playwright smoke tests (kept out of frontend/, see below)
│   ├── package.json, package-lock.json
│   ├── playwright.config.js
│   └── tests/            # smoke-test.spec.js
├── mobile/               # Flutter Android app (lib/main.dart, lib/profile_screen.dart, lib/api.dart)
├── screenshot/           # Desktop and mobile screenshots
├── DESIGN.md             # Design system documentation
├── LEVELS.md             # XP system documentation
└── README.md             # Setup and usage guide
```

## Key Commands

### Backend

```bash
cd backend
pip install -r requirements.txt   # Install dependencies
make serve-dev                     # Start dev server (uvicorn --reload)
make serve-prod                    # Start prod server
make format                        # Format with Black
make test                          # Run pytest suite
```

Server runs on `http://localhost:8000`. Frontend is served as static files from the same server when `ENVIRONMENT=development`.

### Frontend

No build step. Open `frontend/index.html` directly or serve via the backend. API base URL is resolved in `frontend/config.js`, shared by `app.js`/`compare.js`.

### End-to-End Tests (`e2e/`)

Playwright smoke tests live in their own top-level `e2e/` directory, separate from `frontend/` — the entire `frontend/` directory is published as-is to GitHub Pages (`publish_dir: ./frontend` in `.github/workflows/deploy.yml`), so test tooling (`package.json`, `playwright.config.js`, `node_modules`) must not live inside it.

```bash
cd e2e
npm install       # or `npm run install` for Playwright browsers
npm test          # runs against the deployed GitHub Pages site, not localhost
npm run report    # opens the HTML report
```

## Backend Conventions

### Python

- **Formatter:** Black. Run `make format` before committing
- **Imports:** Standard library → third-party → local. Use absolute imports for local modules (e.g., `from achievements import ...`)
- **Async:** All Last.fm API calls are async using `httpx.AsyncClient`
- **Helpers:** Small reusable route helpers go in `helpers.py`, not in `main.py`, so `main.py` stays routes only
- **Error handling:** Wrap route handlers in try/except, raise `HTTPException(status_code=500)` on failure
- **Last.fm outages:** `raise_if_lastfm_unavailable()` in `helpers.py` turns account-level Last.fm errors (`LASTFM_UNAVAILABLE_ERRORS`: 8, 11, 16, 26, 29, 33 — e.g. 33 "Pro Required" since 1 Dec 2026) on the first `user.getinfo` call into a 503 with `LASTFM_UNAVAILABLE_DETAIL`, instead of a `KeyError`/500 on the next call. Used by `/user`, `/roast` and `/compare`; `/compare/roast` only uses user info for account age, so it still works without Last.fm. The frontend shows "Last.fm isn't responding right now" on a 503 (roast reads `detail` to tell it apart from an AI outage)
- **No type hints required** but preferred for route parameters

### API Client (`lastfm.py`)

- Each function creates its own `httpx.AsyncClient(timeout=LASTFM_TIMEOUT)` context manager — `LASTFM_TIMEOUT` is 10s to connect, 15s overall, since connecting to Last.fm can take 2-3s on a slow network and httpx's 5s default was tripping `ConnectTimeout`
- All endpoints return raw JSON dicts from the Last.fm API
- `fetch_user_all_top_artists()` paginates across all pages (default limit: 10,000 artists), returns a `set` of artist names plus first page data
- `fetch_user_recent_tracks()` requests `limit=200` (Last.fm's max page size for this endpoint) so the "100+ scrobbles today" daily achievement is reachable; the rarely-hit 1,000/day achievement still can't trigger off a single page — pagination would be needed for that

### AI Roast & Rate Limiting (`llm.py`)

- `get_or_cache_roast(key, context_builder, listener=roast_listener)` enforces a shared daily quota (`ROAST_LIMIT_PER_USER = 3`) per string key, caching the most recent result and raising `RoastLimitExceededError` (→ HTTP 429) once exhausted
- Solo roasts (`GET /roast/{username}`) key on the plain username; joint roasts (`POST /compare/roast`) key on `"joint:" + "|".join(sorted([user1, user2]))` so either ordering of the pair shares one quota, and pass `listener=roast_joint_listener` to reuse the same counter/cache against a different LLM prompt
- The solo roast prompt is built from the past-365-days top 50 artists with play counts (`fetch_user_top_artists_with_playcount()`, Last.fm `period=12month`) cross-referenced with the all-time top artist; `_summarize_yearly_taste()` pre-computes the angles (where the all-time #1 ranks this year, the #1 / top-5 share of plays) so the model doesn't do arithmetic. A failed past-year fetch is non-fatal — the context carries `yearly_top_artists: None` and the prompt says "unavailable"
- The counters are in-memory and single-process — see Notable Gaps below
- `GET /roast/{username}` responds with `remaining` (quota left after this call); `app.js`'s `updateRoastRemainingUI()` reflects it as a status chip in the result dialog and enables/disables the Retake button (`#roastResultRetake`, wired to re-run `confirmRoast()` without re-showing consent) accordingly

### Achievement Logic (`achievements.py`)

- Achievement names are string keys in `ALL_ACHIEVEMENTS` and `DAILY_ACHIEVEMENTS` lists
- Each achievement returns `{"name": str, "unlocked": bool, "type": "lifetime"|"daily"}`
- XP sources: scrobbles (cumulative tiers), achievements (150 XP each), unique artists (cumulative tiers)
- Max XP is 2,585, capped in `calculate_xp()`

## Frontend Conventions

### JavaScript (`app.js`)

- **No frameworks, no build tools** — vanilla DOM manipulation
- API base URL is resolved once in `config.js` (localhost → `http://localhost:8000`, else the hardcoded production URL) and shared by `app.js`/`compare.js`; `config.js` must be loaded before either script
- State management via DOM visibility toggles (`toggle(id, show)`)
- URL params (`?user=username`) control which profile loads
- `window.history.pushState` updates URL on successful load
- Achievements are split by `type` field into daily and lifetime sections
- Dark mode: `theme.js` (in `<head>`, no defer) sets `<html data-theme>` from `localStorage` or `prefers-color-scheme`; the `.theme-toggle` button in each nav flips it. `revamp.css` only overrides tokens under `[data-theme="dark"]`, so use tokens instead of hex colors
- `is_pro` from `GET /user/{username}` (Last.fm's `subscriber` flag) toggles `.is-pro` on the profile card: gold ring, Pro badge and the "Last.fm plan" row

### Shareable Roast Cards (`share-card.js`, `app.js`, `compare.js`)

- After a successful roast, the share button in the result dialog (solo, `app.js`) or on the joint-roast card (`compare.js`) builds a 1080×1080 PNG entirely client-side — no backend endpoint involved
- `share-card.js` is the shared drawing kit (loaded before `app.js`/`compare.js`): `scStartCard()` (night background + brand row), `scAvatar()`, `scName()`, `scChip()`, `scQuote()`, `scStats()`, `scSegBar()`, `scFooter()`, `scShareCanvas()`. `buildShareCardCanvas()` and `buildJointShareCardCanvas()` only compose these
- The look follows the revamp night card: `--night` background, coral avatar ring and pill, Fraunces serif name and italic quote, JetBrains Mono figures and labels, 12-segment XP bar. Colors live in the `SC` object and must be kept in sync with `revamp.css` by hand
- `scLoadFonts()` awaits the web fonts first, since canvas silently falls back to system fonts that aren't loaded yet
- The avatar is loaded with `crossOrigin="anonymous"`; if Last.fm's CDN refuses, the card draws a serif monogram instead — there is no backend proxy
- `scQuote()` shrinks the font step by step until the roast fits its height budget, and returns where it ended; everything below flows from that y rather than being anchored to the canvas bottom (an earlier anchored footer collided with long roasts)
- `scShareCanvas()` uses `navigator.share` with the PNG when the browser can share files, else a synthetic `<a download>` click

### HTML

- Uses `id` attributes for JS targeting
- Sections toggled via `d-none` class
- Achievement containers: `#dailyAchievements`, `#achievements` (unlocked tiles), `#achievementsLocked` (still-locked rows)
- Every page: `<body class="rv">` > `.shell` > `header.site-header`, then sections; the shared `page-footer` follows the shell

### CSS (`revamp.css`)

- Single stylesheet for every page; each page's `<body>` has class `rv` and links `revamp.css?v=N` (bump `N` on every page together when the file changes)
- Tokens are CSS custom properties in `:root` (paper/card/ink, `--night*` dark surfaces, `--accent*` coral)
- Build pages from the shared parts first (`shell`, `site-header`, `eyebrow`, `display`/`h2`/`h3`, `card`, `night-card`, `chip`, `btn`, `feature-grid`), then add a short page section at the end of the file
- Breakpoints: 900px (tablet) and 640px (mobile)
- `share-card.js` mirrors the night-card tokens for the canvas share images; keep them in sync by hand

## 2026 Wrapped (temporary event)

A year-end journey at `/wrapped/?user=…`, kept in its own folders so it can be removed in one go:

- `backend/wrapped/`: `GET /wrapped/2026/{username}`. Fetches at most the top 50 artists/albums/tracks (Last.fm `12month`, with exact totals from `@attr.total`), 4 quarter totals, the first scrobble of the year, last year's scrobbles up to the same day plus its top 50s (`user.getweekly*chart` takes any dates), and tags for the top 20 artists. That's 33 requests at most, 4 at a time across all visitors, cached for 6 hours. Failed parts drop their chapter instead of failing the page
- Countries and genres come from Last.fm artist tags (`countries.py`), since Last.fm has no artist country
- `frontend/wrapped/`: the page, plus `entry.css` for the front-page entry. It has its own CSS on top of `revamp.css` on purpose, as an exception to the single-stylesheet rule
  - `chart.js` draws the front page's star chart, with the typed username as a constellation (decorative, no listening data)
  - `dial.js` draws the star dial (one tick per day of the year) on canvas. It's the ground under every stop, the full constellation in the finale, and part of the share image
  - `wrapped.js` runs the journey. One `camera` value drives the dial, flame, text and zoom-out. `stopGround()` sets the dial's shape per stop, `sizeScenes()` draws the SVG scenes standing on it (record, quarter towers, genre layers). The ground heights are mirrored as `--ground` in `wrapped.css`
  - Three modes, `<html data-sky="sunrise|dark|night">`, saved as `wrappedSky` and separate from the site's `theme`. Sunrise and night have their own palette at the top of `wrapped.css`. The page doesn't load `theme.js`
- **To take it down:** delete both folders, then remove everything marked `wrapped` in `backend/main.py`, `frontend/index.html` and `frontend/tracking.js`, and this section

## Development Guidelines

### Adding Features

1. Backend changes go in the appropriate file under `backend/`
2. Frontend changes go in `frontend/` files directly
3. Run `make format` in backend before committing
4. Test by running `make serve` and opening `http://localhost:8000?user=YOUR_USERNAME`

### Environment Setup

Create `backend/.env`:
```
LASTFM_API_KEY=your_api_key_here
LASTFM_SHARED_SECRET=your_shared_secret_here
```

Get API credentials at https://www.last.fm/api/account/create. Since 1 December 2026 the account that owns the key needs an active Last.fm Pro subscription, otherwise every call returns error 33 ("Pro Required") and the routes answer 503

### Design System

Follow DESIGN.md for all UI changes. Key principles:
- Paper background, cream `card` and dark `night-card` surfaces, 24px corners
- One coral accent (`--accent`); small coral text on paper uses `--accent-text`
- Fraunces serif for headings and quotes (at most one coral-underlined word per heading; italic only for roast quotes), JetBrains Mono for labels and numbers, Inter for body
- Pill-shaped buttons, chips and nav; `btn-accent` is the primary action
- No borders around cards; separate with tint or the soft warm shadows
- Reuse shared components before adding page-specific CSS

### XP and Achievement System

Refer to LEVELS.md for complete threshold tables, formulas, and examples. Core rules:
- 12 lifetime achievements + 3 daily achievements
- XP from scrobbles, achievements (150 XP each), and unique artists
- 10 levels with escalating XP thresholds
- Max XP capped at 2,585

## Notable Gaps / TODOs

- `API_BASE` still falls back to a hardcoded production URL when not running on localhost (now centralized in `config.js` instead of duplicated, but the tradeoff is unchanged — there's no build step to inject an env-specific value)
- No linting configured for frontend (ESLint, Prettier)
- The AI roast in-memory cache/counters (`llm.py`, shared by solo and joint roasts) are single-process and non-persistent; a multi-process store (Redis/SQLite) would be needed for gunicorn deployments
- Backend test coverage is uneven (~85% overall as of this writing). `lastfm.py`, `/health`+`/ready`, the 404/500 branches on `/user`/`/roast`/`/compare`/`/compare/roast`, all `/compare` tagline tiers, the joint-roast path (`roast_joint_listener`, `_format_joint_roast_prompt`), the `_clean_roast_output`/`_is_reasoning_line` edge cases, and the achievement/`_compute_avg_listen` edge cases are all covered now. The roast prompt inputs (past-year top 50, all-time cross-reference, `_summarize_yearly_taste`), the Last.fm outage 503s (`helpers.py`), and the explicit Last.fm timeout are covered too. No known route-level or unit-level gaps remain — only the real OpenRouter integration is unexercised (every LLM test mocks the HTTP call)
