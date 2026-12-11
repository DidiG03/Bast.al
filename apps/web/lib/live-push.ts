import type { OddsEvent } from "./api";
import type { SlipItem } from "./slip";
import { rowWord } from "./live-rules.mjs";

/**
 * What changed on one live match, as the API pushes it to a Player's team
 * (`odds.live`): the header when the score, minute or pause changed, and
 * [id, suspended, stale, our pause reason or null, the reason of a pause of ours that just ended while the bookmaker
 * still holds the market, or null] / [id, price, suspended] for markets and prices that moved.
 */
export type LiveDelta = {
  id: string;
  header?: Pick<OddsEvent, "status" | "live" | "elapsed" | "elapsedAt" | "period" | "homeScore" | "awayScore" | "pendingScore" | "shootout" | "bettable" | "livePause" | "allMarketsSuspended" | "marketPause">;
  markets?: Array<[string, boolean, boolean, string | null, (string | null)?]>;
  prices?: Array<[string, number, boolean]>;
};

/** The deltas of one push, by match. */
export function byMatch(deltas: LiveDelta[]): Map<string, LiveDelta> {
  return new Map(deltas.map((delta) => [delta.id, delta]));
}

/**
 * One match with a push applied. The same object comes back when nothing in
 * it changed, so the match cards that didn't move don't redraw.
 */
export function applyDelta(event: OddsEvent, delta: LiveDelta | undefined): OddsEvent {
  if (!delta) return event;
  const markets = new Map((delta.markets ?? []).map(([id, suspended, stale, paused, after]) => [id, { suspended, stale: stale ?? false, paused: paused ?? null, after: after ?? null }]));
  const prices = new Map((delta.prices ?? []).map(([id, price, suspended]) => [id, { price, suspended }]));
  let changed = false;
  const nextMarkets = event.markets.map((market) => {
    const state = markets.get(market.id);
    const suspended = state?.suspended;
    let marketChanged = state !== undefined && (state.suspended !== (market.suspended ?? false) || state.stale !== (market.stale ?? false));
    const selections = market.selections.map((selection) => {
      const quote = prices.get(selection.id);
      if (!quote || (quote.price === selection.price && quote.suspended === (selection.suspended ?? false))) return selection;
      marketChanged = true;
      return { ...selection, price: quote.price, suspended: quote.suspended };
    });
    // "Paused" only while our pause is on this market. A poll that drops the reason while the match pause is still running does not flip the row to "Suspended".
    const headerPause = delta.header && "marketPause" in delta.header ? delta.header.marketPause : event.marketPause;
    const pauseRunning = Boolean(headerPause && Date.parse(headerPause.until) > Date.now());
    let paused = state ? (rowWord(state.paused, state.suspended, state.stale) === "paused" ? state.paused : null) : market.paused;
    if (state && !state.paused && state.suspended && pauseRunning && market.paused) paused = market.paused;
    const after = state ? (paused || !state.suspended ? null : state.after) : market.after ?? null;
    if (!marketChanged && paused === market.paused && after === (market.after ?? null)) return market;
    changed = true;
    return { ...market, ...(state !== undefined ? { suspended, stale: state.stale } : {}), paused, after, selections };
  });
  if (!changed && !delta.header) return event;
  return { ...event, ...(delta.header ?? {}), markets: changed ? nextMarkets : event.markets };
}

/**
 * A list with a push applied, and whether the push named a match that's
 * live but not on the list (it just kicked off): then the list is fetched.
 */
export function applyToList(list: OddsEvent[], deltas: Map<string, LiveDelta>): { list: OddsEvent[]; missing: boolean } {
  let changed = false;
  const next = list.map((event) => {
    const updated = applyDelta(event, deltas.get(event.id));
    if (updated !== event) changed = true;
    return updated;
  });
  const listed = new Set(list.map((event) => event.id));
  const missing = Array.from(deltas.values()).some((delta) => !listed.has(delta.id) && delta.header?.live === true);
  return { list: changed ? next : list, missing };
}

/** Whether a push priced something an opened match doesn't have yet (a market that just appeared): then it's fetched again. */
export function hasUnknownSelections(event: OddsEvent, delta: LiveDelta | undefined): boolean {
  if (!delta?.prices) return false;
  const known = new Set(event.markets.flatMap((market) => market.selections.map((selection) => selection.id)));
  return delta.prices.some(([id]) => !known.has(id));
}

/** What a match's own state says about taking bets: the fields of OddsEvent the slip and the board read. */
export type MatchHold = Partial<Pick<OddsEvent, "bettable" | "livePause" | "pendingScore" | "allMarketsSuspended" | "marketPause" | "live">>;

/** Pause reasons that hold the whole match, not just the markets named. */
const MATCH_WIDE_PAUSES = new Set(["goal", "red", "var", "penalty"]);

/**
 * Whether a live match isn't taking bets on anything right now: paused or closed (by us, the feed or the bookmaker),
 * a score our feed hasn't confirmed yet, every market off the board, or a goal (red card, VAR check) pause that's still
 * running. `now` is the server's clock.
 */
