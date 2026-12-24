## Overview

tastecheck.me is a small, playful "gamified profile" app: enter a Last.fm username, get stats, achievement badges, an XP level, and an optional AI roast. The design is a **warm paper canvas with ink type and one coral accent**. Surfaces are soft cream cards and dark "night" cards with large rounded corners. A serif display voice and mono data labels give it an editorial, slightly record-sleeve feel.

**Key characteristics**

- Paper background (`--paper`), cream cards (`--card`), dark night cards (`--night`) for identity and quotes.
- One accent: coral (`--accent`). It marks the brand, unlocked achievements, primary buttons and progress.
- Three type voices: Fraunces serif for display and quotes, JetBrains Mono for labels and numbers, Inter for UI and body text.
- No hairline boxes around cards. Cards are separated by color and a soft warm shadow, never by borders.
- Everything interactive is a pill (buttons, chips, search, nav links).
- Locked things are shown, not hidden: they turn grey and get a lock.

## Source of truth

| File | What it holds |
|---|---|
| `frontend/revamp.css` | The only stylesheet. Tokens, shared components, and one short section per page. |
| `frontend/share-card.js` | The canvas versions of the night-card tokens, used for the roast share images. |
| Font Awesome 6.5.1 (CDN) | Achievement and UI icons. |
| Google Fonts | Inter (400/500/600), JetBrains Mono (400/500), Fraunces (400/500, roman + italic). |

Every page has `<body class="rv">` and links `revamp.css?v=N`. When the file changes, bump `N` on **every** page at once, so no page serves an old cached copy.

The old `style.css` and its "Refined Editorial" scoped tokens were removed. Don't reintroduce a second stylesheet.

## Colors

All tokens are CSS custom properties on `:root` in `revamp.css`.

### Paper side

| Token | Value | Use |
|---|---|---|
| `--paper` | `#f2eee3` | Page background |
| `--card` | `#fffdf8` | Cards, inputs, secondary buttons |
| `--sunk` / `--sunk-2` | `#f6f2e9` / `#efeadf` | Insets inside cards (stat tiles, achievement rows), hover |
| `--locked` | `#ebe6d9` | Locked achievement rows |
| `--rail` | `#e4ded0` | Empty segments of progress bars |
| `--line` / `--ghost` | `#ddd5c3` / `#cfc8b8` | Rare dividers, ghost numerals, disabled fill |
| `--ink` | `#1a1a1a` | Headings, strongest text |
| `--ink-2` / `--ink-3` | `#3d3a34` / `#4a463f` | Body text |
| `--muted` / `--muted-2` / `--dim` | `#5e594f` / `#6b665c` / `#7a7468` | Secondary text, labels, placeholders |
| `--icon` | `#8c8577` | Locked icons |

### Night side

| Token | Value | Use |
|---|---|---|
| `--night` | `#17171a` | Night cards, dark dialogs, active nav pill, share images |
| `--night-2` / `--night-3` / `--night-4` | `#222226` / `#26262a` / `#2a2a2f` | Insets and buttons on night |
| `--night-rail` | `#2e2e33` | Tracks and dividers on night |
| `--on-night-hi` / `--on-night` | `#f7f3ea` / `#ede8dd` | Headings / text on night |
| `--on-night-quote` | `#f3efe6` | Roast quotes |
| `--on-night-body` / `--on-night-muted` / `--on-night-dim` | `#c9c3b7` / `#a7a196` / `#b3ac9f` | Secondary text on night |

### Accent

