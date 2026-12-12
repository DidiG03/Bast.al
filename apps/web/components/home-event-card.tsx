"use client";

import { useAuth } from "@clerk/nextjs";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import type { OddsEvent, OddsSelection, Sport } from "../lib/api";
import { serverNow } from "../lib/clock";
import { clockTitle, liveClock } from "../lib/live";
import { matchHeld } from "../lib/live-push";
import { pickLabel } from "../lib/picks";
import { MAX_SLIP, addToSlip, readSlip } from "../lib/slip";
import { dayKey, isDaysFromToday } from "../lib/time";
import { useI18n } from "./i18n-provider";
import { SportIcon } from "./sport-icon";
import { TeamCrest } from "./team-crest";
import { useToast } from "./toaster";

const MATCH_TIME: Intl.DateTimeFormatOptions = { hour: "2-digit", minute: "2-digit" };

function dayLabel(iso: string, t: (text: string) => string): string {
  if (isDaysFromToday(iso, 0)) return t("Today");
  if (isDaysFromToday(iso, 1)) return t("Tomorrow");
  const [year, month, day] = dayKey(iso).split("-");
  return `${day}/${month}/${year}`;
}

function shortPick(selection: OddsSelection, i18n: { t: (text: string, vars?: Record<string, string | number>) => string; ts: (text: string | null | undefined) => string }): string {
  if (selection.key === "home") return "1";
  if (selection.key === "draw") return "X";
  if (selection.key === "away") return "2";
  return pickLabel(selection.name, i18n);
}

