# GoodTube

A calm, tech/AI-only YouTube feed you control: videos and Shorts mixed together, no search box, no brainrot.

V1 builds a finite page of about 30 picks per day from a list of seed channels. Claude Haiku scores each video once, and your likes, dislikes and hides tune the ranking. Design: [docs/goodtube_design_brainstorm.html](docs/goodtube_design_brainstorm.html) (download and open locally).

## Run it

Needs Node 22.13+ (`.nvmrc` says 24), a [YouTube Data API key](https://console.cloud.google.com/apis/credentials) and an Anthropic API key.

```bash
npm install
cp .env.example .env.local   # then put your two keys in .env.local
npm run dev                  # http://localhost:3000
```

The first ingest starts with the server, then repeats about every 30 minutes. The page shows "Building today's picks" until it finishes (about a minute).

`.env.local` is gitignored. Keys are read only in server code (`import "server-only"`); the browser never sees them.

## How it works

1. `data/seed-channels.json` lists channel handles (a **draft** starter list, edit freely). Handles are resolved to `UC...` IDs on first ingest and cached in SQLite (`data/goodtube.db`).
2. Ingest reads each channel's RSS feed (free), dedupes on video ID.
3. Enrich calls `videos.list` in batches of 50 for views, likes, duration and `embeddable`. A video missing from the response is treated as not embeddable.
4. Cheap filters: not embeddable, already seen, hidden channel, under 20 seconds.
5. Haiku scores topic fit, quality, clickbait and a one-line reason, batched, once per video.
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
- Shorts detection is a duration heuristic (3 min or less) in `lib/shorts.ts`; a `UUSH` playlist check can replace it.
