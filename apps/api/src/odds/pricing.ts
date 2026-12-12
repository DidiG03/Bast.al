import { liveCutoffReached, marketInPhase } from "./extra-time";
import { liveScoreBlocked } from "./live-score-guard";
import { EVENT_HITS, fallbackMs, marketGroup, pauseDeadline, type LivePause, type MarketPauseReason } from "./live-guard";

const envMs = (name: string, fallback: number) => (process.env[name] !== undefined && process.env[name] !== "" && Number(process.env[name]) >= 0 ? Number(process.env[name]) : fallback);

/** Lowest and highest price anyone can set or be shown. */
export const MIN_ODDS = 1.01;
export const MAX_ODDS = 1000;
/** Largest total margin (Super Admin's base plus an Owner's) in percent. */
export const MAX_MARGIN = 50;
/**
 * How far above the feed price an Owner's own price can go, in percent:
 * room for a promotion, but a typo (150 for 1.50) or a price made up to pay
 * someone out is refused.
 */
export const MAX_ABOVE_FEED = 10;

/** The highest price an Owner can give a selection: MAX_ABOVE_FEED above its feed price, rounded down to the cent. */
export function priceCeiling(feedOdds: number): number {
  const ceiling = Math.floor(feedOdds * (1 + MAX_ABOVE_FEED / 100) * 100 + 1e-6) / 100;
  return Math.min(MAX_ODDS, Math.max(MIN_ODDS, ceiling));
}

/**
 * The margin a team's prices run at: Super Admin's base plus the Owner's own,
 * never below 0, so no team is ever priced above the feed.
 */
export function teamMargin(baseMargin: number, ownerMargin: number): number {
  return Math.min(MAX_MARGIN, Math.max(0, baseMargin + ownerMargin));
}

/**
 * Takes a margin off a feed price: 2.00 at 5% becomes 1.90. Rounded down to
 * the cent so a margin never pays out more than intended, and kept within
 * MIN_ODDS..MAX_ODDS.
 */
export function applyMargin(feedOdds: number, marginPercent: number): number {
  // The small epsilon stops 1.9 * 100 = 189.99999... rounding down to 1.89.
  const price = Math.floor(feedOdds * (1 - marginPercent / 100) * 100 + 1e-6) / 100;
  return Math.min(MAX_ODDS, Math.max(MIN_ODDS, price));
}

/**
 * What a team sees for one selection: the Owner's own price if set,
 * otherwise the feed less the team margin. An Owner's price never goes above
 * priceCeiling, even when the feed price drops after it was set.
 */
export function teamPrice(input: { feedOdds: number; baseMargin: number; ownerMargin: number; override?: number | null }): number {
  if (input.override !== undefined && input.override !== null) return Math.min(input.override, priceCeiling(input.feedOdds));
  return applyMargin(input.feedOdds, teamMargin(input.baseMargin, input.ownerMargin));
}

/** The range of an Owner's percentage on one match's odds (OddsEventAdjustment). */
export const MAX_EVENT_ADJUST = 50;

/**
 * An Owner's percentage on a match applied to a price: 2.00 at +5% is 2.10,
 * at -10% 1.80. Rounded down to the cent, never under MIN_ODDS, and never
 * over priceCeiling of the feed price it came from (`feedOdds`).
 */
export function adjustPrice(price: number, percent: number, feedOdds: number): number {
  if (!percent) return price;
  const moved = Math.floor(price * (1 + percent / 100) * 100 + 1e-6) / 100;
  return Math.max(MIN_ODDS, Math.min(moved, priceCeiling(feedOdds), MAX_ODDS));
}

/** Live bets pause when the feed hasn't sent in-play prices for this long. */
export const LIVE_ODDS_STALE_MS = Number(process.env.LIVE_ODDS_STALE_MS) || 90_000;

/** Greyhound races close for bets this long before their scheduled start. */
export const RACE_CLOSE_MS = 60_000;

