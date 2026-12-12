"use client";

import { useAuth, useSession } from "@clerk/nextjs";
import { usePathname, useRouter } from "next/navigation";
import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { freshToken, liveToken, TOKEN_ASK_MS, within, type NotificationItem } from "../lib/api";
import type { LiveDelta } from "../lib/live-push";

/** Mirrors the API's RealtimeEvent, plus `resync` which fires after a dropped stream comes back. */
export type RealtimeEvent =
  | { type: "notification.created"; notification: NotificationItem }
  | { type: "notifications.changed" }
  | { type: "balance.changed"; balance: number; balanceLimit: number }
  | { type: "bets.changed" }
  /** Live prices were just saved. The bet board refetches; this does not re-render the dashboard. */
  | { type: "odds.changed" }
  /** Live prices for this Player's team, only what changed (see lib/live-push.ts). */
  | { type: "odds.live"; at: string; events: LiveDelta[] }
  | { type: "resync" };

type Listener = (event: RealtimeEvent) => void;

const RealtimeContext = createContext<Set<Listener> | null>(null);
/**
 * Whether the live stream is open: true once it said "ready", false after it failed, went silent or the device went
 * offline, until it's back. Null before the first connection (and outside the provider). The API's timed close and the
 * immediate reconnect after it don't count as down.
 */
const ConnectionContext = createContext<boolean | null>(null);

const MAX_BACKOFF_MS = 30_000;
/**
 * The API sends a ping every 15 s. A stream silent for longer than this has died on the way (a phone changing
 * networks, an HTTP/2 connection the browser gave up on) without saying so: it's dropped and opened again at once.
 */
const STALL_MS = 25_000;
/** A tab hidden this long closes its stream; it reopens (and refetches) when shown again. */
const HIDDEN_CLOSE_MS = 60_000;

/**
 * Holds one live stream per tab for the signed-in account and hands its
 * events to `useRealtime` subscribers. Pages still load their data on mount,
 * so if the stream can't connect everything keeps working as before; it just
 * isn't live. The stream reconnects on its own. The API does not replay
 * events sent while no stream was open, so every reconnect, including the
 * API's timed close, tells subscribers to refetch.
 */
