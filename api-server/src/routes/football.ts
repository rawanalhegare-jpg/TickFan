import { Router, type IRouter, type Request, type Response } from "express";

const router: IRouter = Router();
const API_BASE = "https://v3.football.api-sports.io";

// Simple in-memory cache to respect the 100 req/day limit
const cache = new Map<string, { data: unknown; ts: number }>();
const CACHE_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours

async function apiFetch(path: string): Promise<unknown[]> {
  const key = process.env["API_FOOTBALL_KEY"];
  if (!key) throw new Error("API_FOOTBALL_KEY is not configured");

  const cacheEntry = cache.get(path);
  if (cacheEntry && Date.now() - cacheEntry.ts < CACHE_TTL_MS) {
    return cacheEntry.data as unknown[];
  }

  const url = `${API_BASE}${path}`;
  console.log("[football proxy] fetching:", url);

  const res = await fetch(url, {
    headers: { "x-apisports-key": key, Accept: "application/json" },
  });

  if (!res.ok) throw new Error(`API-Football returned ${res.status} for ${url}`);

  const data = (await res.json()) as {
    errors?: Record<string, string> | string[];
    response?: unknown[];
  };

  if (data.errors && Object.keys(data.errors).length > 0) {
    throw new Error(`API-Football error: ${JSON.stringify(data.errors)}`);
  }

  const result = data.response ?? [];
  cache.set(path, { data: result, ts: Date.now() });
  return result;
}

function handleError(res: Response, err: unknown) {
  const msg = err instanceof Error ? err.message : "Unknown error";
  console.error("[football proxy]", msg);
  res.status(500).json({ error: msg });
}

type ApiFixture = {
  fixture: {
    id: number;
    date: string;
    venue: { name: string; city: string } | null;
    status: { long: string; short: string; elapsed: number | null };
  };
  league: {
    id: number;
    name: string;
    country: string;
    logo: string;
    round: string;
    flag: string;
  };
  teams: {
    home: { id: number; name: string; logo: string; winner: boolean | null };
    away: { id: number; name: string; logo: string; winner: boolean | null };
  };
  goals: { home: number | null; away: number | null };
};

// Map league IDs to default ticket prices
const LEAGUE_PRICES: Record<number, number> = {
  2: 180,   // UCL
  3: 120,   // Europa League
  39: 95,   // Premier League
  140: 85,  // La Liga
  78: 70,   // Bundesliga
  135: 80,  // Serie A
  61: 65,   // Ligue 1
  848: 90,  // UEFA Conference League
};

// Stadium images for known venues / fallback by league
const LEAGUE_IMAGES: Record<number, string[]> = {
  2: [
    "https://images.unsplash.com/photo-1522778119026-d647f0596c20?w=800&q=80",
    "https://images.unsplash.com/photo-1508098682722-e99c43a406b2?w=800&q=80",
  ],
  39: [
    "https://images.unsplash.com/photo-1508098682722-e99c43a406b2?w=800&q=80",
    "https://images.unsplash.com/photo-1551958219-acbc45ab3938?w=800&q=80",
  ],
  140: [
    "https://images.unsplash.com/photo-1522778119026-d647f0596c20?w=800&q=80",
  ],
  78: [
    "https://images.unsplash.com/photo-1540747913346-19212a729cd4?w=800&q=80",
  ],
  135: [
    "https://images.unsplash.com/photo-1522778119026-d647f0596c20?w=800&q=80",
  ],
  61: [
    "https://images.unsplash.com/photo-1549737221-bef65e2604a6?w=800&q=80",
  ],
};

const FALLBACK_IMAGE = "https://images.unsplash.com/photo-1522778119026-d647f0596c20?w=800&q=80";

function getImage(leagueId: number, index: number): string {
  const imgs = LEAGUE_IMAGES[leagueId];
  if (!imgs) return FALLBACK_IMAGE;
  return imgs[index % imgs.length];
}

function transformFixture(f: ApiFixture, index: number) {
  return {
    id: String(f.fixture.id),
    title: `${f.league.name} — ${f.league.round}`,
    team1: f.teams.home.name,
    team2: f.teams.away.name,
    team1Logo: f.teams.home.logo,
    team2Logo: f.teams.away.logo,
    date: f.fixture.date,
    venue: f.fixture.venue?.name ?? "TBC",
    city: f.fixture.venue?.city ?? f.league.country,
    sport: "Football",
    leagueName: f.league.name,
    leagueLogo: f.league.logo,
    leagueCountry: f.league.country,
    leagueFlag: f.league.flag ?? null,
    round: f.league.round,
    status: f.fixture.status.short,
    statusLong: f.fixture.status.long,
    goals: f.goals,
    imageUrl: getImage(f.league.id, index),
    price: LEAGUE_PRICES[f.league.id] ?? 60,
    availableTickets: 200 + (f.fixture.id % 600),
  };
}

/**
 * GET /api/football/upcoming
 * Returns the best upcoming fixtures from the current seasons.
 * On the free plan, the most current season is 2024 (through May 2025).
 * We fetch upcoming high-profile fixtures from UCL, PL, La Liga, etc.
 */