type LiveEventState = {
  /** "greyhounds" closes RACE_CLOSE_MS before the start. */
  sport?: string;
  /** Bets close then, if it's before the start (an MMA card's first fight). */
  closesAt?: Date | null;
  status: string;
  startsAt: Date;
  suspended: boolean;
  hidden: boolean;
  liveStopped: boolean;
  liveOddsAt: Date | null;
  elapsed?: number | null;
  /** The feed's phase while live ("HT" at half-time). */
  period?: string | null;
  /** The score now, for the live markets it decides or skews (live-score-guard.ts). */
  homeScore?: number | null;
  awayScore?: number | null;
  /** A goal on the match reached the site too long after it went in (Event.liveSlowFeed): no more live bets on it. */
  liveSlowFeed?: boolean;
  /** Its competition's feed is too slow for live betting (OddsService.liveLimits): pre-match only. */
  liveSlowCompetition?: boolean;
  /** A score the feed's own timeline (or fixture) has that its prices don't yet (Event.liveScoreAhead). */
  liveScoreAhead?: string | null;
};

/** A market's live state: the feed's suspension, a pause after something in the match, and when the feed last priced it. */
type LiveMarketState = { key?: string; liveSuspended: boolean; livePausedAt?: Date | null; livePausedUntil?: Date | null; livePauseReason?: string | null; liveQuotedAt?: Date | null };

/**
 * A market the feed hasn't priced for this long during play is taken off
 * the live board (shown under "Not available during play") rather than
 * left there suspended. LIVE_MARKET_STALE_MS=0 turns it off.
 */
export const LIVE_MARKET_STALE_MS = envMs("LIVE_MARKET_STALE_MS", 5 * 60_000);

/** Why a live market is paused right now (a goal, a card…: odds/live-guard.ts eventPause), or null. */
export function marketPause(market: LiveMarketState, now: Date = new Date()): string | null {
  // The fallback after the pause started is a hard stop, even if a later reading pushed livePausedUntil past it.
  const end = pauseDeadline({ pausedAt: market.livePausedAt, until: market.livePausedUntil, reason: market.livePauseReason }, now);
  return end === null ? null : market.livePauseReason ?? "goal";
}

/** How long after our pause on a market ends its reason is still given while the bookmaker holds the market (pauseJustEnded). */
export const AFTER_PAUSE_MS = envMs("LIVE_AFTER_PAUSE_MS", 120_000);

/**
 * What a live market's pause was for when that pause ended in the last
 * AFTER_PAUSE_MS, or null: the bookmaker still holding Total corners a
 * minute after our corner pause is the corner's repricing, and the Player is
 * told so ("Waiting for new prices after the corner") rather than the generic
 * "on hold". Words only: whether the market takes bets doesn't change.
 */
export function pauseJustEnded(market: LiveMarketState, now: Date = new Date()): string | null {
  const reason = market.livePauseReason;
  if (!reason || !market.livePausedAt || !market.livePausedUntil || marketPause(market, now) !== null) return null;
  const capped = reason in EVENT_HITS ? market.livePausedAt.getTime() + fallbackMs(reason as MarketPauseReason) : Infinity;
  const ended = Math.min(market.livePausedUntil.getTime(), capped);
  const since = now.getTime() - ended;
  return since >= 0 && since <= AFTER_PAUSE_MS ? reason : null;
}

/** An over/under line market's family ("corners_" for "corners_10_5"), or null for any other market. */
const lineFamilyOf = (key: string | undefined) => (key ? /^(.*_)\d+_5$/.exec(key)?.[1] ?? null : null);

/**
 * A line the feed has moved on from: it's held by the bookmaker while
 * another line of the same market is on the board and not paused (Total
 * corners 8.5 once 10.5 is offered after the corners went past it). Its own
 * pause never ends on fresh prices, since none come, so it isn't counted as
 * holding the market: the banner and the board go by the lines still offered.
 */
