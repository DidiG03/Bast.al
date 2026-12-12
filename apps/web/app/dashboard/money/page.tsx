"use client";

import { useAuth } from "@clerk/nextjs";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { HelpTip } from "../../../components/help-tip";
import { useI18n } from "../../../components/i18n-provider";
import { LoadingSpinner, PageLoading } from "../../../components/loading-spinner";
import { useRealtime } from "../../../components/realtime-provider";
import { useToast } from "../../../components/toaster";
import { TopUpRequestButton } from "../../../components/top-up-request";
import { apiFetch, type BalanceEntry, type MeResponse } from "../../../lib/api";
import { formatMoney, formatStake } from "../../../lib/format";

const PAGE = 30;
type Filter = "all" | "topups" | "bets" | "casino";
type Direction = "all" | "in" | "out";
type Range = "all" | "today" | "week" | "month30" | "thisMonth" | "custom";
type Summary = { count: number; in: number; out: number; net: number };
/** Where the hide-balance choice is kept on this device. */
const HIDE_BALANCE_KEY = "shtatat.money.hideBalance";

/** "23,590.73 ALL" split for the card: the whole lek big, the cents and currency small. */
function moneyParts(value: number): { whole: string; cents: string; currency: string } {
  const text = formatMoney(value);
  const match = /^(-?[\d,]+)(\.\d+)? (.+)$/.exec(text);
  return match ? { whole: match[1], cents: match[2] ?? "", currency: match[3] } : { whole: text, cents: "", currency: "" };
}

/** How long the search waits after the last key before it asks. */
const SEARCH_WAIT_MS = 350;

/** "2026-10-31": a day on Albanian time, the calendar the history and its days follow; `back` days earlier. */
function tiraneDay(back = 0): string {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Tirane", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  const [year, month, day] = parts.split("-").map(Number);
  const at = new Date(Date.UTC(year, month - 1, day - back));
  return at.toISOString().slice(0, 10);
}

/** The From and To days of a quick range. */
function rangeDays(range: Range): { from: string; to: string } {
  if (range === "today") return { from: tiraneDay(), to: tiraneDay() };
  if (range === "week") return { from: tiraneDay(6), to: tiraneDay() };
  if (range === "month30") return { from: tiraneDay(29), to: tiraneDay() };
  if (range === "thisMonth") return { from: `${tiraneDay().slice(0, 8)}01`, to: tiraneDay() };
  return { from: "", to: "" };
}
/** A day's casino line: `{game}_{playerId}_{day}`. Scratch's buy and result lines are already one card each. */
const CASINO_DAY = /^(casino|book|blackjack|roulette|mines|penalty|plinko|dice|keno|coinflip|scratch|crash|baccarat|hilo|wheel|tower|candy|reef|eclipse|quarry|deep|clov|vault)_.+_\d{4}-\d{2}-\d{2}$/;

type CasinoRound = { id: string; at: string; stake: number; win: number; label: string };

const DAY: Intl.DateTimeFormatOptions = { weekday: "long", day: "numeric", month: "long", year: "numeric" };
const TIME: Intl.DateTimeFormatOptions = { hour: "2-digit", minute: "2-digit" };