export function matchHeld(state: MatchHold | undefined, now: number = Date.now()): boolean {
  if (!state) return false;
  if (state.bettable === false || state.livePause || state.pendingScore || state.allMarketsSuspended) return true;
  const pause = state.marketPause;
  return Boolean(pause && MATCH_WIDE_PAUSES.has(pause.reason) && Date.parse(pause.until) > now);
}

/** Whether one market of a live match is named in its running pause. */
export function marketInPause(state: MatchHold | undefined, marketId: string | undefined, now: number = Date.now()): boolean {
  const pause = state?.marketPause;
  if (!pause || !marketId || Date.parse(pause.until) <= now) return false;
  return Boolean(pause.ids?.includes(marketId));
}

/**
 * The slip with every pick on a held match (matchHeld) paused, waiting for new prices. The same array comes back when
 * nothing changed. Run whenever the list or an opened match is updated, so a pick on the slip can never stay open at a
 * pre-goal price while its match shows "Score not confirmed yet · Paused".
 */
export function holdSlip(items: SlipItem[], stateOf: (eventId: string) => MatchHold | undefined, now: number = Date.now()): SlipItem[] {
  let changed = false;
  const next = items.map((item) => {
    if (item.closed || item.sp || !item.live) return item;
    const state = stateOf(item.eventId);
    if (!matchHeld(state, now) && !marketInPause(state, item.marketId, now)) return item;
    if (item.paused && item.awaitingPrice) return item;
    changed = true;
    return { ...item, paused: true, awaitingPrice: true };
  });
  return changed ? next : items;
}

/**
 * The slip with a push applied: a live pick takes its new price (keeping
 * the one it was added at, to show the move) and pauses while its match or
 * outcome isn't taking bets. `stateNow` is the match's state from the list
 * when the push didn't say. `recheck` is set when the push
 * alone can't tell whether a pick is open (its match finished, or reopened
 * without a word on that pick): then the slip asks the API.
 *
 * A pick held by its match (a goal, a score not yet confirmed, a pause) waits for a price sent after the hold: it
 * never reopens at the price it had before, only once the feed has priced it again. A changed price then shows
 * against the old one, struck through, and the slip asks the Player to accept it before placing.
 */
export function applyToSlip(items: SlipItem[], deltas: Map<string, LiveDelta>, stateNow: (eventId: string) => MatchHold | undefined, now: number = Date.now()): { items: SlipItem[]; recheck: boolean } {
  const prices = new Map<string, { price: number; suspended: boolean }>();
  // A market taken off the board (paused after a corner, say) holds its picks even when their prices didn't move.
  const markets = new Map<string, boolean>();
  for (const delta of Array.from(deltas.values())) {
    for (const [id, price, suspended] of delta.prices ?? []) prices.set(id, { price, suspended });
    for (const [id, suspended] of delta.markets ?? []) markets.set(id, suspended);
  }
  let changed = false;
  let recheck = false;
  const next = items.map((item) => {
    const delta = deltas.get(item.eventId);
    if (!delta || item.sp || item.closed) return item;
    if (delta.header && !delta.header.live) {
      recheck = true;
      return item;
    }
    const quote = prices.get(item.selectionId);
    let updated = item;
    if (quote && quote.price !== item.odds) {
      const previous = item.previousOdds ?? item.odds;
      updated = { ...updated, odds: quote.price, previousOdds: previous === quote.price ? undefined : previous, live: true };
    }
    const state: MatchHold | undefined = delta.header ? { ...stateNow(item.eventId), ...delta.header } : stateNow(item.eventId);
    const marketHeld = item.marketId ? markets.get(item.marketId) : undefined;
    const held = matchHeld(state, now) || marketInPause(state, item.marketId, now) || marketHeld === true;
    let paused = item.paused;
    let awaitingPrice = item.awaitingPrice;
    if (held) {
      paused = true;
      awaitingPrice = true;
    } else {
      const bettable = state?.bettable;
      if (quote && bettable === true) paused = quote.suspended;
      // The match reopened, or its state isn't on the list, with no word on this pick: ask.
      else if (delta.header || (quote && bettable === undefined)) recheck = true;
      // Its market came back with no word on the pick's price: ask.
      if (marketHeld === false && paused && !quote) recheck = true;
      // Held before: open again only on a price sent now, after the hold, never on the one from before it.
      if (awaitingPrice) {
        if (quote && !quote.suspended && bettable !== false) awaitingPrice = false;
        else paused = true;
      }
    }
    // Still paused: the slip asks why and until when (and whether another line took its place).
    if (paused) recheck = true;
    if (paused !== item.paused || awaitingPrice !== item.awaitingPrice)
      updated = { ...updated, paused, awaitingPrice: awaitingPrice || undefined, ...(paused ? {} : { pause: null, replacement: null }) };
    if (updated !== item) changed = true;
    return updated;
  });
  return { items: changed ? next : items, recheck };
}
