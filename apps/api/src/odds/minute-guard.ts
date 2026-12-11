import type { FetchJson } from "./api-football";

/**
 * API-Football limits requests a minute as well as a day. A burst of
 * background work (the full sync of every league's fixtures and odds, right
 * after a restart above all) used to take the whole minute, so the live
 * prices and scores were refused with HTTP 429 for up to a minute and goals
 * reached us that much later. Background requests now wait while less than
 * BULK_MINUTE_RESERVE of the minute is left; live requests never wait.
 */
export const BULK_MINUTE_RESERVE = Number(process.env.API_FOOTBALL_BULK_MINUTE_RESERVE) > 0 ? Number(process.env.API_FOOTBALL_BULK_MINUTE_RESERVE) : 0.35;
/** How often a waiting background request looks again, and how long it waits before going one at a time on stale figures. */
export const BULK_WAIT_STEP_MS = 2_000;
export const BULK_WAIT_MAX_MS = 60_000;

/** The requests a goal can come in on: live prices, the live scores list, and fixtures by id (a live match's timeline). */
export function isLiveRequest(path: string, params: Record<string, unknown>): boolean {
  if (path === "/odds/live") return true;
  return path === "/fixtures" && ("live" in params || "ids" in params || "id" in params);
}

export type MinuteState = {
  /** Requests left this minute, from the last answer's rate-limit headers; null when unknown. */
  left: () => number | null;
  limit: () => number | null;
};

/**
 * `fetchJson` with background requests held back while the minute is nearly
 * used up (see BULK_MINUTE_RESERVE). An answer's "left" doesn't count the
 * requests still on their way (a sync sends many at once), so those are
 * taken off it here: going by the answers alone let a burst through.
 */
export function withMinuteGuard(fetchJson: FetchJson, minute: MinuteState, sleep: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms))): FetchJson {
  let inFlight = 0;
  return async (path, params) => {
    if (!isLiveRequest(path, params)) {
      for (let waited = 0; ; waited += BULK_WAIT_STEP_MS) {
        const left = minute.left();
        const limit = minute.limit();
        if (left === null || limit === null || left - inFlight - 1 >= Math.ceil(limit * BULK_MINUTE_RESERVE)) break;
        // With no answers coming in (nothing live being read), the figures go stale: after a while one request at a
        // time goes, to get fresh ones, never the whole queue at once.
        if (waited >= BULK_WAIT_MAX_MS && inFlight === 0) break;
        await sleep(BULK_WAIT_STEP_MS);
      }
    }
    inFlight++;
    try {
      return await fetchJson(path, params);
    } finally {
      inFlight--;
    }
  };
}