/** A Player's money, move by move: top-ups from their Manager or Owner, bets placed, and what came back. */
export default function MoneyPage() {
  const { getToken } = useAuth();
  const router = useRouter();
  const { t, tn, ts, date } = useI18n();
  const toast = useToast();
  const [me, setMe] = useState<MeResponse | null>(null);
  const [entries, setEntries] = useState<BalanceEntry[] | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [filter, setFilter] = useState<Filter>("all");
  const [direction, setDirection] = useState<Direction>("all");
  const [range, setRange] = useState<Range>("all");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [search, setSearch] = useState("");
  /** The search as asked: it follows the box a moment after the last key. */
  const [query, setQuery] = useState("");
  const [summary, setSummary] = useState<Summary | null>(null);
  const [filtering, setFiltering] = useState(false);
  /** Money in minus money out over the last 7 days, for the card's badge. */
  const [week, setWeek] = useState<Summary | null>(null);
  const [hidden, setHidden] = useState(false);
  const history = useRef<HTMLElement>(null);
  useEffect(() => {
    try {
      setHidden(window.localStorage.getItem(HIDE_BALANCE_KEY) === "1");
    } catch {
      // Storage can be blocked; the balance just shows.
    }
  }, []);
  function toggleHidden() {
    setHidden((was) => {
      try {
        window.localStorage.setItem(HIDE_BALANCE_KEY, was ? "0" : "1");
      } catch {
        // Not kept, but still hidden for this visit.
      }
      return !was;
    });
  }
  useEffect(() => {
    const timer = window.setTimeout(() => setQuery(search.trim()), SEARCH_WAIT_MS);
    return () => window.clearTimeout(timer);
  }, [search]);
  const filtered = filter !== "all" || direction !== "all" || Boolean(from) || Boolean(to) || Boolean(query);
  /** The filters as the API takes them, on the history and on its summary. */
  const params = useCallback(() => {
    const out = new URLSearchParams();
    if (filter !== "all") out.set("kind", filter);
    if (direction !== "all") out.set("direction", direction);
    if (from) out.set("from", from);
    if (to) out.set("to", to);
    if (query) out.set("q", query);
    return out;
  }, [filter, direction, from, to, query]);

  const load = useCallback(async () => {
    const token = await getToken();
    if (!token) return;
    const profile = await apiFetch<MeResponse>("/users/me", token);
    if (profile.role !== "PLAYER") {
      router.replace("/dashboard");
      return;
    }
    const query = params();
    const lastWeek = new URLSearchParams({ from: tiraneDay(6), to: tiraneDay() });
    const [page, totals, weekTotals] = await Promise.all([
      apiFetch<BalanceEntry[]>(`/users/${profile.id}/balance/ledger?limit=${PAGE}${query.size > 0 ? `&${query}` : ""}`, token),
      query.size > 0 ? apiFetch<Summary>(`/users/${profile.id}/balance/ledger/summary?${query}`, token) : Promise.resolve(null),
      // The badge is a nice-to-have: the page still loads without it.
      apiFetch<Summary>(`/users/${profile.id}/balance/ledger/summary?${lastWeek}`, token).catch(() => null),
    ]);
    setMe(profile);
    setEntries(page);
    setSummary(totals);
    setWeek(weekTotals);
    setHasMore(page.length === PAGE);
  }, [getToken, router, params]);

  useEffect(() => {
    setFiltering(true);
    load()
      .catch((err) => toast.error(err instanceof Error ? err.message : t("Couldn't load your money history")))
      .finally(() => setFiltering(false));
  }, [load, toast, t]);

  function chooseRange(next: Range) {
    setRange(next);
    if (next === "custom") return;
    const days = rangeDays(next);
    setFrom(days.from);
    setTo(days.to);
  }

  function clearFilters() {
    setFilter("all");
    setDirection("all");
    setRange("all");
    setFrom("");
    setTo("");
    setSearch("");
    setQuery("");
  }

  useRealtime((event) => {
    if (event.type === "balance.changed" || event.type === "resync") void load().catch(() => undefined);
  });

  async function loadMore() {
    const last = entries?.[entries.length - 1];
    const token = await getToken();
    if (!last || !me || !token) return;
    setLoadingMore(true);
    try {
      const query = params();
      query.set("before", last.createdAt);
      const page = await apiFetch<BalanceEntry[]>(`/users/${me.id}/balance/ledger?limit=${PAGE}&${query}`, token);
      setEntries((list) => [...(list ?? []), ...page]);
      setHasMore(page.length === PAGE);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t("Couldn't load more"));
    } finally {
      setLoadingMore(false);
    }
  }

  if (!me || !entries) return <PageLoading label="Loading your money" />;

  // The API filters (so "Show more" stays inside the filter); every line it sends is shown.
  const shown = entries;
  const days: Array<[string, BalanceEntry[]]> = [];
  for (const entry of shown) {
    const label = date(entry.createdAt, DAY);
    const last = days[days.length - 1];
    if (last && last[0] === label) last[1].push(entry);
    else days.push([label, [entry]]);
  }

  return (
    <div className="stack money-page">
      <WalletCard
        heading={
          <div className="wallet-card-heading">
            <h1>{t("My money")}</h1>
            <p>{t("Every time money came into your balance or went out of it.")}</p>
          </div>
        }
        balance={Number(me.balance)}
        week={week}
        hidden={hidden}
        onToggleHidden={toggleHidden}
        canTopUp={Boolean(me.parent)}
        casinoOpen={Boolean(me.casinoOpen)}
        onHistory={() => history.current?.scrollIntoView({ behavior: "smooth", block: "start" })}
      />

      <section className="card stack money-history" ref={history}>
        <div className="tree-header">
          <span>
            {t("History")}
            <HelpTip text="Green is money that came in: top-ups from your Manager or Owner, and wins. Stakes on your bets are in plain text. Red is money lost or taken back: a day's casino loss, or money your Manager or Owner took back. The newest is at the top." />
          </span>
        </div>
        <div className="bet-chips money-kind-tabs" role="group" aria-label={t("Show")}>
          {(
            [
              ["all", t("All")],
              ["topups", t("Top-ups")],
              ["bets", t("Bets")],
              ["casino", t("Casino")],
            ] as Array<[Filter, string]>
          ).map(([key, label]) => (
            <button key={key} type="button" className={`bet-chip${filter === key ? " is-active" : ""}`} onClick={() => setFilter(key)} aria-pressed={filter === key}>
              {label}
            </button>
          ))}
        </div>

        {/* Search and days: words from a line (a match, a game, a reference, who sent it) or an amount, over any days. */}
        <div className="money-filters">
          <label className="money-search">
            <span className="sr-only">{t("Search your history")}</span>
            <input
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder={t("Search: a match, a game, a reference or an amount")}
              maxLength={100}
            />
          </label>
          <select className="money-direction" value={direction} onChange={(event) => setDirection(event.target.value as Direction)} aria-label={t("Money in or out")}>
            <option value="all">{t("In and out")}</option>
            <option value="in">{t("Money in")}</option>
            <option value="out">{t("Money out")}</option>
          </select>
          <div className="money-dates">
            <label>
              <span className="muted">{t("From")}</span>
              <input
                type="date"
                value={from}
                max={to || tiraneDay()}
                onChange={(event) => {
                  setRange("custom");
                  setFrom(event.target.value);
                }}
              />
            </label>
            <label>
              <span className="muted">{t("To")}</span>
              <input
                type="date"
                value={to}
                min={from || undefined}
                max={tiraneDay()}
                onChange={(event) => {
                  setRange("custom");
                  setTo(event.target.value);
                }}
              />
            </label>
          </div>
        </div>

        <div className="bet-chips money-ranges" role="group" aria-label={t("Days")}>
          {(
            [
              ["all", t("All time")],
              ["today", t("Today")],
              ["week", t("Last 7 days")],
              ["month30", t("Last 30 days")],
              ["thisMonth", t("This month")],
            ] as Array<[Range, string]>
          ).map(([key, label]) => (
            <button key={key} type="button" className={`bet-chip${range === key ? " is-active" : ""}`} onClick={() => chooseRange(key)} aria-pressed={range === key}>
              {label}
            </button>
          ))}
        </div>

        {filtered ? (
          <div className="money-summary" role="status">
            {summary ? (
              <span>
                {tn(summary.count, "{count} line", "{count} lines")}
                {" · "}
                {t("In")} <strong className="money-amount is-in">+{formatMoney(summary.in)}</strong>
                {" · "}
                {t("Out")} <strong className="money-amount is-out">−{formatMoney(summary.out)}</strong>
                {" · "}
                {t("Net")} <strong className={`money-amount${summary.net >= 0 ? " is-in" : " is-out"}`}>{summary.net >= 0 ? "+" : "−"}{formatMoney(Math.abs(summary.net))}</strong>
              </span>
            ) : (
              <span className="muted">{t("Counting…")}</span>
            )}
            <button type="button" className="text-button" onClick={clearFilters}>
              {t("Clear filters")}
            </button>
          </div>
        ) : null}
        {filtering ? <LoadingSpinner label="Searching" size="small" /> : null}

        {days.length === 0 ? (
          <p className="muted" style={{ margin: 0 }}>
            {filtered ? t("Nothing matches these filters.") : t("Nothing yet. When your Manager or Owner gives you money, it shows here.")}
          </p>
        ) : (
          days.map(([label, list]) => (
            <div key={label} className="money-day">
              <h3 className="money-day-label">{label}</h3>
              <ul className="money-list">
                {list.map((entry) => {
                  const { icon, title } = describe(entry, t);
                  const pending = entry.status === "PENDING";
                  const rejected = entry.status === "REJECTED";
                  const tone = entry.amount >= 0 ? " is-in" : entry.type === "BET_STAKE" ? " is-stake" : " is-out";
                  return (
                    <li key={entry.id} className={`money-row${pending || rejected ? " is-waiting" : ""}`}>
                      <span className={`money-icon${tone}`} aria-hidden="true">
                        <WalletIcon name={icon} />
                      </span>
                      <span className="money-row-text">
                        <strong>{title}</strong>
                        <span className="muted">{ts(ledgerText(entry.reason))}{entry.betId ? ` · ${t("Ref {id}", { id: entry.betId.slice(-8) })}` : ""}</span>
                        {pending || rejected ? <span className="muted">{pending ? t("Waiting for approval") : t("Rejected, no money moved")}</span> : null}
                      </span>
                      <span className="money-row-side">
                        <strong className={`money-amount${pending || rejected ? " is-no-effect" : tone}`}>
                          {pending || rejected ? (
                            <s>
                              {entry.amount >= 0 ? "+" : "−"}
                              {formatMoney(Math.abs(entry.amount))}
                            </s>
                          ) : (
                            <>
                              {entry.amount >= 0 ? "+" : "−"}
                              {formatMoney(Math.abs(entry.amount))}
                            </>
                          )}
                        </strong>
                        <time className="money-time" dateTime={entry.createdAt}>
                          {date(entry.createdAt, TIME)}
                        </time>
                      </span>
                      {entry.type === "CASINO" && CASINO_DAY.test(entry.id) ? <CasinoRounds userId={me.id} lineId={entry.id} lineAmount={entry.amount} /> : null}
                    </li>
                  );
                })}
              </ul>
            </div>
          ))
        )}

        {hasMore ? (
          <button type="button" className="secondary" onClick={loadMore} disabled={loadingMore} style={{ justifySelf: "center" }}>
            {loadingMore ? <LoadingSpinner label="Loading more" size="small" /> : t("Show more")}
          </button>
        ) : null}
      </section>
    </div>
  );
}

