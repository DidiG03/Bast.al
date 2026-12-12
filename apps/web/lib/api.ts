import { noteServerTime } from "./clock";
import { currentBrowserLang, msg, translateServer } from "./i18n/core";

function apiBase(): string {
  // Browser → Next BFF (adds HMAC). Server components → Nest directly.
  if (typeof window !== "undefined") {
    return "/api/backend";
  }
  return `${process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000"}/api`;
}

export type UserRole = "SUPER_ADMIN" | "OWNER" | "MANAGER" | "PLAYER";

export type MeResponse = {
  id: string;
  username: string;
  role: UserRole;
  parentId: string | null;
  parent: { id: string; username: string; role: UserRole } | null;
  status: "ACTIVE" | "SUSPENDED";
  balance: number | string;
  balanceLimit: number | string;
  managerCapacity: number;
  commissionRate: number;
  /** Largest delegation this account can make without approval. */
  approvalLimit: number;
  mfaRequired: boolean;
  mfaEnabled: boolean;
  mfaSatisfied: boolean;
  /** Player only: the Casino tab is open to them (the site's switch and their Owner's are on). */
  casinoOpen?: boolean;
};

export type UserRow = {
  id: string;
  username: string;
  role: MeResponse["role"];
  parentId: string | null;
  status: MeResponse["status"];
  balance: number | string;
  balanceLimit: number | string;
  managerCapacity: number;
  commissionRate: number;
  /** The Casino's commission when it differs from the one on matches; null: the same. */
  casinoCommissionRate?: number | string | null;
  /** MANAGER only: personal approval limit; null means the platform default. */
  approvalLimit: number | string | null;
  createdAt: string;
};

export type ReassignmentPreview = {
  valid: boolean;
  reason: string | null;
  player: { id: string; username: string; currentManagerId: string | null };
  destination: { id: string; username: string; capacity: number; assigned: number; remaining: number };
  /** `returnedBalance` goes back to `returnedTo`, the Manager or Owner the Player leaves. */
  impact: { movedAccounts: number; currentManagerId: string | null; returnedBalance: number; returnedTo: string | null };
};

export type CreateUserRequest = {
  username: string;
  password: string;
  role: "OWNER" | "MANAGER" | "PLAYER";
  parentId?: string;
};

export type BalanceEntry = {
  id: string;
  /** CASINO: one line per day for all of the day's spins, net. */
  type: "DELEGATION" | "RECLAIM" | "ADJUSTMENT" | "BET_STAKE" | "BET_SETTLEMENT" | "CASINO" | "BET_REFUSED";
  status?: "PENDING" | "APPROVED" | "REJECTED";
  approvedAt?: string | null;
  /** Signed from the viewed account's perspective: received = positive, given away = negative. */
  amount: number;
  /** What it did to the balance: `amount` once approved, 0 for a transfer rejected or still waiting. */
  effect?: number;
  /** The balance right after this entry (the ledger). */
  balanceAfter?: number;
  reason: string;
  createdAt: string;
  /** The bet this line belongs to, when it is a stake or a settlement. */
  betId?: string | null;
  /** Who's on the other side of this entry — the counterparty, not necessarily who triggered it. */
  counterparty?: string;
  actor: { id?: string; username: string } | null;
};

export type TransactionDetails = BalanceEntry & {
  toUser: { id: string; username: string };
  fromUser: { id: string; username: string } | null;
  approvedBy: { id: string; username: string } | null;
};

export type BalanceStatement = {
  account: { username: string; balance: number | string };
  from: string | null;
  to: string | null;
  entries: BalanceEntry[];
};

/** Super Admin: what deleting all test data would remove right now. `enabled` is false when the server has it turned off. */
export type DataResetPreview = { enabled: boolean; accounts: number; bets: number; ledgerEntries: number; notifications: number; auditEntries: number };
export type DataResetResult = { accounts: number; bets: number; ledgerEntries: number; commissionPayouts: number; signIns: number };

export type SecurityOverview = {
  sessions: Array<{
    id: string;
    status: string;
    lastActiveAt: number;
    expireAt: number;
    abandonAt: number | null;
    /** From this session's sign-in history, when it has one. */
    device: string | null;
    browser: string | null;
    ipAddress: string | null;
    location: string | null;
  }>;
  activity: Array<{ id: string; action: string; ipAddress: string | null; metadata: unknown; createdAt: string }>;
  loginHistory: Array<{ id: string; sessionId: string; ipAddress: string | null; device: string | null; browser: string | null; location: string | null; lastSeenAt: string; createdAt: string }>;
};

export type NotificationItem = {
  id: string;
  type: "FUNDS_RECEIVED" | "FUNDS_RECLAIMED" | "APPROVAL_REQUESTED" | "COMMISSION_RATE_UPDATED" | "ACCOUNT_SUSPENDED" | "ACCOUNT_UPDATED" | "ACCOUNT_REASSIGNED" | "SUSPICIOUS_LOGIN" | "LOW_BALANCE" | "BET_SETTLED" | "MATCH_ALERT";
  category: "FINANCE" | "ACCOUNT" | "SECURITY" | "SYSTEM";
  severity: "INFO" | "SUCCESS" | "WARNING" | "CRITICAL";
  title: string;
  message: string;
  metadata: unknown;
  readAt: string | null;
  archivedAt: string | null;
  createdAt: string;
};

export type NotificationPreferences = {
  inAppEnabled: boolean;
  emailEnabled: boolean;
  financeEnabled: boolean;
  accountEnabled: boolean;
  securityEnabled: boolean;
  systemEnabled: boolean;
};

export type NotificationResponse = {
  items: NotificationItem[];
  unreadCount: number;
};

export type UserReport = {
  generatedAt: string;
  totals: {
    users: number;
    owners: number;
    managers: number;
    players: number;
    active: number;
    suspended: number;
    totalBalance: number;
  };

  roleBreakdown: { OWNER: number; MANAGER: number; PLAYER: number };
  statusBreakdown: { ACTIVE: number; SUSPENDED: number };
  /** OWNER for a Super Admin's report, MANAGER for an Owner's, PLAYER for a Manager's. */
  accountRole: "OWNER" | "MANAGER" | "PLAYER";
  accounts: Array<{ id: string; username: string; status: UserRow["status"]; balance: number; commissionRate: number; directReports: number }>;
  recentAudit: Array<{
    id: string;
    action: string;
    targetId: string | null;
    createdAt: string;
    actor: { username: string; role: UserRow["role"] } | null;
    target: { username: string; role: UserRow["role"] } | null;
  }>;
};

export type AuditEntry = {
  id: string;
  action: string;
  ipAddress: string | null;
  metadata: unknown;
  createdAt: string;
  actor: { id: string; username: string; role: MeResponse["role"] } | null;
  target: { id: string; username: string; role: MeResponse["role"] } | null;
};

export type AuditResponse = {
  items: AuditEntry[];
  total: number;
  page: number;
  limit: number;
  pages: number;
};

export type FinancialReport = {
  from: string | null;
  to: string | null;
  recipients: Array<{ userId: string; username: string; role: MeResponse["role"]; totalDelegated: number; totalReclaimed: number; net: number }>;
};

export type PendingApproval = {
  id: string;
  type: BalanceEntry["type"];
  amount: number;
  reason: string;
  status: "PENDING";
  createdAt: string;
  fromUser: { id: string; username: string } | null;
  toUser: { id: string; username: string; role: UserRole };
  actor: { id: string; username: string; role: UserRole } | null;
};

const TRANSACTION_LABELS: Record<BalanceEntry["type"], string> = {
  DELEGATION: msg("Delegation"),
  RECLAIM: msg("Reclaim"),
  ADJUSTMENT: msg("Adjustment"),
  BET_STAKE: msg("Bet placed"),
  BET_SETTLEMENT: msg("Bet settled"),
  CASINO: msg("Casino"),
  BET_REFUSED: msg("Live bet refused"),
};

export function transactionLabel(type: BalanceEntry["type"]): string {
  return TRANSACTION_LABELS[type];
}

export type CommissionRateResponse = { rate: number };

/** Commission paid for a period: collected from an Owner, or paid to a Manager. */
export type CommissionPayout = {
  id: string;
  /** The Owner who paid Super Admin, or the Manager who was paid. */
  userId: string;
  periodFrom: string;
  periodTo: string;
  amount: number;
  createdAt: string;
  /** PENDING while an Owner's payment waits for approval; REJECTED payouts don't count. */
  status: "PENDING" | "APPROVED" | "REJECTED";
};

/**
 * What Players staked and were paid in a period, counted the same way on
 * every page (Overview, Finance, a Player's page, Casino, Commissions):
 * settled bets on the day they settled, casino rounds on the day they were
 * played. A casino round is one that cost a stake (free spins and double or
 * nothing count in the money, not as rounds). `net` is the house's result.
 */
export type PeriodResults = {
  sports: { bets: number; staked: number; paidOut: number; net: number };
  casino: { rounds: number; staked: number; paidOut: number; net: number };
  total: { staked: number; paidOut: number; net: number };
};

/** Settled-bet totals. `net` is the team's profit: what Players staked minus what they were paid. */
export type CommissionTotals = { bets: number; staked: number; paidOut: number; net: number };

/** `commission`: what this Player's results earn their Manager (0 without one). */
export type PlayerResult = CommissionTotals & { id: string; username: string; status: UserRow["status"]; commission: number };

/**
 * Where one commission relationship stands (Super Admin and an Owner, or an
 * Owner and a Manager). Losses carry over: a payment covers everything since
 * the previous one, so a losing week is made up before more is paid.
 */
export type PayoutStanding = {
  /** The end of the last payment, if any. */
  paidUpTo: string | null;
  /** Where a payment now would start. Null when already paid up to the period's end. */
  start: string | null;
  /** The commission from `start` to the period's end; below zero while losses are still being made up. */
  balance: number;
  /** What a payment now would be. */
  due: number;
};

type CommissionPeriod = { from: string; to: string };

export type OwnerSplit = CommissionTotals & {
  /** What the Owner pays Super Admin: their rate on the whole team's profit. */
  superAdminCut: number;
  /** What the Owner pays their Managers in total. */
  managerCommission: number;
  ownerKeeps: number;
};