| Token | Value | Use |
|---|---|---|
| `--accent` | `#e5533d` | Brand mark, primary buttons, unlocked tiles, progress, heading underline |
| `--accent-hover` | `#c2402c` | Hover on accent |
| `--accent-text` | `#b8392a` | Small coral text on paper (passes contrast where `--accent` doesn't) |
| `--accent-ink` | `#9e3020` | Text on `--accent-soft` |
| `--accent-soft` | `#fbe3dd` | Soft coral backgrounds (icon tiles, XP pill, feature tag) |
| `--accent-on` | `#fff1ec` | Secondary text on a coral surface |

There is one coral. The old split between a "brand red" and a deeper "achievement red" is gone.

### Dark theme

`theme.js` (loaded in every page's `<head>`, before paint) sets `<html data-theme="dark|light">` from the saved choice, else the device setting. The `theme-toggle` button in each header's nav flips it and saves it to `localStorage`. The `[data-theme="dark"]` block at the end of `revamp.css` only overrides tokens: paper becomes near-black, cards a step lighter, and night cards a step lighter again so they still read as the featured surface. Coral stays the same. Use tokens, not hex values, so new components get dark mode for free.

**Allowed exceptions:** the Shared Setlist pills on the compare page and the release-note tags use a few fixed category colors. Don't use them anywhere else.

## Typography

| Role | Face | Class | Size |
|---|---|---|---|
| Display (page H1) | Fraunces 400 | `.display` | `clamp(48px, 7vw, 76px)`, line-height 0.98 |
| Section title | Fraunces 400 | `.h2` | `clamp(32px, 4.4vw, 48px)` |
| Card title | Fraunces 500 | `.h3` (`.is-lg` 26–28px) | 22px |
| Emphasis | Upright, same color as the heading, thick coral underline | `<em>` inside `.display` / `.h2` / `.h3` | — |
| Lede | Inter, or Fraunces with `.is-serif` | `.lede` | 18px / 22px |
| Body | Inter 400 | `.body`, `.small` | 16px / 14px |
| Eyebrow / label | JetBrains Mono, uppercase, +0.12–0.14em tracking | `.eyebrow`, `.mono-label` | 12px / 11px |
| Numbers and data | JetBrains Mono 500 | `.stat-value`, chips | 24–28px |

Each page heading can underline one word in coral ("gamified.", "skipped.", "help."). It's upright, not italic.

**Italic is for quotes only:** roast text and quoted lines. Don't use it for emphasis, dates, step numbers, taglines or "vs" (that's a small mono label).

## Shape, elevation and spacing

- **Radius:** 999px for pills (buttons, chips, search, nav). 24px for `card` / `night-card`. 20–22px for feature and badge tiles. 14–16px for insets and rows. 28px for large closing panels (`seen-on`, `support-closing`).
- **Shadows** (warm, soft, used sparingly):
  - `--shadow-soft`: cards that need to lift off paper.
  - `--shadow-pill`: search bars.
  - `--shadow-accent`: coral buttons and tiles.
  - `--shadow-night`: night cards that float.
- **No borders** on cards. Use a tint change (`--sunk`, `--locked`) or a shadow instead.
- **Spacing:** pages use `.shell` (max 1160px, 28px/32px padding) as a flex column. Its `gap` sets the rhythm between sections: 112px default, 48px with `.shell-tight`. Inside a card, 18–32px padding.
- **Breakpoints:** 900px (two-column layouts stack) and 640px (mobile padding 16px, smaller type). 380px trims the nav.
- **Footer:** `body.rv` is a full-height column, so the footer stays at the bottom of short pages.

## Shared components

Build from these first. Add page-specific classes only for what's really unique.

- **Chrome:** `site-header` (`brand` + `brand-mark` flame, `site-nav` pills; the current page is a night pill via `aria-current="page"`; `nav-support` is a card pill with a coral cup). `page-footer`: "Powered by Last.fm" plus the legal links and Support in coral.
- **Text blocks:** `section-copy` (eyebrow + title + body stack), `section-head` (section-copy plus something on the right, e.g. `collected`).
- **Surfaces:** `card`, `night-card`, `inset`, `night-inset`.
- **Chips:** `chip` (sunk), `chip-accent`, `chip-soft`, `chip-ink`, `chip-night`, `chip-light`, `chip-unlocked` (white on coral).
- **Buttons:**
  - `btn` + one of: `btn-accent` (primary), `btn-card` (secondary on paper), `btn-soft` (secondary inside a card), `btn-night` (on night), `btn-outline`.
  - `is-lg` makes it taller. `round-btn` is the round coral arrow.
  - Link-buttons (`a.btn`) keep their own color, with no underline.
- **Progress:** `seg-bar` (segments, `--segs` count, `.on` = coral), `xp-track`/`xp-fill` on night, `progress` in the roast loading dialog.
- **Achievements:**
  - Unlocked: `badge-card` (landing showcase) and `ach-tile` (profile) are coral tiles with a glass `badge-icon` and a mono `badge-no` in `--accent-on`.
  - Locked: `ach-row` on `--locked` with a lock. `badge-icon.is-locked` has a lock badge.
- **Icon tiles:** `tile-icon` (sunk), `.is-soft` (coral on soft coral), `.is-accent`, `.is-glass` (on coral).
- **Grids:** `feature-grid` + `card feature` (icon, serif title, text, coral `feature-cta`). Used on About and Support.
- **Dialogs:** `modal`, plus `modal-night` for the roast result. Header row with `section-copy` and a round `modal-close`, then `modal-actions`. Unlocked achievement dialogs get a coral header.
- **Toast:** night pill, bottom center.
- **Announcement:** `ticker`, a scrolling night strip above the header on Home and Compare. Pauses on hover, stands still with reduced motion. Remove it when the news is old.

## Page recipes

| Page | Recipe |
|---|---|
| Landing (`index.html`) | `hero` (display + pill search + `score` counters: arcade digit tiles with a coral "+" tile) beside a night `sample-card` that alternates a casual and a savage roast, with a sliding `heat-pills` switch. Then the `showcase` of 4 badge cards with a `collected` meter. |
| Profile (`index.html`) | Night `id-card` (avatar ring, serif name, level chip, XP track, timeline with the Last.fm plan; `.is-pro` turns the ring `--gold` and shows the Pro badge) and a `daily` card on the side. `stats` card with Roast Me; lifetime `ach-tile` grid plus a "Still locked" list. |
| Not found (`index.html`) | Ghost night card plus `unf-card` with a numbered checklist. On mobile the card comes first. |
| Compare | `duo-search`, how-it-works `step-grid`, recent-roast marquee, then results (`matchup`, `tape`, `setlist`, joint roast card). |
| About | Hero + `about-what` card, steps, `feature-grid`, night `seen-on` panel. |
| How it works | Hero + summary, daily list, achievement grid, XP cards, level table. |
| Release notes | Hero with filter chips, sticky month TOC, month `card` groups with tagged entries. |
| Support | Hero (display, Ko-fi `btn-accent`, brush link) beside staggered `cost-card`s. Promise grid, `feature-grid` "Other ways", FAQ grid, night closing panel. |
| Privacy, Terms | One centered `card legal` (eyebrow, `.h2` title, mono date, serif section headings). |
| 404 | `nf` split: display copy, struck-through request path, buttons, beside a night "Now playing" `nf-player`. |

## Share images

The roast share PNGs (1080×1080) are drawn on a canvas by `share-card.js`, so they can't read CSS. The `SC` object copies the night tokens (`--night`, `--night-3`, `--night-rail`, `--accent`, `--on-night-hi`, `--on-night-quote`, `--on-night-muted`) and the three font stacks. **If those tokens change, update `SC` by hand.**

- **Solo card**, top to bottom: brand row with a "ROAST" eyebrow, avatar with coral ring, serif username, coral level chip, coral quote mark and italic serif quote, 3 mono stats, 12-segment XP bar, footer "Get roasted at tastecheck.me".
- **Joint card:** two avatars with a mono "VS", both names, a coral "N% compatible" chip, the quote, 3 stats, and the footer "Compare yours at tastecheck.me".

## Do

- Start a new page from `body.rv` > `.shell` > `site-header`, then shared components, then a short page section at the end of `revamp.css`.
- Use `--accent-text` for small coral text on paper, `--accent` for fills and large text.
- Keep at most one underlined word per heading.
- Keep italic for roast quotes only.
- Write copy with periods and commas instead of em dashes.
- Use mono for anything that reads as data: counts, dates, labels, XP.
- Give flex children that hold text `min-width: 0`, so long usernames and artists wrap instead of overflowing.

## Don't

- Don't add borders or hairline boxes around cards.
- Don't add a second accent color or bring back the old brand-red / achievement-red split.
- Don't write a bespoke button or chip when a `btn-*` / `chip-*` variant fits.
- Don't hide locked achievements. Show them grey with a lock.
- Don't link `revamp.css` with a version number that differs from the other pages.

## Known gaps

- **Mobile app:** the Flutter app in `mobile/` still uses the previous palette and patterns. It also doesn't bundle Fraunces or JetBrains Mono; Android serif and monospace stand in.
- **Share image tokens:** the canvas colors in `share-card.js` are a manual copy of the CSS tokens (see above).