export function movedOnLine(
  market: { key?: string; liveSuspended?: boolean },
  others: Array<{ key?: string; liveSuspended?: boolean; livePausedAt?: Date | null; livePausedUntil?: Date | null; livePauseReason?: string | null }>,
  now: Date = new Date(),
): boolean {
  const family = lineFamilyOf(market.key);
  if (!family || !market.liveSuspended) return false;
  return others.some(
    (other) =>
      other.key !== market.key &&
      lineFamilyOf(other.key) === family &&
      other.liveSuspended === false &&
      pauseDeadline({ pausedAt: other.livePausedAt, until: other.livePausedUntil, reason: other.livePauseReason }, now) === null,
  );
}

/**
 * Corners and cards the feed isn't pricing during play (no live price at
 * all). They're left off the live match (OddsService) rather than sitting
 * as a dead Suspended row.
 */
export function liveSideUnpriced(key: string | undefined, hasLivePrice: boolean): boolean {
  if (hasLivePrice || !key) return false;
  const group = marketGroup(key);
  return group === "corners" || group === "cards";
}

/**
 * Whether a live market is one the feed isn't pricing during play: no open
 * (not suspended) reading of it for LIVE_MARKET_STALE_MS. One with no open
 * reading at all is counted from kick-off when it was never priced live
 * (`everPriced` false), or when the bookmaker has it suspended: a market
 * kept suspended from kick-off on (corners often are) leaves the board after
 * that long instead of staying Suspended all match. Not while the match is
 * at a break, when the bookmaker may take everything down for a while.
 */
export function marketStale(event: { status: string; startsAt: Date; period?: string | null }, market: LiveMarketState, now: Date = new Date(), everPriced = true): boolean {
  if (event.status !== "LIVE" || LIVE_MARKET_STALE_MS <= 0 || ["HT", "BT", "P"].includes(event.period ?? "")) return false;
  // Not read with the market (undefined): unknown, so not stale.
  if (market.liveQuotedAt === undefined) return false;
  const since = market.liveQuotedAt ?? (!everPriced || market.liveSuspended ? event.startsAt : null);
  return since !== null && now.getTime() - since.getTime() > LIVE_MARKET_STALE_MS;
}

/**
 * Why a whole live match isn't taking bets right now, or null if it is (or
 * isn't live). In order: its competition's feed is too slow for live
 * betting, the bookmaker blocked it (or a goal reached the site too late),
 * the last minutes, or prices that stopped arriving. A goal, a card or the
 * bookmaker reopening it pauses single markets instead (marketPause).
 */
export function livePause(event: LiveEventState, now: Date = new Date()): LivePause | null {
  if (event.status !== "LIVE") return null;
  if (event.liveSlowCompetition) return "competition";
  // The bookmaker blocking the match, or not having priced it in the opening minutes. Not "a moment".
  if (event.liveStopped) return "bookmaker";
  // Closed for the rest of the match (a goal reached us too late, or the sources kept disagreeing): not a pause.
  if (event.liveSlowFeed) return "slow";
  // The score shown is older than the one the feed has confirmed elsewhere: no bets until its prices carry it,
  // however long the pause before it lasted (prices still for the old score must never take a bet).
  if (scoreBehind(event)) return "score";
  // Minute 89 in the 90 minutes, near the end of extra time, and the whole shootout (extra-time.ts).
  if (liveCutoffReached(event.elapsed, event.period)) return "late";
  if (event.liveOddsAt === null) {
    const sinceKick = now.getTime() - event.startsAt.getTime();
    if (sinceKick < 3 * 60_000 || (event.elapsed ?? 99) <= 2) return "bookmaker";
    return "feed";
  }
  if (now.getTime() - event.liveOddsAt.getTime() > LIVE_ODDS_STALE_MS) return "feed";
  return null;
}

