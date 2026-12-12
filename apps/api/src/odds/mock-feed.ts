import type { ApiResponse, FetchJson, RawFixture, RawLiveOdds, RawOdds } from "./api-football";

/**
 * A stand-in for API-Football, used when ODDS_FEED_MOCK=true and no API key is
 * set. It answers the same paths with the same JSON shape, so the real
 * parsing and sync code run end to end. Kick-off times are relative to when the
 * API started: two matches are live, one has finished and the rest start over
 * the next two days. League and match ids are made up; the sync takes every league
 * in mock mode.
 */

type MockMatch = {
  id: number;
  league: [id: number, name: string, country: string];
  home: string;
  away: string;
  /** Kick-off, in minutes from now. */
  kickoff: number;
  odds: [home: number, draw: number, away: number, over: number, under: number];
};

const MATCHES: MockMatch[] = [
  { id: 900001, league: [9001, "Abissnet Superiore", "Albania"], home: "Tirana", away: "Partizani", kickoff: -50, odds: [2.1, 3.2, 3.4, 2.05, 1.75] },
  { id: 900002, league: [9001, "Abissnet Superiore", "Albania"], home: "Vllaznia", away: "Egnatia", kickoff: -130, odds: [2.6, 3.1, 2.7, 2.2, 1.65] },
  { id: 900003, league: [9001, "Abissnet Superiore", "Albania"], home: "Dinamo City", away: "Teuta", kickoff: 180, odds: [1.95, 3.3, 3.9, 1.9, 1.9] },
  { id: 900004, league: [9002, "Premier League", "England"], home: "Arsenal", away: "Chelsea", kickoff: 25, odds: [1.8, 3.8, 4.4, 1.7, 2.15] },
  { id: 900005, league: [9002, "Premier League", "England"], home: "Liverpool", away: "Newcastle", kickoff: 1500, odds: [1.55, 4.3, 5.6, 1.6, 2.3] },
  { id: 900006, league: [9003, "Serie A", "Italy"], home: "Inter", away: "Juventus", kickoff: 300, odds: [2.05, 3.25, 3.7, 2.1, 1.72] },
  { id: 900007, league: [9004, "UEFA Champions League", "World"], home: "Real Madrid", away: "Bayern Munich", kickoff: 2700, odds: [2.2, 3.6, 3.0, 1.6, 2.35] },
  { id: 900008, league: [9005, "La Liga", "Spain"], home: "Barcelona", away: "Sevilla", kickoff: -20, odds: [1.4, 4.9, 7.5, 1.45, 2.7] },
  // More matches, so a local lobby looks like a real match day: more live at different minutes (one at half-time),
  // long team names, and kick-offs spread over the next two days.
  { id: 900009, league: [9002, "Premier League", "England"], home: "Manchester City", away: "Tottenham Hotspur", kickoff: -5, odds: [1.45, 4.6, 6.5, 1.5, 2.55] },
  { id: 900010, league: [9002, "Premier League", "England"], home: "Brighton & Hove Albion", away: "Wolverhampton Wanderers", kickoff: -70, odds: [2.0, 3.5, 3.6, 1.75, 2.05] },
  { id: 900011, league: [9003, "Serie A", "Italy"], home: "AC Milan", away: "Napoli", kickoff: -50, odds: [2.4, 3.3, 2.9, 1.95, 1.85] },
  { id: 900012, league: [9003, "Serie A", "Italy"], home: "Udinese", away: "Lazio", kickoff: -88, odds: [3.1, 3.2, 2.35, 2.2, 1.65] },
  { id: 900013, league: [9005, "La Liga", "Spain"], home: "Atlético Madrid", away: "Real Sociedad", kickoff: -35, odds: [1.75, 3.6, 5.0, 2.1, 1.72] },
  { id: 900014, league: [9006, "Bundesliga", "Germany"], home: "Borussia Dortmund", away: "RB Leipzig", kickoff: -62, odds: [2.15, 3.7, 3.1, 1.55, 2.4] },
  { id: 900015, league: [9007, "Ligue 1", "France"], home: "Paris Saint-Germain", away: "Olympique de Marseille", kickoff: 10, odds: [1.35, 5.2, 8.0, 1.5, 2.55] },
  { id: 900016, league: [9001, "Abissnet Superiore", "Albania"], home: "Skënderbeu", away: "Kukësi", kickoff: 45, odds: [2.3, 3.0, 3.1, 2.3, 1.6] },
  { id: 900017, league: [9001, "Abissnet Superiore", "Albania"], home: "Laçi", away: "Bylis", kickoff: 95, odds: [2.0, 3.1, 3.8, 2.35, 1.58] },
  { id: 900018, league: [9006, "Bundesliga", "Germany"], home: "Bayer Leverkusen", away: "VfB Stuttgart", kickoff: 150, odds: [1.85, 3.9, 4.0, 1.5, 2.6] },
  { id: 900019, league: [9007, "Ligue 1", "France"], home: "AS Monaco", away: "Lille", kickoff: 240, odds: [2.1, 3.5, 3.3, 1.8, 2.0] },
  { id: 900020, league: [9008, "Eredivisie", "Netherlands"], home: "Ajax", away: "PSV Eindhoven", kickoff: 420, odds: [2.6, 3.7, 2.5, 1.45, 2.75] },
  { id: 900021, league: [9009, "Primeira Liga", "Portugal"], home: "Benfica", away: "FC Porto", kickoff: 600, odds: [2.25, 3.3, 3.2, 1.95, 1.85] },
  { id: 900022, league: [9010, "Süper Lig", "Turkey"], home: "Galatasaray", away: "Fenerbahçe", kickoff: 780, odds: [2.05, 3.6, 3.4, 1.6, 2.3] },
  { id: 900023, league: [9004, "UEFA Champions League", "World"], home: "Manchester United", away: "Borussia Mönchengladbach", kickoff: 1380, odds: [1.9, 3.7, 3.9, 1.65, 2.2] },
  { id: 900024, league: [9004, "UEFA Champions League", "World"], home: "Inter", away: "Arsenal", kickoff: 2700, odds: [2.7, 3.3, 2.6, 2.05, 1.78] },
  { id: 900025, league: [9011, "Scottish Premiership", "Scotland"], home: "Celtic", away: "Rangers", kickoff: 1620, odds: [1.95, 3.8, 3.6, 1.55, 2.45] },
  { id: 900026, league: [9012, "Major League Soccer", "USA"], home: "Inter Miami", away: "Los Angeles FC", kickoff: 1900, odds: [2.2, 3.9, 2.85, 1.4, 2.95] },
  { id: 900027, league: [9005, "La Liga", "Spain"], home: "Real Betis", away: "Villarreal", kickoff: 2200, odds: [2.35, 3.4, 3.0, 1.85, 1.95] },
  { id: 900028, league: [9002, "Premier League", "England"], home: "Aston Villa", away: "Nottingham Forest", kickoff: 2500, odds: [1.7, 3.9, 4.8, 1.8, 2.0] },
];

