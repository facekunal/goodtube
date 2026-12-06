# GoodTube

A calm, tech/AI-only YouTube feed you control: videos and Shorts mixed together, no search box, no brainrot.

V1 builds a finite page of about 30 picks per day from a list of seed channels. A classifier model (Featherless Simple Jev) scores each video once, and your likes, dislikes and hides tune the ranking. Design: [docs/goodtube_design_brainstorm.html](docs/goodtube_design_brainstorm.html) (download and open locally).

## Run it

Needs Node 22.13+ (`.nvmrc` says 24) and a [YouTube Data API key](https://console.cloud.google.com/apis/credentials).

```bash
npm install
cp .env.example .env.local   # then put your YouTube key in .env.local
npm run dev                  # http://localhost:3000, or your PORT
```

The first ingest starts with the server, then repeats every 30 minutes (change with `RSS_REFRESH_MINUTES`, 5 to 1440). The page shows "Building today's picks" until it finishes (a few minutes on the first run: videos are scored one at a time).

Set `PORT` to serve on another port. It works in the shell (`PORT=4000 npm run dev`), `.env.local` or `.env`, in that order of priority. Restart the server after changing either setting.

Docker-only settings (`TZ`, `GOODTUBE_TAG`, `GOODTUBE_DATA_DIR`, `GOODTUBE_PORT`) are listed, commented out, in `.env.example` and explained in [docs/deploy.md](docs/deploy.md).

`.env.local` is gitignored. Keys are read only in server code (`import "server-only"`); the browser never sees them.

Scoring uses the free [Simple Jev](https://featherless.ai/simple-jev/) demo by default (beta, 2 requests per second, no key). It sends each video's channel name, title, length and view count to Featherless; your likes and history are not sent. For the hosted API, set `SCORER_URL`, `SCORER_API_KEY` and optionally `SCORER_MODEL` (see `.env.example`).

## Deploy

To run it always-on in Docker on a small VM, reached over Tailscale, see [docs/deploy.md](docs/deploy.md).

## How it works

1. `data/seed-channels.json` lists channel handles (a **draft** starter list, edit freely). Handles are resolved to `UC...` IDs on first ingest and cached in SQLite (`data/goodtube.db`).
2. Ingest reads each channel's RSS feed (free), dedupes on video ID.
3. Enrich calls `videos.list` in batches of 50 for views, likes, duration, `embeddable` and the player size (which tells landscape from vertical). A video missing from the response is treated as not embeddable.
4. Cheap filters: not embeddable, already seen, hidden channel, under 20 seconds.
5. The classifier scores topic fit, quality, clickbait and topic tags, one request per video, once. It writes no text, so there is no "why you're seeing this" line yet.
6. Ranking: `quality x topic_fit x recency_decay x channel_weight x topic_weight x (1 + engagement)`, 3 per channel max, Shorts/long mix (default 30% Shorts; `POST /api/settings {"shortsRatio": 0.2}`).
7. The day's page is saved, and its videos are marked seen so they do not come back tomorrow.

Quota: about 1 unit per 50 videos plus 1 per new channel handle. `search.list` is never used.

## Checks

```bash
npm test && npm run typecheck && npm run build
```

## Open items

- Starter channel list needs your approval.
- Re-check the YouTube API policy on cached data and embed rules before relying on this long term.
- A Short is 3 minutes or less and not landscape (`lib/shorts.ts`). When YouTube reports no player size, length alone decides.