/** The confirmed score (Event.liveScoreAhead) has more goals than the score on the board. */
export function scoreBehind(event: Pick<LiveEventState, "liveScoreAhead" | "homeScore" | "awayScore">): boolean {
  const ahead = event.liveScoreAhead ? /^(\d+):(\d+)$/.exec(event.liveScoreAhead) : null;
  if (!ahead) return false;
  return Number(ahead[1]) + Number(ahead[2]) > (event.homeScore ?? 0) + (event.awayScore ?? 0);
}

/**
 * Whether a match takes bets right now: before kick-off, or while live with
 * fresh in-play prices and nothing pausing it (see livePause). LIVE_BETTING=off
 * turns in-play betting off everywhere.
 */
export function eventOpen(event: LiveEventState, now: Date = new Date()): boolean {
  if (event.suspended || event.hidden) return false;
  if (event.status === "UPCOMING") {
    const closes = Math.min(event.startsAt.getTime() - (event.sport === "greyhounds" ? RACE_CLOSE_MS : 0), event.closesAt?.getTime() ?? Infinity);
    return closes > now.getTime();
  }
  if (event.status !== "LIVE" || process.env.LIVE_BETTING === "off") return false;
  return livePause(event, now) === null;
}

/**
 * A selection's price for a team and whether it can be bet on. While a match is
 * live the price is the in-play feed price less the team margin: an Owner's
 * fixed pre-match price would go stale the moment a goal goes in.
 */
export function selectionQuote(input: {
  event: LiveEventState;
  market: LiveMarketState;
  /** `withdrawn`: the feed stopped pricing this outcome before kick-off (see Selection.withdrawn). */
  /** `liveHeld`: during play, the bookmaker has this one outcome off the board (Selection.liveHeld). */
  selection: { feedOdds: number; liveOdds: number | null; result: string | null; withdrawn?: boolean; liveHeld?: boolean };
  baseMargin: number;
  ownerMargin: number;
  override: number | null;
  /** The Owner's percentage on this match (OddsEventAdjustment), 0 for none. A fixed price (override) wins over it. */
  adjust?: number;
  now?: Date;
}): { price: number; bettable: boolean; live: boolean; suspended: boolean } {
  const live = input.event.status === "LIVE";
  // A greyhound race has no price before the off: its bets are paid at the starting price (price 0 means "SP").
  if (input.event.sport === "greyhounds") {
    const withdrawn = input.selection.withdrawn === true;
    return { price: 0, bettable: eventOpen(input.event, input.now) && input.selection.result === null && !withdrawn, live: false, suspended: withdrawn };
  }
  const open = eventOpen(input.event, input.now) && input.selection.result === null;
  if (!live) {
    const team = teamPrice({ feedOdds: input.selection.feedOdds, baseMargin: input.baseMargin, ownerMargin: input.ownerMargin, override: input.override });
    const price = input.override === null || input.override === undefined ? adjustPrice(team, input.adjust ?? 0, input.selection.feedOdds) : team;
    const withdrawn = input.selection.withdrawn === true;
    return { price, bettable: open && !withdrawn, live, suspended: withdrawn };
  }
  // Paused after a goal or a card, or not priced during play for a while: off the board too.
  // In extra time only its own markets take bets; the 90-minute ones are decided (extra-time.ts).
  const football = (input.event.sport ?? "football") === "football" && input.market.key !== undefined;
  const outOfPhase = football && !marketInPhase(input.market.key!, input.event.period);
  // Decided by the goals already in, or priced for the rest of the match while we settle on all of it (live-score-guard.ts).
  const scoreBlocked = football && liveScoreBlocked(input.market.key!, { home: input.event.homeScore, away: input.event.awayScore }, input.event.period);
  const suspended = outOfPhase || scoreBlocked || input.market.liveSuspended || input.selection.liveOdds === null || input.selection.liveHeld === true || marketPause(input.market, input.now) !== null || marketStale(input.event, input.market, input.now, input.selection.liveOdds !== null);
  const feed = input.selection.liveOdds ?? input.selection.feedOdds;
  const price = adjustPrice(applyMargin(feed, teamMargin(input.baseMargin, input.ownerMargin)), input.adjust ?? 0, feed);
  return { price, bettable: open && !suspended, live, suspended };
}