/** A home match: the teams open the board, and the main prices go straight onto the slip. */
export function HomeEventCard({ event, sport, showSport }: { event: OddsEvent; sport: Sport; showSport: boolean }) {
  const { t, ts, date, tl } = useI18n();
  const { userId } = useAuth();
  const router = useRouter();
  const toast = useToast();
  const [picked, setPicked] = useState<Set<string>>(new Set());
  // Open the match markets page directly (same as Bast → Tregjet), not the list stop with ?match=.
  const href = `/dashboard/bet?${sport === "football" ? "" : `sport=${sport}&`}event=${encodeURIComponent(event.id)}`;
  const playing = event.status === "LIVE";
  const scored = event.homeScore !== null && event.awayScore !== null && (playing || event.status === "COMPLETED");
  /** A score a faster source has and our feed hasn't confirmed: shown, marked pending. */
  const pending = playing && event.pendingScore ? event.pendingScore : null;
  const market = event.markets[0];
  const selections = market && market.selections.length > 0 && market.selections.length <= 3 ? market.selections : [];

  useEffect(() => {
    if (!userId) return;
    setPicked(new Set(readSlip(userId).map((item) => item.selectionId)));
  }, [userId]);

  // The home page is drawn on the server and can sit open a while: a match that kicked off meanwhile (closed to
  // pre-match bets, and not on the live list yet) leaves the cards rather than leading to "isn't open any more".
  const [kickedOff, setKickedOff] = useState(false);
  useEffect(() => {
    if (playing) return;
    const check = () => setKickedOff(Date.parse(event.startsAt) <= serverNow());
    check();
    const timer = window.setInterval(check, 15_000);
    return () => window.clearInterval(timer);
  }, [event.startsAt, playing]);
  // Only football takes bets once it starts: another sport's match in play has nothing to open.
  if (kickedOff || (!playing && !event.bettable) || (playing && sport !== "football")) return null;

  function choose(selection: OddsSelection) {
    if (!market) return;
    if (!userId) {
      router.push(href);
      return;
    }
    const result = addToSlip(userId, {
      selectionId: selection.id,
      eventId: event.id,
      eventName: event.name,
      startsAt: event.startsAt,
      market: market.name,
      name: selection.name,
      odds: selection.price,
      live: event.live ?? playing,
      sp: selection.sp,
    });
    if (result === "full") {
      toast.error(t("A slip holds up to {max} bets.", { max: MAX_SLIP }));
      return;
    }
    setPicked((current) => new Set(current).add(selection.id));
    router.push(href);
  }

  const homeName = event.homeTeam ?? event.name;
  const shownHome = pending ? pending.home : event.homeScore;
  const shownAway = pending ? pending.away : event.awayScore;
  const pendingTitle = pending ? t("Score not confirmed yet") : undefined;

  return (
    <article className={`player-top-event${event.awayTeam ? " is-vs" : ""}${playing ? " is-live" : ""}`}>
      <Link href={href} className="player-top-event-body">
        <div className="player-top-event-head">
          {event.leagueLogo ? <img className="league-crest" src={event.leagueLogo} alt="" /> : null}
          {event.countryFlag ? <img className="country-flag" src={event.countryFlag} alt={event.country ?? ""} /> : null}
          <span className="player-top-event-league">
            {showSport ? <SportIcon sport={sport} /> : null}
            {tl(event.league)}
          </span>
        </div>
        {event.awayTeam ? (
          // Two teams: crests facing each other, the time over "VS" (or the score) between them.
          <div className="player-top-vs">
            <span className="player-top-vs-side">
              <TeamCrest name={homeName} logo={event.homeLogo} />
              <span className="player-top-vs-name">{homeName}</span>
            </span>
            <span className="player-top-vs-mid">
              <span className={`player-top-when${playing ? " is-live" : ""}`}>
                {playing ? <span className="live-dot" aria-hidden="true" /> : null}
                {playing ? (
                  <span title={clockTitle(event, t)}>{liveClock(event, t)}</span>
                ) : (
                  <time dateTime={event.startsAt}>
                    {dayLabel(event.startsAt, t)}
                    <span>{date(event.startsAt, MATCH_TIME)}</span>
                  </time>
                )}
              </span>
              {scored ? (
                <strong className={`player-top-vs-score${pending ? " is-pending" : ""}`} title={pendingTitle}>
                  {shownHome}
                  <span aria-hidden="true">–</span>
                  {shownAway}
                </strong>
              ) : (
                <strong className="player-top-vs-label">VS</strong>
              )}
              {scored && event.shootout ? <small className="player-top-shootout">{t("({home}–{away} pen)", { home: event.shootout.home, away: event.shootout.away })}</small> : null}
            </span>
            <span className="player-top-vs-side">
              <TeamCrest name={event.awayTeam} logo={event.awayLogo} />
              <span className="player-top-vs-name">{event.awayTeam}</span>
            </span>
          </div>
        ) : (
          <div className="player-top-event-main">
            <div className={`player-top-when${playing ? " is-live" : ""}`}>
              {playing ? <span className="live-dot" aria-hidden="true" /> : null}
              {playing ? (
                <span title={clockTitle(event, t)}>{liveClock(event, t)}</span>
              ) : (
                <time dateTime={event.startsAt}>
                  {dayLabel(event.startsAt, t)}
                  <span>{date(event.startsAt, MATCH_TIME)}</span>
                </time>
              )}
            </div>
            <div className="player-top-sides">
              <span className="player-top-side">
                <TeamCrest name={homeName} logo={event.homeLogo} />
                <span>{homeName}</span>
                {scored ? <strong className={`player-top-score${pending ? " is-pending" : ""}`} title={pendingTitle}>{shownHome}</strong> : null}
              </span>
            </div>
          </div>
        )}
      </Link>
      {selections.length > 0 ? (
        <div className={`player-top-prices has-${selections.length}`}>
          {selections.map((selection) => {
            const off = !event.bettable || (event.live && matchHeld(event, serverNow())) || Boolean(market?.suspended || selection.suspended) || selection.price <= 1;
            const label = shortPick(selection, { t, ts });
            return (
              <button
                key={selection.id}
                type="button"
                className={`player-top-pick${picked.has(selection.id) ? " is-selected" : ""}${off ? " is-locked" : ""}`}
                // A paused price says so when tapped rather than doing nothing.
                aria-disabled={off}
                onClick={() => (off ? toast.info(t("Paused for a moment: this price returns when the bookmaker reopens it.")) : choose(selection))}
                aria-label={t(off ? "{pick}, {market}, {match}, suspended" : "{pick} at {odds}, {market}, {match}", {
                  pick: label,
                  odds: selection.price.toFixed(2),
                  market: ts(market?.name),
                  match: event.name,
                })}
              >
                <span className="odds-selection-name">{label}</span>
                {/* Paused: a lock in place of the price, never the old price greyed out. */}
                <span>
                  {off ? (
                    <svg className="odds-lock" viewBox="0 0 24 24" aria-hidden="true">
                      <path d="M7 11V8a5 5 0 0 1 10 0v3M6 11h12v9H6z" />
                    </svg>
                  ) : selection.price <= 1 ? (
                    "–"
                  ) : (
                    selection.price.toFixed(2)
                  )}
                </span>
              </button>
            );
          })}
          {event.awayTeam ? (
            <Link href={href} className="player-top-more" aria-label={t("More markets")}>
              <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="m9 6 6 6-6 6" />
              </svg>
            </Link>
          ) : null}
        </div>
      ) : null}
    </article>
  );
}
