import http from "node:http";

const PORT = process.env.PORT || 3000;

// Keep the existing provider available until PitchAPI has been tested.
const API_FOOTBALL_KEY = process.env.APIFOOTBALL_KEY;
const API_FOOTBALL_BASE = "https://v3.football.api-sports.io";
const PITCHAPI_KEY = process.env.PITCHAPI_KEY;
const PITCHAPI_BASE = "https://api.pitchapi.dev/v1";

const LEAGUES = [39, 140, 78, 135, 2];
const cache = new Map();

function getIndiaDate() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).format(new Date());
}

function getUtcDate() {
  return new Date().toISOString().slice(0, 10);
}

function send(res, status, data) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type"
  });
  res.end(JSON.stringify(data));
}

function validDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value || "")) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

async function fetchJson(url, headers, timeoutMs = 15000) {
  const response = await fetch(url, {
    headers,
    signal: AbortSignal.timeout(timeoutMs)
  });

  let body;
  try {
    body = await response.json();
  } catch {
    throw new Error(`Provider returned a non-JSON response (HTTP ${response.status}).`);
  }

  if (!response.ok || body.error) {
    const providerError = body.error;
    const message = typeof providerError === "string"
      ? providerError
      : providerError?.message || JSON.stringify(providerError || body);
    const error = new Error(message);
    error.statusCode = response.status;
    error.providerCode = providerError?.code;
    error.requestId = response.headers.get("x-request-id") || undefined;
    throw error;
  }

  return { body, headers: response.headers };
}

async function apiFootballRequest(path, cacheSeconds = 60) {
  const cacheKey = `apifootball:${path}`;
  const cached = cache.get(cacheKey);

  if (cached && Date.now() - cached.time < cacheSeconds * 1000) {
    return { cached: true, data: cached.data };
  }

  if (!API_FOOTBALL_KEY) {
    throw new Error("APIFOOTBALL_KEY is missing in Render Environment.");
  }

  const { body } = await fetchJson(
    API_FOOTBALL_BASE + path,
    { "x-apisports-key": API_FOOTBALL_KEY }
  );

  const output = { cached: false, data: body };
  cache.set(cacheKey, { time: Date.now(), data: body });
  return output;
}

async function pitchApiRequest(path, cacheSeconds = 60) {
  const cacheKey = `pitchapi:${path}`;
  const cached = cache.get(cacheKey);

  if (cached && Date.now() - cached.time < cacheSeconds * 1000) {
    return { cached: true, data: cached.data };
  }

  if (!PITCHAPI_KEY) {
    const error = new Error("PITCHAPI_KEY is missing in Render Environment.");
    error.statusCode = 503;
    throw error;
  }

  const { body, headers } = await fetchJson(
    PITCHAPI_BASE + path,
    { "X-API-KEY": PITCHAPI_KEY }
  );

  const output = {
    cached: false,
    data: body.data,
    quota: {
      limit: headers.get("x-quota-limit"),
      remaining: headers.get("x-quota-remaining"),
      reset: headers.get("x-quota-reset")
    }
  };

  cache.set(cacheKey, { time: Date.now(), data: output.data });
  return output;
}

function handleError(res, error) {
  return send(res, error.statusCode || 502, {
    ok: false,
    error: error.message || "Unexpected server error.",
    ...(error.providerCode ? { providerCode: error.providerCode } : {}),
    ...(error.requestId ? { requestId: error.requestId } : {})
  });
}