export function RealtimeProvider({ children }: { children: ReactNode }) {
  const { getToken } = useAuth();
  const { session } = useSession();
  const sessionRef = useRef(session);
  sessionRef.current = session;
  const listenersRef = useRef(new Set<Listener>());
  const [connected, setConnected] = useState<boolean | null>(null);

  useEffect(() => {
    const listeners = listenersRef.current;
    const emit = (event: RealtimeEvent) =>
      listeners.forEach((listener) => listener(event));
    let stopped = false;
    let controller: AbortController | undefined;
    let retryTimer: number | undefined;
    let failures = 0;
    let connectedBefore = false;

    async function connect() {
      window.clearTimeout(retryTimer);
      controller?.abort();
      const mine = new AbortController();
      controller = mine;
      let stalled = false;
      let heard = Date.now();
      const watchdog = window.setInterval(() => {
        if (Date.now() - heard < STALL_MS) return;
        stalled = true;
        mine.abort();
      }, 5_000);
      try {
        // A token with only a few seconds left would be refused by the time the stream opens: a fresh one then.
        // Each ask is bounded (TOKEN_ASK_MS): a Clerk request that hangs left the stream closed for ~45 s, so the match
        // clock froze and a goal's pause never reached the page. Past it, the stream is tried again shortly.
        const token = await liveToken(await within(getToken(), TOKEN_ASK_MS, null));
        if (stopped || controller !== mine) return;
        if (!token) throw new Error("no session");
        let response = await fetch("/api/backend/realtime/stream", {
          headers: { Accept: "text/event-stream", Authorization: `Bearer ${token}` },
          cache: "no-store",
          signal: mine.signal,
        });
        // Refused for the token all the same (it ran out on the way): once more at once with a fresh one, rather than backing off.
        if (response.status === 401) {
          const fresh = await freshToken();
          if (stopped || controller !== mine) return;
          if (fresh) {
            response = await fetch("/api/backend/realtime/stream", {
              headers: { Accept: "text/event-stream", Authorization: `Bearer ${fresh}` },
              cache: "no-store",
              signal: mine.signal,
            });
          }
        }
        if (!response.ok || !response.body)
          throw new Error(`stream unavailable (${response.status})`);
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        while (!stopped) {
          const chunk = await reader.read();
          if (chunk.done) break;
          heard = Date.now();
          buffer += decoder
            .decode(chunk.value, { stream: true })
            .replace(/\r\n?/g, "\n");
          const frames = buffer.split("\n\n");
          buffer = frames.pop() ?? "";
          for (const frame of frames) {
            const { type, data } = parseFrame(frame);
            if (type === "ready") {
              failures = 0;
              setConnected(true);
              if (connectedBefore) emit({ type: "resync" });
              connectedBefore = true;
            } else if (type && type !== "ping" && data) {
              try {
                emit(JSON.parse(data) as RealtimeEvent);
              } catch {
                // Ignore a malformed frame rather than dropping the stream.
              }
            }
          }
        }
      } catch {
        // Aborted because a newer connect took over: that one carries on, so this one schedules nothing.
        // Retrying here too would abort the new stream, whose retry would abort the next, for ever.
        // A stream the watchdog dropped for going silent is the exception: it's opened again below.
        if (mine.signal.aborted && !stalled) {
          window.clearInterval(watchdog);
          return;
        }
        if (!stalled) failures += 1;
        // Failed or went silent: down until a stream says "ready" again (a clean timed close isn't this).
        if (!stopped) setConnected(false);
      }
      window.clearInterval(watchdog);
      if (stopped || controller !== mine) return;
      // The API closes each stream on a timer (50s unless REALTIME_STREAM_MS is
      // raised). A clean end reconnects at once and still refetches, because
      // anything published in the gap is not replayed; errors back off.
      const delay =
        failures === 0
          ? 0
          : Math.min(MAX_BACKOFF_MS, 1_000 * 2 ** (failures - 1));
      retryTimer = window.setTimeout(connect, delay + Math.random() * 500);
    }

    const reconnectNow = () => {
      failures = 0;
      connect();
    };
    // A tab left in the background closes its stream after a while (the browser otherwise logs the stale HTTP/2 stream as
    // ERR_HTTP2_PING_FAILED), and opens it again, with a refetch, when it's back.
    let hiddenTimer: number | undefined;
    let parked = false;
    const onVisible = () => {
      window.clearTimeout(hiddenTimer);
      if (document.visibilityState === "hidden") {
        hiddenTimer = window.setTimeout(() => {
          parked = true;
          window.clearTimeout(retryTimer);
          const current = controller;
          controller = undefined;
          current?.abort();
        }, HIDDEN_CLOSE_MS);
        return;
      }
      if (parked || failures > 0) {
        parked = false;
        // Back after a long while: the sign-in session is refreshed first (a long-hidden tab's can lapse), then the stream
        // reopens with a fresh token. A failure here only means the stream's own retries carry on.
        void Promise.resolve(sessionRef.current?.touch())
          .catch(() => undefined)
          .then(() => getToken({ skipCache: true }).catch(() => null))
          .finally(reconnectNow);
      }
    };
    const onOffline = () => setConnected(false);
    window.addEventListener("online", reconnectNow);
    window.addEventListener("offline", onOffline);
    document.addEventListener("visibilitychange", onVisible);
    connect();

    return () => {
      stopped = true;
      window.clearTimeout(retryTimer);
      window.clearTimeout(hiddenTimer);
      controller?.abort();
      window.removeEventListener("online", reconnectNow);
      window.removeEventListener("offline", onOffline);
      document.removeEventListener("visibilitychange", onVisible);
    };
    // getToken is stable for the Clerk session; one stream per mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <RealtimeContext.Provider value={listenersRef.current}>
      <ConnectionContext.Provider value={connected}>{children}</ConnectionContext.Provider>
    </RealtimeContext.Provider>
  );
}

/** Whether the live stream is open (see ConnectionContext): null before the first connection or outside the provider. */
export function useLiveConnection(): boolean | null {
  return useContext(ConnectionContext);
}

/** Calls `handler` for every live event. Safe outside the provider (it just never fires). */
export function useRealtime(handler: Listener) {
  const listeners = useContext(RealtimeContext);
  const handlerRef = useRef(handler);
  handlerRef.current = handler;

  useEffect(() => {
    if (!listeners) return;
    const listener: Listener = (event) => handlerRef.current(event);
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }, [listeners]);
}

/** Re-renders the server-rendered parts of the dashboard when this account's balance or bets change. */
export function RealtimeRefresh() {
  const router = useRouter();
  const pathname = usePathname();
  const timer = useRef<number | undefined>(undefined);
  /** A balance change skipped while in the casino, refreshed on the way out. */
  const owed = useRef(false);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const inCasino = pathname.startsWith("/dashboard/casino");
  useEffect(() => {
    if (inCasino || !owed.current) return;
    owed.current = false;
    router.refresh();
  }, [inCasino, router]);
  useRealtime((event) => {
    // A live-price tick is for the bet board's own refresh. Re-rendering the whole dashboard on each one would stutter every page.
    if (event.type !== "balance.changed" && event.type !== "bets.changed" && event.type !== "resync") return;
    // Every spin changes the balance. The games and the balance chip follow it live, and a whole
    // server render of the dashboard each time would stutter the reels, so in the casino it waits.
    // So does a resync (the live stream reconnects about once a minute) and a sports bet's change:
    // nothing in a game needs them, and the refresh runs on the way out.
    if (inCasino) {
      owed.current = true;
      return;
    }
    // Coalesce a burst of events into one refresh.
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => router.refresh(), 250);
  });
  return null;
}

function parseFrame(frame: string) {
  let type: string | null = null;
  const data: string[] = [];
  for (const line of frame.split("\n")) {
    if (line.startsWith("event:")) type = line.slice(6).trim();
    else if (line.startsWith("data:"))
      data.push(line.slice(5).replace(/^ /, ""));
  }
  return {
    type: type ?? (data.length ? "message" : null),
    data: data.join("\n"),
  };
}