/** What's paused on a live match, for its banner: the latest event's reason, how many markets, which, and when they're back. */
export type MarketPauseSummary = {
  reason: string;
  count: number;
  /** The paused markets' names, in board order (the banner shows the first few, the rest on a tap). */
  markets: string[];
  /** Every market paused now, whatever paused it, for locking exactly those on the board. */
  ids: string[];
  /** When the last of them reopens at the latest. */
  until: string;
  /** Fresh prices are in for all of them: `until` is when they reopen, not just the latest they might. */
  exact: boolean;
};

/**
 * `markets` are the match's paused markets (or all of them); `family`, when
 * given, the match's line markets as well, so a line the feed moved on from
 * (movedOnLine) can be told apart and left out.
 */
/**
 * Which pause a match's banner names when several are running, most serious first: the Player is told about the
 * penalty, not the corner taken a moment later (Academico Viseu v Arouca showed "Corner just taken" over the 1x2's
 * penalty pause).
 */
export const PAUSE_PRIORITY = ["withdrawn", "goal", "penalty", "var", "red", "ahead", "swing", "yellow", "corner", "reopen"] as const;

export function pauseSummary(
  markets: Array<{ id?: string; key?: string; name: string; sortOrder: number; liveSuspended?: boolean; livePausedAt?: Date | null; livePausedUntil?: Date | null; liveReopenFrom?: Date | null; livePauseReason?: string | null }>,
  now: Date = new Date(),
  family: Parameters<typeof movedOnLine>[1] = markets,
): MarketPauseSummary | null {
  const paused = markets
    .filter((market) => pauseDeadline({ pausedAt: market.livePausedAt, until: market.livePausedUntil, reason: market.livePauseReason }, now) !== null)
    .filter((market) => !movedOnLine(market, family, now))
    .sort((a, b) => a.sortOrder - b.sortOrder);
  if (paused.length === 0) return null;
  // The banner names the most serious pause (a penalty over a corner that came after it), the newest of equals, and the
  // markets that pause covers, so a corner doesn't list the goal markets still waiting.
  const rank = (market: (typeof paused)[number]) => PAUSE_PRIORITY.indexOf((market.livePauseReason ?? "goal") as (typeof PAUSE_PRIORITY)[number]);
  const latest = paused.reduce((top, market) => {
    const a = rank(market);
    const b = rank(top);
    const better = (a === -1 ? 99 : a) - (b === -1 ? 99 : b);
    return better < 0 || (better === 0 && (market.livePausedAt?.getTime() ?? 0) > (top.livePausedAt?.getTime() ?? 0)) ? market : top;
  });
  const covered = paused.filter((market) => market.livePauseReason === latest.livePauseReason);
  const until = Math.max(...covered.map((market) => pauseDeadline({ pausedAt: market.livePausedAt, until: market.livePausedUntil, reason: market.livePauseReason }, now)!));
  // The lines of one market are named once: "Total corners", not "Total corners 10.5, Total corners 11.5 and 2 more".
  const names = [...new Set(covered.map((market) => (market.key && /_\d+_5$/.test(market.key) ? market.name.replace(/\s+\d+(\.\d+)?$/, "") : market.name)))];
  return {
    reason: latest.livePauseReason ?? "goal",
    count: names.length,
    markets: names,
    ids: paused.flatMap((market) => (market.id ? [market.id] : [])),
    until: new Date(until).toISOString(),
    exact: covered.every((market) => market.liveReopenFrom != null && market.livePausedUntil!.getTime() <= market.liveReopenFrom.getTime()),
  };
}
