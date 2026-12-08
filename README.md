# osu!droid Wrapped

Year-in-review for osu!droid in seven story slides: plays, time in game, best play, accuracy, mods, player archetype, and a share card.

Static HTML/CSS/JS with no backend.

## Run locally

Requires Node.js, no dependencies:

```bash
npm start
# http://localhost:8000
```

Any static server works too, for example `python -m http.server 8000`.

## API and CORS

The site calls `new.osudroid.moe/api2/frontend` directly from the browser. The API returns `Access-Control-Allow-Origin` for any origin (checked on the profile, score history, avatar, and banner endpoints), so no proxy or Cloudflare Worker is needed.

Rate limit: 20 requests per minute. A lookup fetches at most 7 pages of score history (about 700 scores).

## Deploy to GitHub Pages

1. Repository **Settings > Pages > Deploy from a branch**
2. Branch `main`, folder `/ (root)`
3. Site: `https://larizzkk.github.io/osu-droid-wrapped/`

No secrets or environment variables involved.

## Files

| File | Purpose |
| --- | --- |
| `index.html` | Nickname form and stories frame |
| `style.css` | Styles, design tokens in `:root` |
| `app.js` | API client, stats engine, slide rendering, RU/EN strings |
| `server.js` | Local static server for testing (`npm start`) |

## What it shows

- Username plus year produces 7 slides: monthly activity, time in game, best play, accuracy with rank distribution, mods and retries, player archetype, share card
- Demo mode works without any API request
- RU/EN switch, sound effects, swipe and keyboard navigation
- A link like `?user=Name&year=2026` opens a finished result directly
- PNG export of the share card
