# Football Analytics V2 — API backend starter

## What this provides
- `GET /api/fixtures?date=YYYY-MM-DD` — selected competitions' fixtures (cached 5 min).
- `GET /api/fixtures?date=YYYY-MM-DD&league=39` — one competition's fixtures.
- `GET /api/live` — live fixtures across the five selected competitions in **one provider request**, cached 45 sec.
- `GET /api/match/:fixtureId` — fixture, events and available match statistics, cached 30 sec while live.
- `GET /api/health` — server health.

## Selected API-Football competition IDs
The defaults are commonly used IDs:
- Premier League: 39
- La Liga: 140
- Bundesliga: 78
- Serie A: 135
- UEFA Champions League: 2

Confirm IDs, current season and coverage from the provider's `/leagues` endpoint/account dashboard before relying on them. API coverage varies by league, season and fixture.

## Run locally
1. Install Node.js 18+.
2. Copy `.env.example` to `.env` and set `APIFOOTBALL_KEY`.
3. Load environment variables in your shell (or use a local dotenv runner).
4. `npm start`
5. Test `http://localhost:3000/api/health`, then `/api/live`.

No third-party packages are required by this starter. The `.env` file must never be committed or placed in browser code.

## Frontend integration
Call your own backend, never API-Football directly from the browser:
```js
const live = await fetch("/api/live").then(r => r.json());
const fixture = await fetch("/api/match/123456").then(r => r.json());
```
Render the `data` property. A `cached: true` response means the backend served a cached copy.

## Request-efficient polling policy
- Live list: poll every 45–60 seconds only while the Live screen is visible and at least one selected-league match is in progress.
- Match detail: poll every 30–60 seconds only for a match the user has opened.
- Fixtures: refresh every 5–15 minutes on match days; otherwise cache for hours.
- League IDs/seasons/coverage: refresh daily at most.
- Team season statistics: refresh daily, not per screen render.
- Batch fixture IDs with the provider's `ids` parameter (up to 20 IDs where supported) instead of one request per match.
- Stop polling when the tab is hidden; use a single shared poller, not one timer per match card.
- Add a daily request counter and disable automatic refresh before the provider quota is exhausted.

## Important data caveats
- The provider documents fixture statistics with a `half` parameter for halftime statistics; availability still depends on competition/fixture coverage.
- `fixtures?id=...` can include events and available statistics. Check response `statistics` for each fixture before rendering a metric.
- Goals and cards can be derived from events. Corners, shots and shots on target require fixture statistics to be present.
- BTTS and Over/Under are derived from final score or historical match data; they are not raw live events. Label live totals as current score/total, not a pre-match probability.
- Do not fill missing provider fields with zero. Display `N/A` / `Not covered`.
- Free plan is 100 requests/day: enough for integration testing, not continuous monitoring across five leagues. Start with manual refresh or a narrow live watchlist. Upgrade only after measuring usage.

## Production hardening before public deployment
- Add authentication/rate limiting to your own API.
- Restrict CORS to your deployed domain.
- Use Redis/KV cache if multiple server instances are used.
- Add retries with backoff for 429/5xx, request logs, provider quota monitoring and graceful stale-cache fallback.
- Check the provider's terms and redistribution rights for personal use.
