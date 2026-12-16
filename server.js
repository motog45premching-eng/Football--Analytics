
const http = require("http");

const PORT = process.env.PORT || 3000;
const API_KEY = process.env.APIFOOTBALL_KEY;
const BASE_URL = "https://v3.football.api-sports.io";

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

function send(res, status, data) {
  res.writeHead(status, {
    "Content-Type": "application/json",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type"
  });
  res.end(JSON.stringify(data));
}

async function apiRequest(path, cacheSeconds = 60) {
  const cached = cache.get(path);

  if (cached && Date.now() - cached.time < cacheSeconds * 1000) {
    return { cached: true, data: cached.data };
  }

  if (!API_KEY) {
    throw new Error("APIFOOTBALL_KEY is missing in Render Environment.");
  }

  const response = await fetch(BASE_URL + path, {
    headers: {
      "x-apisports-key": API_KEY
    }
  });

  const result = await response.json();

  if (!response.ok || result.errors && Object.keys(result.errors).length) {
    throw new Error(JSON.stringify(result.errors || result));
  }

  const output = {
    cached: false,
    data: result
  };

  cache.set(path, {
    time: Date.now(),
    data: result
  });

  return output;
}

const server = http.createServer(async (req, res) => {
  if (req.method === "OPTIONS") {
    return send(res, 200, { ok: true });
  }

  const url = new URL(req.url, `http://${req.headers.host}`);
  const path = url.pathname;

  try {
    if (path === "/api/health") {
      return send(res, 200, {
        ok: true,
        timezone: "Asia/Kolkata",
        apiKeyConfigured: Boolean(API_KEY),
        leagues: LEAGUES
      });
    }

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

      const result = await apiRequest(
        "/fixtures?" + params.toString(),
        300
      );

      return send(res, 200, result);
    }

    if (path === "/api/live") {
      const result = await apiRequest(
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

      const result = await apiRequest(
        "/fixtures?id=" + id,
        30
      );

      return send(res, 200, result);
    }

    return send(res, 404, {
      error: "Endpoint not found."
    });

  } catch (error) {
    return send(res, 500, {
      error: error.message
    });
  }
});

server.listen(PORT, () => {
  console.log(`Football Analytics API running on port ${PORT}`);
});
    
