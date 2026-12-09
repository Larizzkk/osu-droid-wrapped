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

Rate limit: 20 requests per minute, and the API does not expose its `ratelimit-*` or `Retry-After` headers through CORS. The client keeps its own sliding window of 18 requests per minute and backs off for 11 seconds if a 429 still arrives.

A lookup reads every score history page that belongs to the chosen year. It first skips pages newer than that year with an exponential search refined by a binary search, then pages forward until the scores fall before January 1. There is no fixed page cap. Instead there is a 150 second budget, and if it runs out the app reports the history as incomplete instead of claiming the year had no plays.

Beatmap details (title, difficulty, BPM, star rating), the link to the map page, and its background image come from `osu.direct`. That mirror also sends `Access-Control-Allow-Origin: *` and allows 120 requests per minute; a lookup uses at most 4 of them. If it fails, the slides still render with the filename from the score history and no link.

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
- Best play and most replayed beatmap show the map background and a link to its page
- Play counts say so when the history was not read to the end, and empty years show a dash instead of borrowed profile values
- Peak hour and night or day window are labelled UTC, because score timestamps are UTC
- PNG export of the share card, about 1600px wide