const server = http.createServer(async (req, res) => {
  if (req.method === "OPTIONS") return send(res, 200, { ok: true });
  if (req.method !== "GET") {
    return send(res, 405, { error: "Only GET requests are supported." });
  }

  const url = new URL(req.url, `http://${req.headers.host}`);
  const path = url.pathname;

  try {
    if (path === "/api/health") {
      return send(res, 200, {
        ok: true,
        timezone: "Asia/Kolkata",
        apiFootballKeyConfigured: Boolean(API_FOOTBALL_KEY),
        pitchApiKeyConfigured: Boolean(PITCHAPI_KEY),
        leagues: LEAGUES
      });
    }

    // Makes a real low-cost request to PitchAPI and reports whether the key works.
    if (path === "/api/pitch/health") {
      if (!PITCHAPI_KEY) {
        return send(res, 503, {
          ok: false,
          provider: "PitchAPI",
          keyConfigured: false,
          error: "PITCHAPI_KEY is missing in Render Environment."
        });
      }

      const testedDateUtc = getUtcDate();
      const result = await pitchApiRequest(`/date/${testedDateUtc}?status=all`, 30);

      return send(res, 200, {
        ok: true,
        provider: "PitchAPI",
        keyConfigured: true,
        testedDateUtc,
        matchCount: Array.isArray(result.data?.matches) ? result.data.matches.length : null,
        cached: result.cached,
        quota: result.quota
      });
    }

    // PitchAPI date values are UTC. Use status=upcoming for future fixtures.
    if (path === "/api/pitch/fixtures") {
      const date = url.searchParams.get("date") || getUtcDate();
      const status = url.searchParams.get("status") || "all";

      if (!validDate(date)) {
        return send(res, 400, { error: "Invalid date. Use YYYY-MM-DD." });
      }
      if (!["played", "upcoming", "all"].includes(status)) {
        return send(res, 400, { error: "Invalid status. Use played, upcoming, or all." });
      }

      const result = await pitchApiRequest(
        `/date/${date}?status=${encodeURIComponent(status)}`,
        120
      );

      return send(res, 200, {
        provider: "PitchAPI",
        dateUtc: date,
        status,
        ...result
      });
    }

    // PitchAPI match IDs are opaque strings such as m_B8x2K9, not numeric IDs.
    const pitchMatch = path.match(
      /^\/api\/pitch\/match\/(m_[A-Za-z0-9]{6})(?:\/(shots|stats|advanced|events|lineups|momentum|live))?$/
    );

    if (pitchMatch) {
      const matchId = pitchMatch[1];
      const resource = pitchMatch[2] || "";
      const endpoint = resource
        ? `/matches/${matchId}/${resource}`
        : `/matches/${matchId}`;
      const cacheSeconds = resource === "live" ? 10 : resource === "" ? 60 : 120;
      const result = await pitchApiRequest(endpoint, cacheSeconds);

      return send(res, 200, {
        provider: "PitchAPI",
        matchId,
        resource: resource || "match",
        ...result
      });
    }

    // Existing API-Football routes are preserved for backward compatibility.
    if (path === "/api/fixtures") {
      const date = url.searchParams.get("date") || getIndiaDate();
      const league = url.searchParams.get("league");
      const season = url.searchParams.get("season");

      if (season && !/^\d{4}$/.test(season)) {
        return send(res, 400, { error: "Invalid season. Use a four-digit year." });
      }

      const params = new URLSearchParams();
      if (date) params.set("date", date);
      if (league) params.set("league", league);
      if (season) params.set("season", season);

      const result = await apiFootballRequest("/fixtures?" + params.toString(), 300);
      return send(res, 200, result);
    }

    if (path === "/api/live") {
      const result = await apiFootballRequest(
        "/fixtures?live=" + LEAGUES.join("-"),
        45
      );
      return send(res, 200, result);
    }

    if (path.startsWith("/api/match/")) {
      const id = path.split("/").pop();
      if (!/^\d+$/.test(id)) {
        return send(res, 400, { error: "Invalid match ID." });
      }
      const result = await apiFootballRequest("/fixtures?id=" + id, 30);
      return send(res, 200, result);
    }

    return send(res, 404, { error: "Endpoint not found." });
  } catch (error) {
    console.error("Request failed:", {
      path,
      message: error.message,
      providerCode: error.providerCode,
      requestId: error.requestId
    });
    return handleError(res, error);
  }
});

server.listen(PORT, () => {
  console.log(`Football Analytics API running on port ${PORT}`);
});