const SEASON = 2026;

/** API-Football crest ids for the clubs in the mock list. Albanian clubs are left out: a wrong crest is worse than none. */
const MOCK_CRESTS: Record<string, string> = {
  Arsenal: "https://media.api-sports.io/football/teams/42.png",
  Chelsea: "https://media.api-sports.io/football/teams/49.png",
  Liverpool: "https://media.api-sports.io/football/teams/40.png",
  Newcastle: "https://media.api-sports.io/football/teams/34.png",
  Inter: "https://media.api-sports.io/football/teams/505.png",
  Juventus: "https://media.api-sports.io/football/teams/496.png",
  "Real Madrid": "https://media.api-sports.io/football/teams/541.png",
  "Bayern Munich": "https://media.api-sports.io/football/teams/157.png",
  Barcelona: "https://media.api-sports.io/football/teams/529.png",
  Sevilla: "https://media.api-sports.io/football/teams/536.png",
};

function fixture(match: MockMatch, now: number, anchor: number): RawFixture {
  const start = anchor + match.kickoff * 60_000;
  const minutes = Math.floor((now - start) / 60_000);
  const status = minutes < 0 ? "NS" : minutes >= 110 ? "FT" : minutes >= 45 && minutes < 60 ? "HT" : minutes < 45 ? "1H" : "2H";
  const elapsed = status === "NS" || status === "FT" ? (status === "FT" ? 90 : null) : status === "HT" ? 45 : Math.min(90, minutes < 45 ? minutes + 1 : minutes - 14);
  // A goal every half hour or so, split by the match id, so live scores move.
  const goals = elapsed === null ? null : Math.floor(elapsed / 30);
  const score = { home: goals === null ? null : Math.ceil(goals / 2) + (match.id % 2), away: goals === null ? null : Math.floor(goals / 2) };
  return {
    fixture: { id: match.id, date: new Date(start).toISOString(), status: { short: status, elapsed } },
    league: { id: match.league[0], name: match.league[1], country: match.league[2], season: SEASON },
    teams: { home: { name: match.home, logo: MOCK_CRESTS[match.home] }, away: { name: match.away, logo: MOCK_CRESTS[match.away] } },
    goals: score,
    score: { fulltime: status === "FT" ? score : { home: null, away: null } },
  };
}