router.get("/football/upcoming", async (_req: Request, res: Response) => {
  try {
    // Fetch UCL 2024 fixtures (QF/SF/Final are high-profile) and PL/La Liga upcoming
    const leagueSeasons: Array<{ league: number; season: number; from?: string; to?: string }> = [
      { league: 2,   season: 2024, from: "2025-04-01", to: "2025-06-30" }, // UCL knockouts
      { league: 3,   season: 2024, from: "2025-04-01", to: "2025-06-30" }, // Europa League
      { league: 39,  season: 2024, from: "2025-04-01", to: "2025-06-01" }, // PL end of season
      { league: 140, season: 2024, from: "2025-04-01", to: "2025-06-01" }, // La Liga
      { league: 78,  season: 2024, from: "2025-04-01", to: "2025-06-01" }, // Bundesliga
      { league: 135, season: 2024, from: "2025-04-01", to: "2025-06-01" }, // Serie A
    ];

    const results = await Promise.allSettled(
      leagueSeasons.map(({ league, season, from, to }) => {
        let path = `/fixtures?league=${league}&season=${season}`;
        if (from) path += `&from=${from}`;
        if (to)   path += `&to=${to}`;
        return apiFetch(path);
      })
    );

    const allFixtures: ApiFixture[] = [];
    for (const r of results) {
      if (r.status === "fulfilled" && Array.isArray(r.value)) {
        allFixtures.push(...(r.value as ApiFixture[]));
      }
    }

    // Sort by date ascending
    allFixtures.sort(
      (a, b) => new Date(a.fixture.date).getTime() - new Date(b.fixture.date).getTime()
    );

    // Deduplicate by fixture id
    const seen = new Set<number>();
    const unique = allFixtures.filter((f) => {
      if (seen.has(f.fixture.id)) return false;
      seen.add(f.fixture.id);
      return true;
    });

    // Prioritize high-profile leagues: UCL (2), Europa (3) first, then domestic
    const LEAGUE_PRIORITY: Record<number, number> = { 2: 0, 3: 1, 39: 2, 140: 3, 78: 4, 135: 5, 61: 6 };
    unique.sort((a, b) => {
      const pa = LEAGUE_PRIORITY[a.league.id] ?? 99;
      const pb = LEAGUE_PRIORITY[b.league.id] ?? 99;
      if (pa !== pb) return pa - pb;
      return new Date(a.fixture.date).getTime() - new Date(b.fixture.date).getTime();
    });

    const matches = unique.slice(0, 36).map((f, i) => transformFixture(f, i));
    res.json(matches);
  } catch (err) {
    handleError(res, err);
  }
});

/**
 * GET /api/football/fixture/:id
 * Returns a single fixture by ID
 */
router.get("/football/fixture/:id", async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const data = await apiFetch(`/fixtures?id=${id}`);
    const fixtures = data as ApiFixture[];
    if (!fixtures.length) {
      res.status(404).json({ error: "Fixture not found" });
      return;
    }
    res.json(transformFixture(fixtures[0], 0));
  } catch (err) {
    handleError(res, err);
  }
});

/**
 * GET /api/football/search
 * Query: q (team/league name), league, season
 */
router.get("/football/search", async (req: Request, res: Response) => {
  try {
    const { q = "", league = "", season = "2024" } = req.query as Record<string, string>;
    const leagueIds = league
      ? [Number(league)]
      : [2, 3, 39, 140, 78, 135, 61];

    const results = await Promise.allSettled(
      leagueIds.map((id) =>
        apiFetch(`/fixtures?league=${id}&season=${season}&from=2025-01-01&to=2025-06-30`)
      )
    );

    const allFixtures: ApiFixture[] = [];
    for (const r of results) {
      if (r.status === "fulfilled" && Array.isArray(r.value)) {
        allFixtures.push(...(r.value as ApiFixture[]));
      }
    }

    const filtered = q
      ? allFixtures.filter((f) => {
          const searchStr = [
            f.teams.home.name,
            f.teams.away.name,
            f.league.name,
            f.fixture.venue?.name ?? "",
            f.fixture.venue?.city ?? "",
          ]
            .join(" ")
            .toLowerCase();
          return searchStr.includes(q.toLowerCase());
        })
      : allFixtures;

    filtered.sort(
      (a, b) => new Date(a.fixture.date).getTime() - new Date(b.fixture.date).getTime()
    );

    const matches = filtered.slice(0, 24).map((f, i) => transformFixture(f, i));
    res.json(matches);
  } catch (err) {
    handleError(res, err);
  }
});

/**
 * GET /api/football/standings
 * Query: league (default 39 = PL), season (default 2024)
 */
router.get("/football/standings", async (req: Request, res: Response) => {
  try {
    const { league = "39", season = "2024" } = req.query as Record<string, string>;
    const data = await apiFetch(`/standings?league=${league}&season=${season}`);
    res.json(data);
  } catch (err) {
    handleError(res, err);
  }
});

export default router;
