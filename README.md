# Bridge Reader

K-12 AI-assisted English reading app for ESL kids — adjustable word difficulty, story world, and embodied vocabulary practice (“Act it out”). Latest playable build is **v28** (v27 game layer + act-it-out beats).

[![Bridge Reader promo — Real news, made readable](site/media/bridge-reader-promo-poster.png)](https://penpenml.github.io/bridge-reader/site/media/bridge-reader-promo.mp4)

Watch the promo (mp4) or open the **[live demo](https://penpenml.github.io/bridge-reader/)**.

- **Live (after merge + GitHub Pages):** https://penpenml.github.io/bridge-reader/
- **This repo:** [penpenml/bridge-reader](https://github.com/penpenml/bridge-reader)

## Run locally

From the repository root:

```bash
cd bridge-reader
python3 -m http.server 8765
```

Open:

- **Landing (canonical entry):** http://127.0.0.1:8765/site/
- **Playable demo:** http://127.0.0.1:8765/site/play.html
- **GitHub Pages:** http://127.0.0.1:8765/ → redirects to `site/` (landing)
- **Frozen monoliths (reference only):** `legacy/story-world-v27.html`, `legacy/story-world-v28.html`

ES modules require HTTP (not `file://`).

## Folder layout

```
bridge-reader/
  index.html          # GitHub Pages root → redirects to site/
  .nojekyll           # disable Jekyll on Pages
  legacy/             # frozen HTML snapshots (not maintained after cutover)
  site/               # landing + playable modular build (no build step)
    index.html        # static landing page
    play.html         # game shell (was index.html)
    media/            # promo mp4 + poster (served by Pages)
    css/              # tokens, reader, world, game, act, duo, landing
    js/
      boot.js         # module entry
      store.js        # br4_* localStorage wrapper
      data/content.js # CARDS, TEXTS, STRUCT, world defs, …
      app.js          # reader + world + game + act runtime
      parse/ world/ game/ act/  # layer boundaries (docs / future splits)
  tools/
    extract_site.py   # regenerate site/ from legacy/story-world-v28.html
```

`br4_*` keys and JSON shapes match the v28 monolith (`legacy/story-world-v28.html`).

## Deploy (Penny)

1. Repo **Settings → Pages**
2. **Source:** Deploy from a branch
3. **Branch:** `main` (after PRs merge)
4. **Folder:** `/ (root)` — `index.html` redirects to `site/`

Expected URL: **https://penpenml.github.io/bridge-reader/**

## Smoke checklist

See Project store: `/cursor/stores/self/internal/smoke-checklist.md` (or run the boot tests there after each refactor PR).

Quick checks used for PR 2:

- [x] `GET /` and `GET /site/` return 200 (landing) over `python3 -m http.server`
- [x] `GET /site/play.html` loads the game (`document.documentElement.worldon`, map in `#screen`)

### Parity check (`site/` vs `legacy/story-world-v28.html`)

With the dev server running on port 8765:

```bash
npm install
npm run demo-check
```

Playwright checks the landing CTA → `play.html`, then opens `site/play.html` and `legacy/story-world-v29.html`, comparing map HUD, training hotspots, duo v29 behavior, reader UI, and `br4_*` parity. Screenshots land in the Project store `media/` (override with `DEMO_CHECK_MEDIA=/path`).

Full manual checklist (map, reader, game, act, persistence) is in the store doc; run before release.

## Legacy policy

- **Do not delete** monoliths from history; they live under `legacy/` after refactor.
- Git tags `story-world-v27` and `story-world-v28` point at the commits that first added each file on `main`.
- Bugfixes and features land in `site/` only.