function odds(match: MockMatch): RawOdds {
  const [home, draw, away, over, under] = match.odds.map(String);
  const dc = (a: number, b: number) => String(Math.max(1.02, Math.round((1 / (1 / a + 1 / b)) * 100) / 100));
  return {
    fixture: { id: match.id },
    bookmakers: [
      {
        id: 8,
        name: "Bet365",
        bets: [
          { id: 1, name: "Match Winner", values: [{ value: "Home", odd: home }, { value: "Draw", odd: draw }, { value: "Away", odd: away }] },
          {
            id: 5,
            name: "Goals Over/Under",
            values: [
              { value: "Over 0.5", odd: "1.06" },
              { value: "Under 0.5", odd: "9.50" },
              { value: "Over 1.5", odd: "1.25" },
              { value: "Under 1.5", odd: "3.75" },
              { value: "Over 2.5", odd: over },
              { value: "Under 2.5", odd: under },
              { value: "Over 3.5", odd: "3.10" },
              { value: "Under 3.5", odd: "1.33" },
            ],
          },
          { id: 8, name: "Both Teams Score", values: [{ value: "Yes", odd: "1.80" }, { value: "No", odd: "1.95" }] },
          { id: 2, name: "Home/Away", values: [{ value: "Home", odd: dc(match.odds[0], match.odds[1] * 3) }, { value: "Away", odd: dc(match.odds[2], match.odds[1] * 3) }] },
          {
            id: 13,
            name: "First Half Winner",
            values: [
              { value: "Home", odd: String(Math.round((match.odds[0] + 0.9) * 100) / 100) },
              { value: "Draw", odd: "2.10" },
              { value: "Away", odd: String(Math.round((match.odds[2] + 1.1) * 100) / 100) },
            ],
          },
          {
            id: 7,
            name: "HT/FT Double",
            values: ["Home", "Draw", "Away"].flatMap((ht, i) =>
              ["Home", "Draw", "Away"].map((ft, j) => ({ value: `${ht}/${ft}`, odd: String(Math.round((match.odds[i] * match.odds[j] * (i === j ? 0.55 : 1.6)) * 100) / 100) })),
            ),
          },
          {
            id: 12,
            name: "Double Chance",
            values: [
              { value: "Home/Draw", odd: dc(match.odds[0], match.odds[1]) },
              { value: "Home/Away", odd: dc(match.odds[0], match.odds[2]) },
              { value: "Draw/Away", odd: dc(match.odds[1], match.odds[2]) },
            ],
          },
        ],
      },
    ],
  };
}

const price = (p: number) => String(Math.max(1.01, Math.floor((0.94 / Math.max(0.01, p)) * 100) / 100));

/**
 * In-play prices that follow the mock score: the side ahead shortens as the
 * clock runs down. Every market is suspended for the first two minutes after
 * a goal, like a real bookmaker, and a decided market drops off the board.
 */