/** The stake and the result of every round inside one casino day's line. */
function CasinoRounds({ userId, lineId, lineAmount }: { userId: string; lineId: string; lineAmount: number }) {
  const { getToken } = useAuth();
  const { t, ts, date } = useI18n();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [rounds, setRounds] = useState<CasinoRound[] | null>(null);
  const [more, setMore] = useState(false);

  async function toggle() {
    const next = !open;
    setOpen(next);
    if (!next || rounds) return;
    try {
      const token = await getToken();
      if (!token) return;
      const page = await apiFetch<{ rounds: CasinoRound[]; more: boolean }>(`/users/${userId}/balance/ledger/rounds?line=${encodeURIComponent(lineId)}`, token);
      setRounds(page.rounds);
      setMore(page.more);
    } catch (err) {
      toast.error(err instanceof Error ? ts(err.message) : t("Couldn't load these rounds"));
      setOpen(false);
    }
  }

  const net = (rounds ?? []).reduce((sum, round) => sum + round.win - round.stake, 0);
  const inPlay = rounds !== null && Math.round((lineAmount - net) * 100) !== 0;

  return (
    <>
      <button type="button" className="money-rounds-toggle" aria-expanded={open} onClick={() => void toggle()}>
        {open ? t("Hide the rounds") : t("Each round")}
      </button>
      {open && rounds ? (
        <ul className="money-rounds">
          {more ? <li className="muted">{t("Showing the latest {count} rounds.", { count: rounds.length })}</li> : null}
          {inPlay ? <li className="muted">{t("A round still in play is included in the total.")}</li> : null}
          {rounds.map((round) => (
            <li key={round.id} className="money-round">
              <span>
                <time dateTime={round.at}>{date(round.at, TIME)}</time> {t(round.label)}
              </span>
              <span className="money-amount is-stake">
                <small>{t("Stake")}</small> −{formatMoney(round.stake)}
              </span>
              <span className={`money-amount${round.win > 0 ? " is-in" : ""}`}>
                <small>{t("Result")}</small> +{formatMoney(round.win)}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
    </>
  );
}

/** A ledger line in today's words: voids recorded before they were called that said "Bet refunded: …". */
function ledgerText(reason: string): string {
  const old = /^Bet refunded: (.*)$/.exec(reason);
  return old ? `Bet voided: ${old[1]}. Stake returned` : reason;
}

type IconName = "eye" | "eye-off" | "topup" | "bet" | "casino" | "history" | "chevron" | "in" | "out" | "ticket" | "trophy" | "void" | "undo" | "edit";

function describe(entry: BalanceEntry, t: (text: string, vars?: Record<string, string | number>) => string): { icon: IconName; title: string } {
  const who = entry.counterparty ?? "";
  switch (entry.type) {
    case "DELEGATION":
      return entry.amount >= 0 ? { icon: "in", title: t("Top-up from {name}", { name: who }) } : { icon: "out", title: t("Sent to {name}", { name: who }) };
    case "RECLAIM":
      return entry.amount >= 0 ? { icon: "in", title: t("Returned by {name}", { name: who }) } : { icon: "out", title: t("Taken back by {name}", { name: who }) };
    case "BET_STAKE":
      return entry.amount >= 0 ? { icon: "undo", title: t("Bet money returned") } : { icon: "ticket", title: t("Bet placed") };
    case "BET_SETTLEMENT":
      // A void (refunded or winnings taken back) and a void undone have their own names; older voids said "refunded".
      if (/^Bet (voided|refunded):/.test(entry.reason)) return { icon: "void", title: t("Bet voided") };
      if (/^Bet reinstated:/.test(entry.reason)) return { icon: "undo", title: entry.amount < 0 ? t("Bet reinstated, stake taken back") : t("Bet reinstated") };
      return entry.amount >= 0 ? { icon: "trophy", title: t("Money from a bet") } : { icon: "undo", title: t("Bet corrected") };
    case "CASINO":
      return { icon: "casino", title: t(entry.reason.split(":")[0] || "Casino") };
    case "BET_REFUSED":
      // A live slip refused during its wait: no money moved; the line says why.
      return { icon: "void", title: t("Live bet refused, stake not taken") };
    default:
      return { icon: "edit", title: t("Correction") };
  }
}

/** The balance card: the balance, how it moved this week, and the four things a Player does with it. */
function WalletCard({
  heading,
  balance,
  week,
  hidden,
  onToggleHidden,
  canTopUp,
  casinoOpen,
  onHistory,
}: {
  heading: ReactNode;
  balance: number;
  week: Summary | null;
  hidden: boolean;
  onToggleHidden: () => void;
  canTopUp: boolean;
  casinoOpen: boolean;
  onHistory: () => void;
}) {
  const { t } = useI18n();
  const parts = moneyParts(balance);
  const net = week ? Number(week.net) : 0;
  // A percentage of what the balance was a week ago; an amount when it started at nothing.
  const start = balance - net;
  const change = !week ? null : start > 0 ? `${Math.round((Math.abs(net) / start) * 100)}%` : formatStake(Math.abs(net));
  const trend = net > 0 ? "up" : net < 0 ? "down" : "flat";

  return (
    <section className="wallet-card">
      {heading}
      <div className="wallet-card-inner" role="group" aria-label={t("Your balance")}>
        <span className="wallet-card-label">
          {t("Your balance")}
          <HelpTip text="The money you can bet with. Your Manager or Owner adds it. When you win, your winnings come back here." />
        </span>
        <div className="wallet-card-amount">
          <strong aria-live="polite">
            {hidden ? (
              <span aria-label={t("Balance hidden")}>••••••</span>
            ) : (
              <>
                {parts.whole}
                <small>
                  {parts.cents} {parts.currency}
                </small>
              </>
            )}
          </strong>
          <button type="button" className="wallet-card-eye" onClick={onToggleHidden} aria-pressed={hidden} aria-label={hidden ? t("Show balance") : t("Hide balance")}>
            <WalletIcon name={hidden ? "eye-off" : "eye"} />
          </button>
        </div>
        {change !== null && !hidden ? (
          <div className="wallet-card-trend">
            <span className={`wallet-card-badge is-${trend}`}>
              {trend === "up" ? "↑ " : trend === "down" ? "↓ " : ""}
              {change}
            </span>
            <span>{t("Last 7 days")}</span>
          </div>
        ) : null}
        <div className="wallet-card-actions">
          {canTopUp ? (
            <TopUpRequestButton className="wallet-card-action">
              <span className="wallet-card-icon" aria-hidden="true">
                <WalletIcon name="topup" />
              </span>
              <span>{t("Top up")}</span>
            </TopUpRequestButton>
          ) : null}
          <Link href="/dashboard/bet" className="wallet-card-action">
            <span className="wallet-card-icon" aria-hidden="true">
              <WalletIcon name="bet" />
            </span>
            <span>{t("Bet")}</span>
          </Link>
          {casinoOpen ? (
            <Link href="/dashboard/casino" className="wallet-card-action">
              <span className="wallet-card-icon" aria-hidden="true">
                <WalletIcon name="casino" />
              </span>
              <span>{t("Casino")}</span>
            </Link>
          ) : null}
          <button type="button" className="wallet-card-action" onClick={onHistory}>
            <span className="wallet-card-icon" aria-hidden="true">
              <WalletIcon name="history" />
            </span>
            <span>{t("History")}</span>
          </button>
        </div>
      </div>
      <button type="button" className="wallet-card-notch" onClick={onHistory} aria-label={t("Go to your history")}>
        {/* One smooth bump, the block's own colour, so the tab flows out of its edge. */}
        <svg className="wallet-card-notch-shape" viewBox="0 0 120 30" preserveAspectRatio="none" aria-hidden="true">
          <path d="M0 0H120C106 0 99 3 94 11C87 24 78 30 60 30C42 30 33 24 26 11C21 3 14 0 0 0Z" />
        </svg>
        <WalletIcon name="chevron" />
      </button>
    </section>
  );
}

/** The card's line icons, drawn in the text colour. */
function WalletIcon({ name }: { name: IconName }) {
  const paths: Record<IconName, ReactNode> = {
    eye: (
      <>
        <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z" />
        <circle cx="12" cy="12" r="3" />
      </>
    ),
    "eye-off": (
      <>
        <path d="M10.6 5.1A9.8 9.8 0 0 1 12 5c6.4 0 10 7 10 7a17 17 0 0 1-2.6 3.5M6.3 6.3C3.6 8 2 12 2 12s3.6 7 10 7a9.6 9.6 0 0 0 5.7-1.8" />
        <path d="M9.9 9.9a3 3 0 0 0 4.2 4.2M3 3l18 18" />
      </>
    ),
    topup: <path d="M17 7 7 17M7 9v8h8" />,
    bet: (
      <>
        <circle cx="12" cy="12" r="9" />
        <path d="m12 7 4 3-1.5 4.5h-5L8 10l4-3ZM12 3v4M21 10.5 16 10M18 19l-3.5-4.5M6 19l3.5-4.5M3 10.5 8 10" />
      </>
    ),
    casino: (
      <>
        <rect x="4" y="4" width="16" height="16" rx="3" />
        <circle cx="9" cy="9" r="1.2" />
        <circle cx="15" cy="15" r="1.2" />
        <circle cx="15" cy="9" r="1.2" />
        <circle cx="9" cy="15" r="1.2" />
      </>
    ),
    history: (
      <>
        <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
        <path d="M3 3v5h5M12 7v5l3 2" />
      </>
    ),
    chevron: <path d="m6 9 6 6 6-6" />,
    in: <path d="M17 7 7 17M7 9v8h8" />,
    out: <path d="M7 17 17 7M9 7h8v8" />,
    ticket: (
      <>
        <path d="M4 7a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v2.5a2.5 2.5 0 0 0 0 5V17a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-2.5a2.5 2.5 0 0 0 0-5Z" />
        <path d="M14 5v2M14 11v2M14 17v2" />
      </>
    ),
    trophy: (
      <>
        <path d="M8 4h8v5a4 4 0 0 1-8 0Z" />
        <path d="M8 6H5a3 3 0 0 0 3 4M16 6h3a3 3 0 0 1-3 4M12 13v4M8.5 20h7M10 17h4" />
      </>
    ),
    void: (
      <>
        <circle cx="12" cy="12" r="8" />
        <path d="m6.5 6.5 11 11" />
      </>
    ),
    undo: <path d="M9 14 4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3" />,
    edit: <path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16Z M13.5 6.5l4 4" />,
  };
  return (
    <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      {paths[name]}
    </svg>
  );
}