export type SuperAdminCommissions = CommissionPeriod & {
  totals: OwnerSplit;
  /** The same totals split into sports and casino. */
  results?: PeriodResults;
  owners: Array<OwnerSplit & { id: string; username: string; status: UserRow["status"]; commissionRate: number; managers: number; players: number; payout: PayoutStanding }>;
};

export type TeamCommissions = CommissionPeriod & {
  owner: { id: string; username: string; commissionRate: number };
  totals: OwnerSplit;
  /** Where the Owner stands with Super Admin. */
  ownerPayout: PayoutStanding;
  results?: PeriodResults;
  managers: Array<CommissionTotals & { id: string; username: string; status: UserRow["status"]; commissionRate: number; commission: number; players: PlayerResult[]; payout: PayoutStanding }>;
  directPlayers: PlayerResult[];
};

export type CommissionHistory = {
  commissionRate: number;
  weeks: Array<CommissionTotals & { from: string; to: string; commission: number }>;
};

/** Day-by-day settled-bet totals (UTC), oldest first; today runs to now. */
export type CommissionDaily = { days: Array<CommissionTotals & { from: string; to: string }> };

type BetSummary = { id: string; description: string | null; odds: number | null; stake: number; placedAt: string };

/** A casino round started and not finished: its stake is already out of the balance. Free spins cost nothing. */
export type CasinoInPlay = { game: CasinoGameKey; staked: number; freeSpins: number | null; startedAt: string };

export type PlayerActivity = {
  player: { id: string; username: string; status: UserRow["status"]; balance: number; parent: { username: string; role: UserRole } | null };
  /** Bets and casino together; `casinoRounds` are the spins, hands and rounds among them. */
  summary: { thisWeek: CommissionTotals & { casinoRounds: number }; thisMonth: CommissionTotals & { casinoRounds: number }; allTime: CommissionTotals & { casinoRounds: number } };
  open: { count: number; staked: number; bets: BetSummary[]; casino: CasinoInPlay[] };
  /** Each casino game played in the last 30 days, most staked first. */
  casino: Array<{ game: CasinoGameKey; rounds: number; staked: number; paidOut: number; net: number; lastPlayed: string }>;
  recent: Array<BetSummary & { payout: number; status: "WON" | "LOST" | "VOID"; settledAt: string | null }>;
};

/** A Player's betting limits. null means no limit. */
/** One layer's limits. `casinoOff`: that layer turned the Casino off for the Player (either one closes it). */
export type Limits = { maxStake: number | null; dailyLossLimit: number | null; casinoOff: boolean };

export type BettingLimits = {
  /** The ceiling the Owner (or Super Admin) sets. */
  owner: Limits;
  /** What the Player's Manager tightened it to, if anything. */
  manager: Limits;
  /** What applies: the stricter of the two. */
  effective: Limits;
  lossToday: number;
  editable: "owner" | "manager" | null;
  hasManager: boolean;
};

export type TeamSettings = { lowBalanceThreshold: number | null; managerApprovalLimit: number | null; defaultApprovalLimit: number };

export type BulkAction = "suspend" | "unsuspend" | "delegate" | "reassign";
export type BulkResult = { results: Array<{ id: string; ok: boolean; error?: string; pending?: boolean }> };

/** The platform-wide delegation size above which a second person must approve. */
export const DEFAULT_APPROVAL_LIMIT = 10000;

export type ManagerCommissions = CommissionPeriod & {
  manager: { id: string; username: string; commissionRate: number };
  paidBy: string | null;
  totals: CommissionTotals & { commission: number };
  /** Where this Manager stands with their Owner. */
  payout: PayoutStanding;
  players: PlayerResult[];
};

/**
 * A one-time ID for an action that moves money. Create one per intended action
 * and send the same one on every retry of it, so the server runs it once.
 */