function liveOdds(match: MockMatch, raw: RawFixture): RawLiveOdds {
  const elapsed = raw.fixture.status.elapsed ?? 0;
  const home = raw.goals.home ?? 0;
  const away = raw.goals.away ?? 0;
  const t = Math.min(0.95, elapsed / 90);
  const inv = match.odds.slice(0, 3).map((o) => 1 / o);
  const sum = inv[0] + inv[1] + inv[2];
  const start = inv.map((p) => p / sum);
  const target = home > away ? [0.9, 0.07, 0.03] : home < away ? [0.03, 0.07, 0.9] : [0.28, 0.44, 0.28];
  const [ph, pd, pa] = start.map((p, i) => (1 - t) * p + t * target[i]);
  const goals = home + away;
  const suspended = elapsed >= 30 && elapsed % 30 < 2;
  const v = (value: string, p: number, handicap: string | null = null) => ({ value, odd: price(p), handicap, main: handicap ? true : null, suspended });
  const odds: RawLiveOdds["odds"] = [
    { id: 59, name: "Fulltime Result", values: [v("Home", ph), v("Draw", pd), v("Away", pa)] },
    { id: 72, name: "Double Chance", values: [v("Home/Draw", ph + pd), v("Home/Away", ph + pa), v("Draw/Away", pd + pa)] },
  ];
  // Every line still open: the chance of `needed` more goals shrinks as the clock runs down.
  const lines = ["0.5", "1.5", "2.5", "3.5", "4.5"].filter((line) => Number(line) > goals);
  if (lines.length > 0) {
    const values = lines.flatMap((line) => {
      const over = (1 - t) * [0.7, 0.45, 0.25, 0.12, 0.05][Math.ceil(Number(line) - goals) - 1];
      return [v("Over", over, line), v("Under", 1 - over, line)];
    });
    odds.push({ id: 36, name: "Over/Under Line", values });
  }
  if (home === 0 || away === 0) {
    const yes = (1 - t) * (home + away > 0 ? 0.55 : 0.45);
    odds.push({ id: 69, name: "Both Teams To Score", values: [v("Yes", yes), v("No", 1 - yes)] });
  }
  return {
    fixture: { id: match.id, status: { long: raw.fixture.status.short, elapsed } },
    teams: { home: { goals: home }, away: { goals: away } },
    status: { stopped: false, blocked: false, finished: false },
    update: new Date().toISOString(),
    odds,
  };
}

const utcDate = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/**
 * Kick-off times are fixed relative to `anchor` (when the API started), so
 * matches really kick off, finish and get settled while you test.
 */
export function mockFetchJson(clock: () => number = Date.now, anchor: number = clock()): FetchJson {
  return async (path, params): Promise<ApiResponse<unknown>> => {
    const now = clock();
    const all = MATCHES.map((m) => fixture(m, now, anchor));
    if (path === "/fixtures") {
      if (params.live === "all") return { response: all.filter((f) => !["NS", "FT"].includes(f.fixture.status.short)) };
      if (params.ids) {
        const ids = String(params.ids).split("-");
        return { response: all.filter((f) => ids.includes(String(f.fixture.id))) };
      }
      return { response: all.filter((f) => f.fixture.date.slice(0, 10) === params.date) };
    }
    if (path === "/odds/live") {
      const live = MATCHES.map((m) => [m, fixture(m, now, anchor)] as const).filter(([, f]) => ["1H", "HT", "2H"].includes(f.fixture.status.short));
      const rows = live.map(([m, f]) => liveOdds(m, f));
      return { response: params.fixture ? rows.filter((row) => String(row.fixture.id) === String(params.fixture)) : rows };
    }
    if (path === "/odds") {
      const response = MATCHES.filter((m) => (params.league === undefined || m.league[0] === Number(params.league)) && utcDate(anchor + m.kickoff * 60_000) === params.date).map(odds);
      return { paging: { current: 1, total: 1 }, response };
    }
    if (path === "/leagues") {
      const leagues = new Map(MATCHES.map((m) => [m.league[0], m.league]));
      return { response: [...leagues.values()].map(([id, name, country]) => ({ league: { id, name, type: "League" }, country: { name: country } })) };
    }
    return { response: [] };
  };
}
