import http from "node:http";
import { URL } from "node:url";

const PORT = Number(process.env.PORT || 3000);
const KEY = process.env.APIFOOTBALL_KEY;
const BASE = "https://v3.football.api-sports.io";
const TZ = process.env.TIMEZONE || "Asia/Kolkata";
const LEAGUES = (process.env.LEAGUE_IDS || "39,140,78,135,2").split(",").map(Number);

// Small in-memory cache: suitable for a single-instance personal MVP.
// Replace with Redis/KV if deploying multiple server instances.
const cache = new Map();
const TTL = {
  fixtures: 5 *  60 * 1000, // fixtures change infrequently
  live: 45 * 1000,          // live scoreboard polling
  match: 30 * 1000,         // live match detail
  static: 24 * 60 * 60 * 1000
};

function cached(key, ttl) {
  const item = cache.get(key);
  if (item && Date.now() - item.at < ttl) return item.value;
  return null;
}
function store(key, value) { cache.set(key, { at: Date.now(), value }); }

async function api(path, params = {}) {
  if (!KEY) throw new Error("Missing APIFOOTBALL_KEY in server environment");
  const url = new URL(BASE + path);
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== "") url.searchParams.set(k, String(v));
  }
  const response = await fetch(url, { headers: { "x-apisports-key": KEY } });
  if (!response.ok) throw new Error(`API-Football HTTP ${response.status}`);
  const body = await response.json();
  if (body.errors && Object.keys(body.errors).length) throw new Error(JSON.stringify(body.errors));
  return body;
}

async function getCached(key, ttl, loader) {
  const hit = cached(key, ttl);
  if (hit) return { cached: true, data: hit };
  const data = await loader();
  store(key, data);
  return { cached: false, data };
}

function send(res, status, obj) {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "access-control-allow-origin": "*" });
  res.end(JSON.stringify(obj));
}

const server = http.createServer(async (req, res) => {
  if (req.method === "OPTIONS") {
    res.writeHead(204, { "access-control-allow-origin": "*", "access-control-allow-methods": "GET,OPTIONS", "access-control-allow-headers": "content-type" });
    return res.end();
  }
  const u = new URL(req.url, `http://${req.headers.host}`);
  try {
    if (u.pathname === "/api/health") return send(res, 200, { ok: true, timezone: TZ });

    if (u.pathname === "/api/fixtures") {
      const date = u.searchParams.get("date") || new Date().toISOString().slice(0,10);
      const league = u.searchParams.get("league");
      const season = Number(u.searchParams.get("season") || 2026);
      const key = `fixtures:${date}:${league || "all"}:${season}`;
      const result = await getCached(key, TTL.fixtures, async () => {
        if (league) return (await api("/fixtures", { date, league, season })).response || [];
        // One request per league is only used for a date-specific fixture list.
        const rows = await Promise.all(LEAGUES.map(id => api("/fixtures", { date, league: id,season , timezone: TZ })));
        return rows.flatMap(x => x.response || []);
      });
      return send(res, 200, result);
    }

    if (u.pathname === "/api/live") {
      const key = "live:five-leagues";
      const result = await getCached(key, TTL.live, async () => {
        // One request for all selected leagues, not one request per league.
        const data = await api("/fixtures", { live: LEAGUES.join("-"), timezone: TZ });
        return data.response || [];
      });
      return send(res, 200, result);
    }

    const match = u.pathname.match(/^\/api\/match\/(\d+)$/);
    if (match) {
      const id = Number(match[1]);
      const key = `match:${id}`;
      const result = await getCached(key, TTL.match, async () => {
        // `fixtures?id=` returns fixture details including events and available statistics.
        const data = await api("/fixtures", { id, timezone: TZ });
        return data.response?.[0] || null;
      });
      return send(res, 200, result);
    }

    return send(res, 404, { error: "Not found" });
  } catch (e) {
    return send(res, 502, { error: e.message });
  }
});

server.listen(PORT, () => console.log(`Football Analytics API proxy listening on ${PORT}`));