export function newIdempotencyKey(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

/** What a player sees when the server broke. Matches the API's own wording, so it's translated the same way. */
export const FRIENDLY_ERROR = "Something went wrong on our side. Please try again in a moment.";

/**
 * Database and driver text that must never reach a player, even if an older
 * API build or a proxy in between sends it: Prisma's own messages, Postgres
 * error codes, stack frames.
 */
const INTERNAL_TEXT = /prisma|\$queryRaw|\$executeRaw|Invalid `|ConnectorError|pgsql_tmp|No space left on device|SQLSTATE|\bcode:? ?["']?[0-9A-Z]{5}\b|relation "|column "|violates .* constraint|ECONNREFUSED|ETIMEDOUT|\bat [\w.<>]+ \(|\.js:\d+:\d+/i;

/** The API's message, or the friendly one when it's internal: database text, or the bare 500 wording. */
export function playerSafeMessage(message: string, status: number): string {
  if (INTERNAL_TEXT.test(message)) return FRIENDLY_ERROR;
  if (status >= 500 && /^(Internal server error|Unexpected error|Request failed \(\d+\))$/i.test(message.trim())) return FRIENDLY_ERROR;
  return message;
}

/** A pick's price as it is now, sent with an "odds changed" refusal (the API's oddsChanged). */
export type MovedPrice = { selectionId: string; odds: number };

/** An API error: `message` is in the reader's language, `original` is the API's English, for code that reacts to it. */
export class ApiError extends Error {
  constructor(
    message: string,
    readonly original: string,
    readonly status: number,
    /** With an "odds changed" refusal: each refused pick's new price, to show at once. */
    readonly prices?: MovedPrice[],
  ) {
    super(message);
  }
}

/** The new prices an error body carries, if any (only well-formed rows). */
function movedPricesOf(body: unknown): MovedPrice[] | undefined {
  const raw = body && typeof body === "object" ? (body as { prices?: unknown }).prices : undefined;
  if (!Array.isArray(raw)) return undefined;
  const rows = raw.filter((row): row is MovedPrice => Boolean(row) && typeof row.selectionId === "string" && typeof row.odds === "number" && Number.isFinite(row.odds) && row.odds > 1);
  return rows.length > 0 ? rows : undefined;
}

/**
 * Browser only: the last answer to each GET fetched with `revalidate`, and
 * its ETag. Asked again, the API answers 304 with no body when nothing
 * changed, and the very same object comes back, so a page can tell nothing
 * moved without comparing anything.
 */
const revalidated = new Map<string, { etag: string; body: unknown }>();
const REVALIDATED_KEPT = 40;

/** A sign-in token with less than this left is swapped for a fresh one before it's sent. */
const TOKEN_MIN_LIFE_MS = 20_000;

/** When a Clerk session token runs out (its `exp`), or null when it can't be read. */
function tokenExpiry(token: string): number | null {
  const payload = token.split(".")[1];
  if (!payload) return null;
  try {
    const json = JSON.parse(atob(payload.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(payload.length / 4) * 4, "=")));
    return typeof json.exp === "number" ? json.exp * 1000 : null;
  } catch {
    return null;
  }
}

/**
 * Browser only: `token`, or a fresh one from Clerk when it has less than
 * TOKEN_MIN_LIFE_MS left. Clerk hands out its cached token until a few
 * seconds before it runs out (60 s in all), so a request sent with it and
 * answered a little slowly arrived expired: a 401, retried, but logged in the
 * console every time. Asking for a fresh one first avoids that.
 */
export async function liveToken(token: string | null | undefined): Promise<string | null> {
  if (typeof window === "undefined" || !token) return token ?? null;
  const exp = tokenExpiry(token);
  if (exp === null || exp - Date.now() >= TOKEN_MIN_LIFE_MS) return token;
  return (await freshToken()) ?? token;
}

/** How long one ask to Clerk for a token may take before the page goes on without it. */
export const TOKEN_ASK_MS = 4_000;

/**
 * A promise's answer, or `fallback` once `ms` passes. Clerk's token requests can hang (two timed out for ~40 s
 * while a live bet sat on "confirming"): a renewal never holds a bet or a page up longer than this.
 */
export function within<T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(fallback), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      () => {
        clearTimeout(timer);
        resolve(fallback);
      },
    );
  });
}

type ClerkWindow = { Clerk?: { session?: { getToken: (options: { skipCache: boolean }) => Promise<string | null> } | null } };

/**
 * Browser only: a newly issued token, straight from Clerk. While Clerk is in the middle of renewing the session it can
 * answer null for a moment, so it's asked once more shortly after rather than giving up.
 */
export async function freshToken(): Promise<string | null> {
  if (typeof window === "undefined") return null;
  const ask = () => within((window as unknown as ClerkWindow).Clerk?.session?.getToken({ skipCache: true }) ?? Promise.resolve(null), TOKEN_ASK_MS, null);
  const first = await ask();
  if (first) return first;
  await new Promise((resolve) => setTimeout(resolve, 600));
  return ask();
}

export async function apiFetch<T>(
  path: string,
  token: string,
  init?: RequestInit & { idempotencyKey?: string; revalidate?: boolean; retried?: boolean },
): Promise<T> {
  const normalized = path.startsWith("/") ? path.slice(1) : path;
  const { idempotencyKey, revalidate, retried, ...rest } = init ?? {};
  // A token about to run out is swapped first, rather than sent and answered 401.
  if (!retried) token = (await liveToken(token)) ?? token;
  const url = `${apiBase()}/${normalized}`;
  const cached = revalidate && typeof window !== "undefined" && (rest.method ?? "GET") === "GET" ? revalidated.get(url) : undefined;
  const res = await fetch(url, {
    ...rest,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
      ...(idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}),
      ...(cached ? { "If-None-Match": cached.etag } : {}),
      ...(rest.headers ?? {}),
    },
    cache: "no-store",
  });

  if (typeof window !== "undefined") noteServerTime(res.headers.get("date"));
  if (res.status === 304 && cached) return cached.body as T;

  // A sign-in token that ran out on the way (the page was open a while, or a live bet waited): once more with a fresh one.
  // An action carries its Idempotency-Key, so it still runs only once.
  // A refusal is never a reason by itself to leave the page or clear the slip: the caller shows it as a message.
  if (res.status === 401 && typeof window !== "undefined" && !retried) {
    const fresh = await freshToken();
    if (fresh) return apiFetch<T>(path, fresh, { ...init, retried: true });
  }

  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    // Form checks come back as a list, one message per problem.
    const parts: string[] =
      typeof body?.message === "string"
        ? [body.message]
        : Array.isArray(body?.message)
          ? body.message.map(String)
          : [`Request failed (${res.status})`];
    // Never pass on database or driver text: the details are in the API's log, under the request id.
    for (let i = 0; i < parts.length; i++) parts[i] = playerSafeMessage(parts[i], res.status);
    if (parts.includes(FRIENDLY_ERROR)) parts.splice(0, parts.length, FRIENDLY_ERROR);
    const message = parts.join(", ");
    // In the browser, show the API's (English) message in the reader's language.
    // Server components keep it as it is: the dashboard layout reads it.
    const shown = typeof window === "undefined" ? message : parts.map((part) => translateServer(currentBrowserLang(), part)).join(", ");
    throw new ApiError(shown, message, res.status, movedPricesOf(body));
  }

  const body = (await res.json()) as T;
  const etag = res.headers.get("etag");
  if (revalidate && typeof window !== "undefined" && etag) {
    revalidated.delete(url);
    revalidated.set(url, { etag, body });
    if (revalidated.size > REVALIDATED_KEPT) revalidated.delete(revalidated.keys().next().value!);
  }
  return body;
}

export type OddsFilter = "upcoming" | "live" | "finished";

/** Super Admin's league picker (GET /odds/leagues). */
export type LeagueChoice = {
  /** False while the defaults apply. */
  custom: boolean;
  leagues: number[];
  countries: string[];
  defaults: { leagues: number[]; countries: string[] };
  /** Every competition the feed has a season in progress for; null when it can't be reached. */
  available: Array<{ id: number; name: string; type: "League" | "Cup"; country: string }> | null;
  availableError: string | null;
  /** Requests left on today's API-Football plan, as of its last answer. */
  requestsLeft: number | null;
};

export type OddsSelection = {
  id: string;
  key: string;
  name: string;
  /** What this team's Players get. */
  price: number;
  /** The feed's price before any margin. Not sent to Players. */
  feedOdds?: number;
  /** The highest price the Owner can set by hand: a little above the feed price. Before kick-off only; not sent to Players. */
  maxPrice?: number;
  /** True when the Owner set this price by hand. */
  custom: boolean;
  result: "WON" | "LOST" | "VOID" | null;
  /** Live: the feed isn't pricing this outcome right now. Before kick-off: the feed took it down (a player left out, a line removed). */
  suspended?: boolean;
  /** Greyhounds: paid at the starting price (Winner) or the forecast dividend (Forecast); `price` is 0. */
  sp?: boolean;
  /** Greyhounds: the dog's trap and trainer (Winner), or the pair's traps (Forecast). */
  info?: { trap?: number; trainer?: string | null; traps?: [number, number] } | null;
};

export type PricePoint = { price: number; recordedAt: string };

export type Sport = "football" | "greyhounds" | "mma" | "basketball" | "nfl" | "tennis" | "volleyball" | "handball";

/** Greyhounds: the race's details. A withdrawn dog shows as a suspended pick. */
export type RaceInfo = { raceNumber: number | null; grade: string | null; distance: number | null; region: string | null; /** Dogs declared. */ field?: number | null };
/** Greyhounds: the official result, once it's in. */
export type RaceResult = { final: boolean; positions: Array<{ dogId: number; position: number; sp: number | null }>; forecastDividend: number | null; tricastDividend?: number | null };

export type OddsEvent = {
  id: string;
  sport?: Sport;
  /** Greyhounds only. */
  race?: RaceInfo | null;
  raceResult?: RaceResult | null;
  name: string;
  league: string;
  country: string | null;
  homeTeam: string | null;
  awayTeam: string | null;
  /** Crest from the feed. Missing when that sport has no pictures, or until the next sync. */
  homeLogo?: string | null;
  awayLogo?: string | null;
  /** Competition crest and country flag, when the feed sent them. */
  leagueLogo?: string | null;
  countryFlag?: string | null;
  startsAt: string;
  status: "UPCOMING" | "LIVE" | "COMPLETED" | "POSTPONED" | "CANCELLED";
  elapsed: number | null;
  /** When `elapsed` last changed, so the clock can move on between polls. */
  elapsedAt?: string | null;
  /** While live, the feed's phase: "FT" once it's over (also for a match that just finished), "HT" at half-time, "BT" before extra time, "SUSP"/"INT" when interrupted. */
  period?: string | null;
  homeScore: number | null;
  awayScore: number | null;
  /** Live: a score a faster source shows that our feed hasn't confirmed yet (a goal, or one taken back). Shown as pending. */
  pendingScore?: { home: number; away: number } | null;
  /** Staff only: the Owner's percentage on this match's odds for their team (+5 higher, -10 lower); 0 for none. */
  oddsAdjust?: number;
  /** A penalty shootout's kicks, shown as "(3–4 pen)" beside the score; never part of it. */
  shootout?: { home: number; away: number } | null;
  hidden: boolean;
  suspended: boolean;
  provider: string;
  /** Before kick-off, or live with fresh in-play prices. */
  bettable: boolean;
  /** Live only: why the whole match isn't taking bets right now, if it isn't ("competition": its feed is too slow for live betting). */
  livePause?: "late" | "feed" | "competition" | "bookmaker" | "score" | "slow" | null;
  /** Live only: markets paused after something in the match (a goal, a card…), for the banner. */
  marketPause?: MarketPause | null;
  /** In play. Prices are the feed's live prices less the team margin. */
  live: boolean;
  /** Live, and the bookmaker has every market off the board for now. */
  allMarketsSuspended?: boolean;
  /** Every market the match has. The list view (`view=list`) sends only the first; `/odds/events/:id` sends them all. */
  marketCount: number;
  markets: Array<{
    id: string;
    key: string;
    name: string;
    /** Live only: off the board right now. */
    suspended?: boolean;
    /** Live only: paused after something in the match, and why ("goal", "red", "var", "swing", "reopen"). */
    paused?: string | null;
    /** Live only: held by the bookmaker just after our pause for this ("corner"…) ended: new prices are on the way. */
    after?: string | null;
    /** Live only: the feed hasn't priced it during play for a while (shown under "Not available during play"). */
    stale?: boolean;
    selections: OddsSelection[];
  }>;
};

/** What's paused on a live match after something happened in it. */
export type MarketPause = {
  reason: string;
  count: number;
  /** The paused markets' names, in board order (older servers sent only the first few; `count` is how many there are). */
  markets: string[];
  /** Every market paused now, whatever paused it: exactly these are locked on the board (missing from older servers). */
  ids?: string[];
  /** When the last of them reopens at the latest (ISO). */
  until: string;
  /** Fresh prices are in for all of them: `until` is when they reopen, not just the latest they might. */
  exact: boolean;
};

/** A bet slip pick's price right now, from `/odds/selections`. */
export type SelectionQuote = {
  id: string;
  eventId: string;
  price: number;
  /** Can be bet on right now. */
  bettable: boolean;
  /** Live: off the board for now. Before kick-off: the feed took it down. */
  suspended: boolean;
  live: boolean;
  /** Before kick-off or in play; false once the match is over. */
  open: boolean;
  /** Over for good: the match finished or was called off, the outcome settled, or the pick withdrawn. Taken off the slip. */
  final?: boolean;
  /** Greyhounds: paid at the starting price; `price` is 0. */
  sp?: boolean;
  /**
   * Live and not taking bets: why (a market pause such as "goal" or "corner"; "match:feed" and the other
   * whole-match reasons; "count" while the corners or cards count is old; "suspended" when the bookmaker holds
   * it), and when it's back if that's known.
   */
  pause?: { reason: string; until: string | null } | null;
  /** Live: the feed moved this over/under line on (11.5 to 12.5); the same side of the line it offers now. */
  replacement?: SlipReplacement | null;
};

/** The line a live over/under pick can switch to when the feed has moved on from its own. */
export type SlipReplacement = { id: string; market: string; name: string; price: number };

export type OddsSettings = {
  baseMargin: number;
  team: { ownerId: string; ownerName: string; margin: number; effectiveMargin: number } | null;
  canEditBase: boolean;
  canEditTeam: boolean;
  canManageEvents: boolean;
  feed: { mode: "api-football" | "mock" | "off"; syncedAt: string | null; status: string | null } | null;
  /** The greyhound feed is connected. */
  greyhoundsFeed?: boolean;
  /** `maxAboveFeed`: how far above the feed price an Owner's own price can go, in percent. */
  limits: { minOdds: number; maxOdds: number; maxMargin: number; maxAboveFeed: number };
};

export type BetStatus = "OPEN" | "WON" | "LOST" | "VOID";

/** One thing that happened in a match: a goal, a card, a substitution or a VAR decision. */
export type MatchMoment = {
  minute: number;
  /** Added time, e.g. 3 for 45+3. */
  extra: number | null;
  side: "home" | "away";
  kind: "goal" | "own_goal" | "penalty" | "missed_penalty" | "yellow" | "red" | "sub" | "var";
  /** Who scored, was booked, or came on. */
  player: string | null;
  /** Who assisted, or went off. */
  other: string | null;
  /** VAR only: what was decided, in the feed's words. */
  detail: string | null;
};

/** A football match's timeline (newest first) and numbers, as home–away pairs; null when the feed doesn't have one yet. */
/** One player on a team sheet: shirt number and position (G, D, M, F) when the feed has them. */
export type LineupPlayer = { name: string; number: number | null; pos: string | null };

export type TeamLineup = { formation: string | null; coach: string | null; starting: LineupPlayer[]; bench: LineupPlayer[] };

export type MatchCentreData = {
  moments: MatchMoment[];
  corners: [number, number] | null;
  yellow: [number, number] | null;
  red: [number, number] | null;
  shotsOnTarget: [number, number] | null;
  possession: [number, number] | null;
  /** Every number the feed has, home first, by the feed's name ("Total Shots", "expected_goals"). Missing on centres saved before it was added. */
  stats?: Array<{ type: string; home: number; away: number }>;
  /** The team sheets, once the feed has them. Not sent with bets; `/odds/events/:id/centre` has them. */
  lineups?: { home: TeamLineup; away: TeamLineup } | null;
};

/** A football match's stats, from `/odds/events/:id/centre`. */
export type MatchCentreResponse = {
  id: string;
  status: OddsEvent["status"];
  elapsed: number | null;
  elapsedAt?: string | null;
  period: string | null;
  homeScore: number | null;
  awayScore: number | null;
  centre: MatchCentreData | null;
  updatedAt: string | null;
};

export type BetEvent = {
  id: string;
  name: string;
  league: string;
  startsAt: string;
  status: OddsEvent["status"];
  homeScore: number | null;
  awayScore: number | null;
  result: { home: number; away: number } | null;
  /** While live: the minute and the phase ("HT", "2H"). */
  elapsed?: number | null;
  elapsedAt?: string | null;
  period?: string | null;
  /** Football with a bet on it, live or just over: its timeline and numbers. */
  centre?: MatchCentreData | null;
};

export type BetLeg = {
  name: string;
  market: string;
  odds: number;
  result: "WON" | "LOST" | "VOID" | null;
  voidReason: string | null;
  event: BetEvent;
};

export type Bet = {
  id: string;
  kind: "SINGLE" | "ACCUMULATOR" | "BUILDER" | "SYSTEM";
  /** A system bet: its name ("Yankee", "2 from 4"), line sizes, stake per line, number of lines and most it can return. */
  system?: { name: string; sizes: number[]; lineStake: number; lines: number; maxReturn: number } | null;
  /** An accumulator's or a bet builder's picks, in slip order. Empty for singles. */
  legs: BetLeg[];
  description: string | null;
  stake: number;
  odds: number | null;
  /** What a win pays back, stake included. */
  potentialPayout: number | null;
  /** Greyhounds: paid at the starting price (or forecast dividend), up to `spCap`; `odds` is set when it settles. */
  sp?: boolean;
  spCap?: number | null;
  payout: number;
  status: BetStatus;
  placedAt: string;
  settledAt: string | null;
  /** Placed while the match (any of an accumulator's matches) was live. */
  inPlay?: boolean;
  voidReason: string | null;
  selection: { name: string; market: string } | null;
  event: BetEvent | null;
};

/** "Bet again" (GET /bets/:id/again): a bet's picks at today's prices, whether each can be bet on now, and how the bet was made. */
/** GET /tracker/events/:id: the live tracker to frame above a live match's markets, if any. */
export type TrackerView = { show: false; reason?: "unavailable" } | { show: true; provider: string; src: string; attributionUrl: string };

export type BetAgain = {
  kind: Bet["kind"];
  stake: number;
  system: { sizes: number[]; lineStake: number } | null;
  picks: Array<{ selectionId: string; eventId: string; eventName: string; startsAt: string; market: string; marketId: string; name: string; odds: number; live: boolean; sp: boolean; open: boolean }>;
};

export type MyBets = {
  balance: number;
  open: { count: number; staked: number };
  /** Bets settled in the last 7 days: what went on them and what came back. */
  week: { count: number; staked: number; returned: number };
  bets: Bet[];
  hasMore: boolean;
};

export type SlipInfo = {
  balance: number;
  maxStake: number | null;
  dailyLossLimit: number | null;
  /** Today's losses plus today's stakes still open: how much of the daily loss limit is used. */
  dailyLossUsed: number;
  blocked: string | null;
  /** How long a live bet takes to confirm, in seconds: the usual wait, on a busy match, with a corners pick, and the checks with the feed after it. */
  liveWait?: { usual: number; busy: number; corners: number; check: number };
};

/** How long a live slip would wait to be confirmed if placed now (POST /bets/live-wait): the wait, and the most its checks may take. */
export type LiveWait = { live: boolean; waitMs: number; checkMs: number; longerBecause: string | null };

/** `balance`: the Player's balance after the slip. */
export type PlaceBetsResponse = { bets: Bet[]; total: number; adjusted?: boolean; balance?: number };

/** The bet builder's price for picks from one match, and each pick's own price in it. */
/** A bet builder's price, or (odds null) why its picks can't go together. */
export type BuilderQuote = { odds: number | null; legs: Array<{ selectionId: string; odds: number }>; problem: string | null };

export type AdminBet = Bet & { player: { id: string; username: string } };

export type SettlementEvent = {
  id: string;
  /** "greyhounds": a race, which has no score to set; its picks are settled one by one. */
  sport?: Sport;
  name: string;
  league: string;
  startsAt: string;
  status: OddsEvent["status"];
  homeScore: number | null;
  awayScore: number | null;
  result: { home: number; away: number } | null;
  /** The half-time score the 1st and 2nd half markets settle on. */
  halfTime: { home: number; away: number } | null;
  /** Corners and cards the corner and card markets settle on. */
  stats: { cornersHome: number; cornersAway: number; cardsHome: number; cardsAway: number } | null;
  statsSource: "feed" | "manual" | null;
  /** Went to extra time, so corners and cards must be entered by hand. */
  extraTime: boolean;
  resultSource: "feed" | "manual" | null;
  suspended: boolean;
  bets: { open: number; total: number; staked: number; openStaked: number };
  needsAttention: boolean;
  /** Super Admin only: picks of a finished match the feed couldn't settle (e.g. a goalscorer whose name matches no one for sure). */
  waiting: Array<{ selectionId: string; market: string; name: string; bets: number }>;
};

export type RiskExposure = { bets: number; staked: number; payout: number };

export type RiskSelection = {
  id: string;
  name: string;
  singles: RiskExposure;
  accumulators: RiskExposure;
  /** Everything the team pays out if this outcome wins. */
  payout: number;
  /** Singles only: the team's result on this market if this outcome wins. */
  singlesResult: number;
  overCap: boolean;
  /** Payout as a share of the cap, 0 to 1, or null with no cap. */
  share: number | null;
};

export type RiskEvent = {
  id: string;
  name: string;
  league: string;
  startsAt: string;
  status: OddsEvent["status"];
  homeScore: number | null;
  awayScore: number | null;
  bets: { singles: number; accumulators: number };
  singlesStaked: number;
  worst: { selection: string; market: string; payout: number };
  markets: Array<{ id: string; name: string; selections: RiskSelection[] }>;
};

export type RiskView = {
  owner: { id: string; username: string };
  cap: number | null;
  canEdit: boolean;
  totals: { openBets: number; staked: number; worstCase: number };
  events: RiskEvent[];
};

/** The casino slot's symbols, as the API names them. */
export type SlotSymbol = "SEVEN" | "MELON" | "GRAPES" | "PLUM" | "ORANGE" | "LEMON" | "CHERRY" | "STAR";
export type CardColor = "RED" | "BLACK";
export type CardSuit = "HEARTS" | "DIAMONDS" | "CLUBS" | "SPADES";

/** One spin in a Player's recent list. A free spin has `stake` 0 and plays at `bet`. */
/** A spin, or one guess at double or nothing (kind GAMBLE: the bet is the win at risk). */
export type CasinoSpinRow = {
  id: string;
  kind: "SPIN" | "GAMBLE";
  bet: number;
  stake: number;
  win: number;
  free: boolean;
  freeSpinsWon: number;
  gamble: { pick: CardColor; suit: CardSuit; game?: "slot" | "book" } | null;
  createdAt: string;
};

/** A win the Player can still take to double or nothing. */
export type CasinoGamble = { amount: number; steps: number; stepsLeft: number };

export type CasinoFreeSpins = { remaining: number; bet: number };

/** The Player's Casino: whether they can play (`closed` says why not), the rules, and where they stand. */
/** Every Casino game, by the key its switches use (the API's CASINO_GAMES). */
export type CasinoGame = "slot" | "book" | "roulette" | "blackjack" | "penalty" | "mines" | "plinko" | "dice" | "keno" | "coinflip" | "scratch" | HouseGameKey;
/** Crash, Baccarat, Hi-Lo, Money Wheel, Tower and Sweet Bonanza 2500. */
export type HouseGameKey = "crash" | "baccarat" | "hilo" | "wheel" | "tower" | "candy" | "reef" | "eclipse" | "quarry" | "deep" | "clov" | "vault";

export type CasinoState = {
  /** Why the slot can't be played (the Casino's reason, or the slot being off), or null. */
  closed: string | null;
  /** Why the Casino as a whole can't be played, or null: what the lobby shows. Missing from an API older than the website. */
  casinoClosed?: string | null;
  /** The games this Player can play, for the lobby's tiles. Missing from an API older than the website. */
  games?: CasinoGame[];
  balance: number;
  maxStake: number | null;
  freeSpins: CasinoFreeSpins | null;
  /** grid[reel][row] the reels rest on before the first spin; null before any spin. */
  grid: SlotSymbol[][] | null;
  recent: CasinoSpinRow[];
  /** The last win, if the Player can still take it to double or nothing. */
  gamble: CasinoGamble | null;
  game: {
    /** What Players see the game called. */
    name: string;
    reels: number;
    rows: number;
    /** The most lines, played unless the Player picks fewer. */
    lines: number;
    /** The line counts a spin can play (5 or 10). Missing from an older API: then only `lines`. */
    lineChoices?: number[];
    bets: number[];
    symbols: SlotSymbol[];
    scatter: SlotSymbol;
    /** For each line, the row it runs through on each reel; a 5-line spin plays the first 5. */
    lineShapes: number[][];
    /** In line bets (the bet split between the lines played): [2, 3, 4, 5] in a row; 0 doesn't pay. */
    linePays: Partial<Record<SlotSymbol, [number, number, number, number]>>;
    /** In times the whole bet, whatever the lines. */
    scatterPays: Record<"3" | "4" | "5", number>;
    payoutRate: number;
    /** Double or nothing: at most this many guesses, and never for more than this many dollars. */
    gambleSteps: number;
    gambleLimit: number;
  };
};

/** `cells` are [reel, row]; `win` is in dollars. */
export type CasinoWinningLine = { line: number; symbol: SlotSymbol; count: number; cells: Array<[number, number]>; win: number };

export type CasinoSpinResult = {
  /** How many lines the spin played. */
  linesPlayed?: number;
  spin: CasinoSpinRow;
  grid: SlotSymbol[][];
  lines: CasinoWinningLine[];
  scatter: { count: number; cells: Array<[number, number]>; win: number } | null;
  win: number;
  free: boolean;
  freeSpinsWon: number;
  freeSpins: CasinoFreeSpins | null;
  gamble: CasinoGamble | null;
  balance: number;
};

export type CasinoGambleResult = {
  spin: CasinoSpinRow;
  suit: CardSuit;
  color: CardColor;
  won: boolean;
  /** What the Player now has from this win: double, or nothing. */
  win: number;
  /** Null when it's over: lost, or won and at the limit. */
  gamble: CasinoGamble | null;
  balance: number;
};

/** Super Admin, Owners and Managers: whether the Casino is open, and how it did in a period, per Player. */
export type CasinoAdmin = {
  from: string;
  to: string;
  siteOpen: boolean;
  canSwitchSite: boolean;
  teams: Array<{ ownerId: string; username: string; open: boolean; gamesOff: CasinoGame[] }>;
  /** A Manager's team: whether their Owner has the Casino open. Null for others. */
  teamOpen: boolean | null;
  /** The games this viewer can switch or see: all for Super Admin; for Owners and Managers only those Super Admin left on. */
  gameList: CasinoGame[];
  /** Super Admin only: the games turned off for the whole site. */
  siteGamesOff: CasinoGame[];
  /** A Manager's team: the games their Owner turned off. Null for others. */
  teamGamesOff: CasinoGame[] | null;
  totals: { spins: number; staked: number; won: number; net: number; payoutRate: number | null };
  /** Each game on its own: the slot (spins and double or nothing), roulette, blackjack (`spins` are its hands), Mines and Penalty (`spins` are their rounds), Plinko (`spins` are its balls), Dice (`spins` are its rolls), Keno (`spins` are its rounds), Coin Flip (`spins` are its flips) and Scratch Cards (`spins` are its cards). */
  games: Record<"slot" | "roulette" | "blackjack" | "mines" | "penalty" | "plinko" | "dice" | "keno" | "coinflip" | "scratch" | HouseGameKey, { spins: number; freeSpins?: number; staked: number; won: number; payoutRate: number | null }> & {
    /** Book of Ra: paid spins and free ones, with double or nothing on its wins. */
    book: { spins: number; freeSpins: number; staked: number; won: number; payoutRate: number | null };
  };
  players: Array<{
    id: string;
    username: string;
    spins: number;
    roulette: { spins: number; staked: number; won: number };
    blackjack: { hands: number; staked: number; won: number };
    book: { spins: number; freeSpins: number; staked: number; won: number };
    mines: { rounds: number; staked: number; won: number };
    penalty: { rounds: number; staked: number; won: number };
    plinko: { balls: number; staked: number; won: number };
    dice: { rolls: number; staked: number; won: number };
    keno: { rounds: number; staked: number; won: number };
    coinFlip: { flips: number; staked: number; won: number };
    scratch: { cards: number; staked: number; won: number };
    /** Crash, Baccarat, Hi-Lo, Money Wheel and Tower. Missing from an API older than the website. */
    house?: Record<HouseGameKey, { rounds: number; staked: number; won: number }>;
    staked: number;
    won: number;
    net: number;
  }>;
};

/** Book of Ra's symbols, as the API names them. */
export type BookSymbol = "EXPLORER" | "PHARAOH" | "STATUE" | "SCARAB" | "ACE" | "KING" | "QUEEN" | "JACK" | "TEN" | "BOOK";
export type BookPaying = Exclude<BookSymbol, "BOOK">;

/** A round of free spins in progress: every spin plays at `bet`, and `special` expands. `won` is the round's total so far, the spin that started it included. */
export type BookFeature = { bet: number; special: BookPaying; remaining: number; played: number; won: number };

/** One Book of Ra spin in the Player's recent list. A free spin has `stake` 0 and `special` set. */
export type BookSpinRow = { id: string; bet: number; stake: number; win: number; free: boolean; freeSpinsWon: number; special: BookPaying | null; createdAt: string };

export type BookState = {
  closed: string | null;
  balance: number;
  maxStake: number | null;
  grid: BookSymbol[][] | null;
  feature: BookFeature | null;
  gamble: CasinoGamble | null;
  recent: BookSpinRow[];
  game: {
    name: string;
    reels: number;
    rows: number;
    lines: number;
    bets: number[];
    symbols: BookSymbol[];
    book: BookSymbol;
    paying: BookPaying[];
    lineShapes: number[][];
    /** In line bets (a tenth of the bet): [2, 3, 4, 5] of a kind; 0 doesn't pay. */
    linePays: Record<BookPaying, [number, number, number, number]>;
    /** Books anywhere, in times the whole bet. */
    scatterPays: Record<"3" | "4" | "5", number>;
    /** How many reels each symbol must be on to expand and pay in free spins. */
    expandsFrom: Record<BookPaying, number>;
    freeSpins: number;
    maxWin: number;
    payoutRate: number;
    gambleSteps: number;
    gambleLimit: number;
  };
};

export type BookSpinResult = {
  spin: BookSpinRow;
  grid: BookSymbol[][];
  lines: Array<{ line: number; symbol: BookPaying; count: number; cells: Array<[number, number]>; win: number }>;
  scatter: { count: number; cells: Array<[number, number]>; win: number } | null;
  /** In a free spin: the special symbol filling `reels`, paying `perLine` on every line. Dollars. */
  expansion: { symbol: BookPaying; reels: number[]; perLine: number; win: number } | null;
  win: number;
  free: boolean;
  freeSpinsWon: number;
  feature: BookFeature | null;
  /** The round's total, when this was its last free spin. */
  featureEnded: number | null;
  /** The round reached the most it can pay. */
  capped: boolean;
  gamble: CasinoGamble | null;
  balance: number;
};

/** A card: rank (A, 2–9, T, J, Q, K) then suit (S, H, D, C), "AS", "TD". */
export type PlayingCardCode = string;
export type BlackjackAction = "hit" | "stand" | "double" | "split" | "insure" | "noInsurance";
export type BlackjackResultKind = "BLACKJACK" | "WIN" | "PUSH" | "LOSE" | "BUST";

/** A blackjack round as the Player may see it: the dealer's face-down card is null until the round ends. */
export type BlackjackRoundView = {
  phase: "INSURANCE" | "PLAYER" | "DONE";
  dealer: Array<PlayingCardCode | null>;
  dealerTotal: number;
  dealerSoft: boolean;
  hands: Array<{
    cards: PlayingCardCode[];
    total: number;
    soft: boolean;
    blackjack: boolean;
    bet: number;
    doubled: boolean;
    done: boolean;
    result: BlackjackResultKind | null;
    /** What the hand paid back, its bet included. */
    payout: number;
  }>;
  /** The hand being played. */
  active: number;
  /** Insurance taken, 0 if declined, null when not asked. */
  insurance: number | null;
  insurancePayout: number;
  /** The moves open now. */
  allowed: BlackjackAction[];
  /** Everything put down this round. */
  staked: number;
  /** Everything paid back, once the round is over; null before. */
  payout: number | null;
};

/** A finished round in the Player's list. */
export type BlackjackPastRound = {
  id: string;
  bet: number;
  staked: number;
  win: number;
  dealer: PlayingCardCode[];
  dealerTotal: number;
  hands: Array<{ cards: PlayingCardCode[]; total: number; blackjack: boolean; result: BlackjackResultKind | null }>;
  createdAt: string;
};

export type BlackjackState = {
  closed: string | null;
  balance: number;
  /** The most a first bet can be: the Player's max stake, or the table's own limit. */
  tableMax: number;
  /** A round still being played, to carry on with. */
  round: BlackjackRoundView | null;
  recent: BlackjackPastRound[];
  game: { name: string; chips: number[]; payoutRate: number };
};

export type BlackjackMoveResult = { round: BlackjackRoundView; balance: number };

export type CasinoGameKey = "slot" | "book" | "roulette" | "blackjack" | "mines" | "penalty" | "plinko" | "dice" | "keno" | "coinflip" | "scratch" | HouseGameKey;

/** The home page's "Continue playing": a round still in play, or the game played last. */
export type CasinoLastGame = {
  game: CasinoGameKey;
  /** The slots' own names ("Sizzling Hot", "Book of Ra"); null for the other games. */
  name: string | null;
  /** Something left to finish, or null when the last game is done. */
  waiting: "round" | "freeSpins" | "gamble" | null;
  /** The round's stake, the free spins' bet, the win at stake, or the last bet. */
  amount: number;
  freeSpins?: number;
  at: string;
};

export type RouletteColor = "RED" | "BLACK" | "GREEN";

/** One round of roulette in the Player's list: the number, and what each spot had on it and paid (its stake included). */
export type RouletteRound = {
  id: string;
  number: number;
  label: string;
  color: RouletteColor;
  staked: number;
  win: number;
  bets: Array<{ spot: string; amount: number; win: number }>;
  createdAt: string;
};

/** The Player's roulette table: whether they can play (`closed` says why not), the rules and their last rounds. */
export type RouletteState = {
  closed: string | null;
  balance: number;
  /** The most all the chips on the table can add up to in one spin: the Player's max stake, or the table's own limit. */
  tableMax: number;
  recent: RouletteRound[];
  /** The last numbers, newest first. */
  history: Array<{ number: number; label: string; color: RouletteColor }>;
  game: {
    name: string;
    /** The pockets in order round the wheel, from 0. */
    wheel: number[];
    red: number[];
    chips: number[];
    maxSpots: number;
    payoutRate: number;
  };
};

export type RouletteResult = {
  round: RouletteRound;
  /** Where the wheel stopped: an index into the wheel. */
  stop: number;
  number: number;
  label: string;
  color: RouletteColor;
  staked: number;
  win: number;
  winners: Array<{ spot: string; amount: number; win: number }>;
  balance: number;
};

export type MinesPhase = "PLAY" | "WON" | "LOST";
export type MinesTile = "hidden" | "gem" | "mine" | "hit";

/** A Mines round as the Player may see it. Tiles stay hidden until the round ends. */
export type MinesRoundView = {
  phase: MinesPhase;
  mines: number;
  bet: number;
  opened: number;
  multiplier: number;
  nextMultiplier: number | null;
  cashout: number;
  capped: boolean;
  tiles: MinesTile[];
};

export type MinesRoundRow = MinesRoundView & { id: string; createdAt: string };

export type MinesState = {
  closed: string | null;
  balance: number;
  /** The most one round can stake: the Player's max stake, or the top chip without one. */
  tableMax: number;
  round: MinesRoundView | null;
  recent: MinesRoundRow[];
  game: {
    name: string;
    bets: number[];
    mineCounts: number[];
    tiles: number;
    columns: number;
    payoutRate: number;
    maxWin: number;
  };
};

export type MinesStepResult = {
  round: MinesRoundView;
  balance: number;
};

export type PenaltyDirection = "LEFT" | "CENTER" | "RIGHT";
export type PenaltyPhase = "PLAY" | "WON" | "LOST";

/** One kick the Player has already taken: where they aimed, where the keeper went, and whether it scored. */
export type PenaltyKick = { aim: PenaltyDirection; dive: PenaltyDirection; goal: boolean };

/** A penalty shootout as the Player may see it. The next dive isn't chosen until they kick. */
export type PenaltyRoundView = {
  phase: PenaltyPhase;
  bet: number;
  goals: number;
  multiplier: number;
  nextMultiplier: number | null;
  cashout: number;
  capped: boolean;
  kicks: PenaltyKick[];
};

export type PenaltyRoundRow = PenaltyRoundView & { id: string; createdAt: string };

export type PenaltyState = {
  closed: string | null;
  balance: number;
  /** The most one shootout can stake: the Player's max stake, or the top chip without one. */
  tableMax: number;
  round: PenaltyRoundView | null;
  recent: PenaltyRoundRow[];
  game: {
    name: string;
    bets: number[];
    directions: PenaltyDirection[];
    /** What stopping after the first `fullPriceGoals` goals pays back, in percent. */
    payoutRate: number;
    fullPriceGoals: number;
    /** What each later goal multiplies by, below the fair 1.5. */
    laterStep: number;
    maxWin: number;
  };
};

export type PenaltyStepResult = {
  round: PenaltyRoundView;
  balance: number;
};

export type PlinkoRows = 8 | 12 | 16;
export type PlinkoRisk = "LOW" | "MEDIUM" | "HIGH";

/** One Plinko ball: the board it fell through, each row's bounce (0 left, 1 right), and the bucket it landed in. */
export type PlinkoBall = {
  id: string;
  rows: PlinkoRows;
  risk: PlinkoRisk;
  path: number[];
  bucket: number;
  multiplier: number;
  bet: number;
  win: number;
  createdAt: string;
};

export type PlinkoState = {
  closed: string | null;
  balance: number;
  /** The most one ball can cost: the Player's max stake, or the top chip without one. */
  tableMax: number;
  recent: PlinkoBall[];
  game: {
    name: string;
    bets: number[];
    rows: PlinkoRows[];
    risks: PlinkoRisk[];
    /** Every bucket's multiplier, left to right, by rows and then risk. */
    pays: Record<PlinkoRows, Record<PlinkoRisk, number[]>>;
    /** What each board pays back on average, in percent. */
    payoutRates: Record<PlinkoRows, Record<PlinkoRisk, number>>;
    payoutRate: number;
    /** The most a ball pays, in times its stake. */
    maxWin: number;
  };
};

export type PlinkoDropResult = {
  round: PlinkoBall;
  balance: number;
};

/** A Player's seed pair, for Dice, Keno, Coin Flip and Scratch Cards. The server seed stays null until the Player changes seeds. */
export type DiceSeed = {
  serverSeedHash: string;
  clientSeed: string;
  /** The next roll's nonce: how many rolls the pair has made. */
  nonce: number;
  serverSeed: string | null;
};

/** One dice roll. Target and roll are in points (42.73); chance in percent. */
export type DiceRoll = {
  id: string;
  target: number;
  direction: "UNDER" | "OVER";
  roll: number;
  chance: number;
  multiplier: number;
  won: boolean;
  bet: number;
  win: number;
  serverSeedHash: string;
  clientSeed: string;
  nonce: number;
  serverSeed: string | null;
  createdAt: string;
};

export type DiceState = {
  closed: string | null;
  balance: number;
  /** The most one roll can cost: the Player's max stake, or the game's top without one. */
  tableMax: number;
  recent: DiceRoll[];
  seed: DiceSeed;
  previousSeed: DiceSeed | null;
  game: {
    name: string;
    outcomes: number;
    payoutRate: number;
    minChance: number;
    maxChance: number;
    minBet: number;
    maxBet: number;
    /** The stakes a roll can be played at. */
    bets: number[];
    maxMultiplier: number;
  };
};

export type DiceRollResult = {
  round: DiceRoll;
  balance: number;
  seed: DiceSeed;
};

export type DiceSeedChange = {
  seed: DiceSeed;
  previousSeed: DiceSeed;
};

/** One Keno round. */
export type KenoRound = {
  id: string;
  /** The Player's numbers, smallest first. */
  picks: number[];
  /** The 20 numbers drawn, in the order they came out. */
  drawn: number[];
  /** The picks that were drawn. */
  hits: number[];
  multiplier: number;
  bet: number;
  win: number;
  serverSeedHash: string;
  clientSeed: string;
  nonce: number;
  serverSeed: string | null;
  createdAt: string;
};

export type KenoState = {
  closed: string | null;
  balance: number;
  /** The most one round can cost: the Player's max stake, or the top bet without one. */
  tableMax: number;
  recent: KenoRound[];
  seed: DiceSeed;
  previousSeed: DiceSeed | null;
  game: {
    name: string;
    numbers: number;
    drawn: number;
    minPicks: number;
    maxPicks: number;
    bets: number[];
    /** pays[picks][hits], in times the stake. */
    pays: Record<string, number[]>;
    maxMultiplier: number;
    payoutRates: Record<string, number>;
  };
};

export type KenoPlayResult = {
  round: KenoRound;
  balance: number;
  seed: DiceSeed;
};

export type CoinSide = "HEADS" | "TAILS";

/** One coin flip. */
export type CoinFlipRound = {
  id: string;
  /** The side the Player called. */
  call: CoinSide;
  /** The side that came up. */
  side: CoinSide;
  won: boolean;
  multiplier: number;
  bet: number;
  win: number;
  serverSeedHash: string;
  clientSeed: string;
  nonce: number;
  serverSeed: string | null;
  createdAt: string;
};

export type CoinFlipState = {
  closed: string | null;
  balance: number;
  /** The most one flip can cost: the Player's max stake, or the top bet without one. */
  tableMax: number;
  recent: CoinFlipRound[];
  seed: DiceSeed;
  previousSeed: DiceSeed | null;
  game: { name: string; sides: CoinSide[]; bets: number[]; multiplier: number; payoutRate: number };
};

export type CoinFlipResult = {
  round: CoinFlipRound;
  balance: number;
  seed: DiceSeed;
};

export type ScratchSymbol = "CHERRY" | "LEMON" | "BELL" | "CLOVER" | "WATERMELON" | "DIAMOND" | "SEVEN" | "CROWN";

/** One scratch card, decided and paid when it was bought. */
export type ScratchCard = {
  id: string;
  /** The 9 boxes, left to right and top to bottom. */
  cells: ScratchSymbol[];
  /** The symbol that shows three times, or null for a card that doesn't win. */
  symbol: ScratchSymbol | null;
  multiplier: number;
  bet: number;
  win: number;
  serverSeedHash: string;
  clientSeed: string;
  nonce: number;
  serverSeed: string | null;
  createdAt: string;
};

export type ScratchState = {
  closed: string | null;
  balance: number;
  /** A card bought and not yet scratched. Null once it has been revealed. */
  open?: ScratchCard | null;
  /** The most one card can cost: the Player's max stake, or the top price without one. */
  tableMax: number;
  recent: ScratchCard[];
  seed: DiceSeed;
  previousSeed: DiceSeed | null;
  game: {
    name: string;
    cells: number;
    symbols: ScratchSymbol[];
    bets: number[];
    /** Smallest first; chance in percent. */
    prizes: Array<{ symbol: ScratchSymbol; multiplier: number; chance: number }>;
    maxMultiplier: number;
    payoutRate: number;
    winChance: number;
  };
};

export type ScratchBuyResult = {
  round: ScratchCard;
  balance: number;
  seed: DiceSeed;
};

/** A round of Crash, Baccarat, Hi-Lo, Money Wheel or Tower as kept in the history; `round` is the game's record. */
export type HouseRecent<R> = { id: string; bet: number; win: number; round: R | null; createdAt: string };
export type HouseBasics<R> = { closed: string | null; balance: number; tableMax: number; recent: Array<HouseRecent<R>> };

export type PlayingCard = { rank: number; suit: number };

export type WheelRisk = "LOW" | "MEDIUM" | "HIGH";
export type WheelRecord = { game: "wheel"; risk: WheelRisk; segment: number; multiplier: number };
export type WheelState = HouseBasics<WheelRecord> & { game: { name: string; bets: number[]; risks: WheelRisk[]; wheels: Record<WheelRisk, number[]> } };
export type WheelSpin = { id: string; balance: number; risk: WheelRisk; segment: number; multiplier: number; bet: number; win: number };

/** Sweet Bonanza 2500's candies, as the API names them; "X5" and so on are multiplier candies. */
export type CandyPaying = "HEART" | "STAR" | "MOON" | "GEM" | "ORANGE" | "LEMON" | "MINT" | "GRAPE" | "PEACH";
export type CandyCell = CandyPaying | "LOLLIPOP" | `X${number}`;
/** A board is 30 candies, column by column, top to bottom: (column, row) is at column * rows + row. */
export type CandyWin = { symbol: CandyPaying; count: number; cells: number[]; pay: number };
export type CandyStep = { board: CandyCell[]; wins: CandyWin[] };
/** One spin of a round (the paid one, or a free one): its boards, tumble by tumble. Amounts are in times the stake. */
/** `total`: super free spins 2 only, the total multiplier after this spin (it carries on to the next). */
export type CandySpinPlay = { free: boolean; steps: CandyStep[]; scatters: number; scatterPay: number; tumbleWin: number; multiplier: number; total?: number; win: number; freeSpinsWon: number };
/** A normal spin, the Special Bet (25% more, more lollipops), or free spins bought outright (normal, super 1 or super 2). */
export type CandyMode = "NORMAL" | "ANTE1" | "ANTE2" | "SPINS1" | "SPINS2" | "BUY" | "SUPER1" | "SUPER2";
/** `bought`: the free spins bought outright (10), before any won again; 0 for a paid spin, whose spins[0] is the paid one. */
export type CandyRound = {
  mode: CandyMode | "SUPER" | "ANTE";
  bought: number;
  win: number;
  capped: boolean;
  freeSpins: number;
  spins: CandySpinPlay[];
  /** A bought round: the board shown before the free spins, with the lollipops that give them (it pays nothing). */
  intro?: CandyCell[];
};
/** A round as the history keeps it: what it paid, in times the bet, how many free spins it had, and how it was played. */
/** `mode` "SUPER": super free spins (never below 5×) from before super free spins 1 and 2; "ANTE": the old Special Bet (25% more). */
export type CandyRecord = { game: "candy"; win: number; freeSpins: number; capped: boolean; mode?: CandyMode | "SUPER" | "ANTE"; bet?: number };
export type CandyState = HouseBasics<CandyRecord> & {
  game: {
    name: string;
    bets: number[];
    columns: number;
    rows: number;
    paying: CandyPaying[];
    scatter: "LOLLIPOP";
    minCount: number;
    pays: Record<CandyPaying, [number, number, number]>;
    scatterPays: Record<"4" | "5" | "6", number>;
    freeSpins: number;
    moreFreeSpins: number;
    scattersForFree: number;
    scattersForMore: number;
    multipliers: number[];
    super1Multipliers?: number[];
    super2Multipliers?: number[];
    spins1Multipliers?: number[];
    spins2Multipliers?: number[];
    anteChance?: { ANTE1: number; ANTE2: number };
    maxWin: number;
    /** What each way to play costs, in times the bet. Missing from an API older than the website. */
    cost?: Record<CandyMode, number>;
    maxBuyBet?: number;
  };
};
/** `cost`: what the round cost (the bet, or more for the Special Bet and bought free spins). */
export type CandySpinResult = { id: string; balance: number; bet: number; mode?: CandyMode; cost?: number; win: number; round: CandyRound };

/** Great Blue TM's symbols, as the API names them: MANTA is drawn as the orca, OCTOPUS as the shark, CRAB as the starfish, SHELL as the pearl shell. */
export type ReefSymbol = "MANTA" | "TURTLE" | "SHELL" | "OCTOPUS" | "CRAB" | "ACE" | "QUEEN" | "TEN" | "NINE";
/** A round's one spin; wins are in times the bet. */
export type ReefSpinPlay = {
  grid: ReefSymbol[][];
  stops: number[];
  lines: Array<{ line: number; symbol: ReefSymbol; count: number; win: number }>;
  win: number;
};
/** `lines`: how many lines the round played, from the first (older rounds played all 25 and don't say). */
export type ReefRound = { win: number; capped: boolean; lines?: number; spins: ReefSpinPlay[] };
/** A past round's headline: its win (in times the bet on all lines) and how many lines it played. Great Blue TM has no free spins or bonus. */
export type ReefRecord = { game: "reef"; win: number; capped: boolean; lines: number };
export type ReefState = HouseBasics<ReefRecord> & {
  game: {
    name: string;
    bets: number[];
    reels: number;
    rows: number;
    lines: number;
    symbols: ReefSymbol[];
    lineShapes: number[][];
    /** In line bets: [2, 3, 4, 5] of a kind. */
    linePays: Record<ReefSymbol, [number, number, number, number]>;
    maxWin: number;
    payoutRate: number;
  };
};
/** `bet` is the bet on all the lines; `cost` what this spin cost, `lines` of them at a line bet each. */
export type ReefSpinResult = { id: string; balance: number; bet: number; lines: number; cost: number; win: number; round: ReefRound };

/** Zeus Vs Hades Gods Of War 250's symbols, as the API names them. XWILD is the eclipse, the expanding wild; SCATTER lands on reels 1, 3 and 5. */
export type EclipsePaying = "ORB" | "PLANET" | "COMET" | "STAR" | "HOURGLASS" | "ACE" | "KING" | "QUEEN" | "JACK" | "TEN";
export type EclipseCell = EclipsePaying | "WILD" | "XWILD" | "SCATTER";
/** The side played: the Moon, Olympus (free spins more often, smaller) or the Sun, Hades (rarer, bigger). */
export type EclipseProfile = "SUN" | "MOON";
/** A normal spin, super spins 1 and 2 (the special bets), or free spins bought: standard, super 1 or super 2. */
export type EclipseMode = "NORMAL" | "SPINS1" | "SPINS2" | "BUY" | "SUPER1" | "SUPER2";
/** An eclipse filling a reel: its multiplier, and whether it landed on this spin (`row`: where) or stays from an earlier free spin. */
export type EclipseFill = { reel: number; multiplier: number; fresh: boolean; row?: number };
/** A paying line: `base` before the multiplier (the expanded eclipses' on it, added up; 1 for none). Amounts in times the bet. */
export type EclipseLine = { line: number; symbol: EclipsePaying | "WILD"; count: number; base: number; multiplier: number; win: number };
/** One spin of a round: how the reels landed (grid[reel][row]; reels a sticky eclipse holds show XWILD), and what filled and paid. */
export type EclipseSpinPlay = {
  free: boolean;
  landed: EclipseCell[][];
  eclipses: EclipseFill[];
  /** Eclipses that landed and didn't fill their reel (no win for them): they stand in as wilds with no multiplier. */
  idle: Array<{ reel: number; row: number }>;
  scatters: number;
  lines: EclipseLine[];
  win: number;
  freeSpinsWon: number;
};
/** `bought`: free spins bought outright (no paid spin first). Amounts in times the bet. */
export type EclipseRound = { profile: EclipseProfile; mode: EclipseMode; bought: boolean; win: number; capped: boolean; freeSpins: number; spins: EclipseSpinPlay[] };
export type EclipseRecord = { game: "eclipse"; win: number; freeSpins: number; capped: boolean; mode: EclipseMode; profile: EclipseProfile; bet: number };
export type EclipseState = HouseBasics<EclipseRecord> & {
  game: {
    name: string;
    bets: number[];
    reels: number;
    rows: number;
    lines: number;
    lineShapes: number[][];
    paying: EclipsePaying[];
    profiles: EclipseProfile[];
    /** 3, 4 and 5 in a row, in times the bet; WILD for wilds alone (the eclipse pays the same). */
    pays: Record<EclipsePaying | "WILD", [number, number, number]>;
    multipliers: number[];
    freeSpins: number;
    scattersForFree: number;
    scatterReels: number[];
    spins2Multiplier: number;
    super2Multiplier: Record<EclipseProfile, number>;
    maxWin: number;
    cost: Record<EclipseProfile, Record<EclipseMode, number>>;
    maxFeatureCost: number;
    payoutRate: number;
    /** Super spins 2's own payout rate. Missing from an API older than the website. */
    spins2PayoutRate?: number;
    /** Coins per spin at a normal bet (the bet multiplier). Missing from an API older than the website. */
    coinsPerBet?: number;
  };
};
/** `cost`: what the round cost (the bet, or more for a super spin or a purchase). */
export type EclipseSpinResult = { id: string; balance: number; bet: number; profile: EclipseProfile; mode: EclipseMode; cost: number; win: number; round: EclipseRound };

/** Crystal Quarry's stones, as the API names them: five gems (high), four carved tools (low), the wild and the geode. */
export type QuarryHigh = "RUBY" | "SAPPHIRE" | "EMERALD" | "AMETHYST" | "TOPAZ";
export type QuarryLow = "PICK" | "LANTERN" | "CART" | "HELMET";
export type QuarryPaying = QuarryHigh | QuarryLow;
export type QuarryCell = QuarryPaying | "WILD" | "GEODE";
/** The reels, left to right, each top to bottom (2 to 7 high). */
export type QuarryBoard = QuarryCell[][];
/** A win: `cells` are reel × 7 + row; `pay` in times the bet, before the rockfall multiplier. */
export type QuarryWin = { symbol: QuarryPaying; reels: number; ways: number; cells: number[]; pay: number };
/** One look at the reels: its wins (none on the last), the multiplier they're paid at, and what they pay in all (times the bet). */
export type QuarryStep = { board: QuarryBoard; wins: QuarryWin[]; multiplier: number; win: number };
export type QuarrySpinPlay = {
  free: boolean;
  heights: number[];
  ways: number;
  /** A tremor: the board as it landed, before its low stones crumbled into gems (steps[0] is after). */
  tremor?: QuarryBoard;
  steps: QuarryStep[];
  /** The geodes (and wilds) on the final board that gave free spins. */
  trigger: { reels: number; cells: number[]; spins: number } | null;
  win: number;
  freeSpinsWon: number;
};
export type QuarryRound = { win: number; capped: boolean; freeSpins: number; tremor: boolean; spins: QuarrySpinPlay[] };
export type QuarryRecord = { game: "quarry"; win: number; capped: boolean; freeSpins: number; tremor: boolean };
export type QuarryState = HouseBasics<QuarryRecord> & {
  game: {
    name: string;
    bets: number[];
    reels: number;
    minRows: number;
    maxRows: number;
    maxWays: number;
    high: QuarryHigh[];
    low: QuarryLow[];
    /** For every way on 3, 4, 5 and 6 reels, in times the bet. */
    pays: Record<QuarryPaying, [number, number, number, number]>;
    baseMultipliers: number[];
    freeMultipliers: number[];
    freeSpins: number;
    morePerReel: number;
    minReels: number;
    maxWin: number;
    payoutRate: number;
  };
};
export type QuarrySpinResult = { id: string; balance: number; bet: number; cost: number; win: number; round: QuarryRound };

/** Fishin' Bonanza's symbols, as the API names them: four sea creatures (high), four ship's things (low), the angler (the free spins' wild and collector), the glowfish (cash) and the clam (scatter). */
export type DeepHigh = "SWORDFISH" | "JELLYFISH" | "SEAHORSE" | "NAUTILUS";
export type DeepLow = "ANCHOR" | "HELM" | "COMPASS" | "BOTTLE";
export type DeepPaying = DeepHigh | "GLOWFISH" | DeepLow;
export type DeepCell = DeepPaying | "ANGLER" | "CLAM";
export type DeepJackpot = "MINI" | "MINOR" | "MAJOR";
/** A line win: `count` in a row from the left, `win` in times the bet. */
export type DeepLine = { line: number; symbol: DeepPaying; count: number; win: number };
/** Cells are reel × 3 + row. Amounts are in times the bet. */
export type DeepSpinPlay = {
  free: boolean;
  grid: DeepCell[][];
  /** Each glowfish's value in times the bet; 0 elsewhere. */
  values: number[][];
  lines: DeepLine[];
  /** Clams that gave free spins (paid spins only). */
  scatter: { count: number; cells: number[]; spins: number } | null;
  /** Clams that landed in a free spin: they fill the meter. */
  clams: number[];
  /** The anglers' collect: the cash cells (glowfish and lit creatures), their total, and that × the anglers. */
  collect: { anglers: number[]; fish: number[]; total: number; win: number } | null;
  /** Everything the spin pays, the treasure included. */
  win: number;
  /** Free spins: clams on the meter so far, stages lit, spins those stages just added, spins left, and the treasure if it opened. */
  meter?: { clams: number; stage: number; added: number; left: number; jackpot: { name: DeepJackpot; win: number } | null };
};
export type DeepRound = { win: number; capped: boolean; freeSpins: number; jackpot: DeepJackpot | null; spins: DeepSpinPlay[] };
export type DeepRecord = { game: "deep"; win: number; capped: boolean; freeSpins: number; jackpot: DeepJackpot | null };
export type DeepState = HouseBasics<DeepRecord> & {
  game: {
    name: string;
    bets: number[];
    reels: number;
    rows: number;
    lines: number;
    lineShapes: number[][];
    high: DeepHigh[];
    low: DeepLow[];
    /** For 2, 3, 4 and 5 in a row, in times the bet. */
    linePays: Record<DeepPaying, [number, number, number, number]>;
    /** Free spins for 3, 4 and 5 clams. */
    scatterSpins: Record<"3" | "4" | "5", number>;
    fishValues: number[];
    /** Each creature's cash value once the meter has lit it, in times the bet. */
    creatureValues: Record<DeepHigh, number>;
    clamsPerStage: number;
    /** Each stage's extra spins, and the creature it lights (none for the last: clams turn into glowfish). */
    stages: Array<{ spins: number; lights: DeepHigh | null }>;
    jackpots: Array<{ name: DeepJackpot; times: number }>;
    maxWin: number;
    payoutRate: number;
  };
};
export type DeepSpinResult = { id: string; balance: number; bet: number; cost: number; win: number; round: DeepRound };

/** 5 Clover Fire's symbols, as the API names them: eight that pay on lines (best first), the clover (wild) and the two stars (scatters). */
export type ClovPaying = "SEVEN" | "BELL" | "GRAPES" | "BANANA" | "STRAWBERRY" | "PLUM" | "ORANGE" | "CHERRY";
export type ClovCell = ClovPaying | "CLOVER" | "STAR" | "BLUE_STAR";
/** A line win: `count` in a row from the left, `win` in times the bet. */
export type ClovLine = { line: number; symbol: ClovPaying; count: number; win: number };
/** A star win: the cells (reel × 3 + row) that made it, `win` in times the bet. */
export type ClovScatter = { symbol: "STAR" | "BLUE_STAR"; cells: number[]; win: number };
/** A spin: the grid as it landed, the grid the wins count on (each clover grown to fill its reel), the reels that grew, and its wins in times the bet. */
export type ClovRound = { win: number; landed: ClovCell[][]; grid: ClovCell[][]; grown: number[]; lines: ClovLine[]; scatters: ClovScatter[] };
export type ClovRecord = { game: "clov"; win: number; grid?: ClovCell[][] };
export type ClovState = HouseBasics<ClovRecord> & {
  game: {
    name: string;
    bets: number[];
    reels: number;
    rows: number;
    lines: number;
    lineShapes: number[][];
    paying: ClovPaying[];
    /** For 2, 3, 4 and 5 in a row, in times the bet. */
    linePays: Record<ClovPaying, [number, number, number, number]>;
    starPays: Record<"3" | "4" | "5", number>;
    blueStarPay: number;
    wildReels: number[];
    blueStarReels: number[];
    payoutRate: number;
  };
};
export type ClovSpinResult = { id: string; balance: number; bet: number; cost: number; win: number; round: ClovRound };

/** Jungle Vault's symbols: the Coin Vault's (coins, fire coins, jackpots, the pot and two mysteries) and Prowl's (panthers). */
export type VaultSym = "COIN" | "FIRE" | "MINI" | "MINOR" | "MAJOR" | "POT" | "MYSTERY" | "JP_MYSTERY" | "CAT" | "CAT_MYSTERY" | "CAT_JP" | "CAT_MULT" | "CAT_MINI" | "CAT_MINOR" | "CAT_MAJOR";
export type VaultJackpot = "MINI" | "MINOR" | "MAJOR";
/** A cell: `value` and `mult` in times the bet; `left` a sticky symbol's spins to go (null: until its bonus game ends). */
export type VaultCell = { sym: VaultSym; value?: number; mult?: number; left?: number | null };
export type VaultBoard = Array<VaultCell | null>;
export type VaultLevel = 1 | 2 | 5 | 10;
/** Low starts the bonus games more often and they pay less; high less often and they pay more. */
export type VaultVolatility = "low" | "standard" | "high";
/** The shop's Coin Vault buys, LOW to DOUBLE EXTREME. */
export type VaultBuy = "low" | "standard" | "high" | "extreme" | "double";
export type VaultBonus = {
  kind: "coin" | "cat";
  start: VaultBoard;
  respins: Array<{ landed: Array<{ cell: number; at: VaultCell }>; left: number }>;
  opened: Array<{ cell: number; from: VaultSym; to: VaultCell }>;
  mults: Array<{ cell: number; mult: number }>;
  collected: Array<{ cell: number; sum: number; mult: number; value: number }>;
  lines: Array<{ line: number; count: number; mult: number; win: number }>;
  jackpots: Array<{ cell: number; jackpot: VaultJackpot; win: number }>;
  end: VaultBoard;
  grand: boolean;
  win: number;
};
/** A spin, amounts in times the bet: the sticky symbols as it started, what landed, and any bonus games. */
export type VaultRound = {
  win: number;
  level: VaultLevel;
  held: VaultBoard;
  expired: number[];
  landed: VaultBoard;
  coin: VaultBonus | null;
  cat: VaultBonus | null;
  total: number;
  capped: boolean;
  sticky: VaultBoard;
  /** Every bet, chance level and volatility's sticky symbols after this spin, by "{bet in cents}:{level}", with ":low" or ":high" after it away from standard. */
  carry: Record<string, VaultBoard>;
  /** The win still open to double or nothing (x2), in cents, and how many times it has been doubled; null when none. */
  open?: { cents: number; steps: number } | null;
};
export type VaultRecord = {
  game: "vault";
  win: number;
  level?: VaultLevel;
  coin?: { win: number; grand: boolean } | null;
  cat?: { win: number; grand: boolean } | null;
  /** A double or nothing (x2) on the last win, not a round of the game. */
  gamble?: { staked: number; won: boolean } | null;
};
/** What an x2 did: doubled (won) or lost the win at risk; `open` is what can still be doubled. */
export type VaultGambleResult = { id: string; balance: number; won: boolean; win: number; open: { amount: number; steps: number; stepsLeft: number } | null };
export type VaultState = HouseBasics<VaultRecord> & {
  sticky: Record<string, VaultBoard>;
  game: {
    name: string;
    bets: number[];
    levels: VaultLevel[];
    volatilities?: VaultVolatility[];
    /** What each shop buy costs, in bets, at each volatility. */
    buyPrices?: Record<VaultVolatility, Record<VaultBuy, number>>;
    columns: number;
    rows: number;
    trigger: number;
    respins: number;
    lineShapes: number[][];
    linePays: [number, number, number, number];
    jackpots: Record<VaultJackpot, number>;
    grand: number;
    maxWin: number;
    coinValues: [number, number];
    fireValues: [number, number];
    potMults: [number, number];
    catMults: [number, number];
    stickySpins: [number, number];
    payoutRate: number;
  };
};
export type VaultSpinResult = { id: string; balance: number; bet: number; level: VaultLevel; volatility?: VaultVolatility; cost: number; win: number; round: VaultRound };

export type BaccaratSide = "PLAYER" | "BANKER" | "TIE";
export type BaccaratHand = { player: PlayingCard[]; banker: PlayingCard[]; playerTotal: number; bankerTotal: number; winner: BaccaratSide };
export type BaccaratRecord = BaccaratHand & { game: "baccarat"; side: BaccaratSide };
export type BaccaratState = HouseBasics<BaccaratRecord> & { game: { name: string; bets: number[]; sides: BaccaratSide[] } };
export type BaccaratDeal = { id: string; balance: number; side: BaccaratSide; hand: BaccaratHand; bet: number; win: number };

export type HiloGuess = "HIGHER" | "LOWER" | "SKIP";
export type HiloRound = {
  bet: number;
  phase: "PLAY" | "WON" | "LOST";
  steps: Array<{ card: PlayingCard; guess: HiloGuess | null; correct: boolean | null }>;
  multiplier: number;
  canCashOut: boolean;
  cashOutNow: number;
  higher: { chance: number; multiplier: number };
  lower: { chance: number; multiplier: number };
  payout: number;
};
export type HiloRecord = { game: "hilo"; phase: "WON" | "LOST"; steps: HiloRound["steps"]; payout: number };
export type HiloState = HouseBasics<HiloRecord> & { round: HiloRound | null; game: { name: string; bets: number[]; maxWin: number } };
export type HiloMove = { round: HiloRound; balance: number };

export type TowerLevel = "EASY" | "MEDIUM" | "HARD" | "EXPERT";
export type TowerRound = {
  bet: number;
  level: TowerLevel;
  phase: "PLAY" | "WON" | "LOST";
  picks: number[];
  traps: number[][] | null;
  floors: number;
  multiplier: number;
  nextMultiplier: number | null;
  cashOutNow: number;
  payout: number;
};
export type TowerState = HouseBasics<TowerRound> & {
  round: TowerRound | null;
  game: { name: string; bets: number[]; floors: number; levels: TowerLevel[]; shapes: Record<TowerLevel, { doors: number; traps: number }>; ladders: Record<TowerLevel, number[]>; maxWin: number };
};
export type TowerMove = { round: TowerRound; balance: number };

export type CrashRound = { bet: number; phase: "PLAY" | "WON" | "LOST"; startedAt: string; serverNow: string; auto: number | null; multiplier: number; crash: number | null; at: number | null; payout: number };
export type CrashRecord = { game: "crash"; phase: "WON" | "LOST"; crash: number; at: number | null; auto: number | null; payout: number };
export type CrashState = HouseBasics<CrashRecord> & { round: CrashRound | null; game: { name: string; bets: number[]; growth: number; minAuto: number; maxMultiplier: number } };
export type CrashMove = { round: CrashRound; balance: number };
