import { auth } from "@clerk/nextjs/server";
import Link from "next/link";
import { redirect } from "next/navigation";
import { HelpTip } from "../../components/help-tip";
import { HomeEventCard } from "../../components/home-event-card";
import { NamedIcon, type IconName } from "../../components/icons";
import { PlayerSportTabs, type SportTab } from "../../components/player-sport-tabs";
import { RefreshEvery } from "../../components/refresh-every";
import { ToastOnMount } from "../../components/toast-on-mount";
import {
  ActivityFeed,
  AttentionList,
  BarChart,
  Facts,
  KpiCard,
  Meter,
  Panel,
  type BarPoint,
} from "../../components/overview";
import {
  type CommissionDaily,
  type CommissionHistory,
  type ManagerCommissions,
  type MeResponse,
  type NotificationResponse,
  type OddsEvent,
  type MyBets,
  type PendingApproval,
  type RiskView,
  type SettlementEvent,
  type SlipInfo,
  type Sport,
  type SuperAdminCommissions,
  type TeamCommissions,
  type UserRow,
} from "../../lib/api";
import { getMe, serverApiFetch } from "../../lib/api-server";
import { formatMoney, formatSignedMoney } from "../../lib/format";
import { byImportance, importance } from "../../lib/importance";
import { getT } from "../../lib/i18n/server";
import { addDays, startOfDay, startOfMonth, startOfWeek } from "../../lib/time";

const MATCH_TIME: Intl.DateTimeFormatOptions = { hour: "2-digit", minute: "2-digit" };

const DAY_MS = 86_400_000;
const WEEKDAY: Intl.DateTimeFormatOptions = { weekday: "short" };
const SHORT_DATE: Intl.DateTimeFormatOptions = { day: "numeric", month: "long" };

type Period = { from: Date; to: Date };
/** What the Overview counts: this week (from Monday) or this month, on the Tirana calendar (`?period=month`). */
type View = "week" | "month";

/**
 * The period so far, and the same stretch of the one before for a fair
 * comparison part-way through: last week to the same moment, or last month
 * to the same day and time (or its last day, in a shorter month).
 */
function periods(now: Date, view: View = "week") {
  if (view === "month") {
    const monthStart = startOfMonth(now);
    const lastStart = startOfMonth(addDays(monthStart, -1));
    const into = now.getTime() - monthStart.getTime();
    return { thisWeek: { from: monthStart, to: now } as Period, lastWeek: { from: lastStart, to: new Date(Math.min(lastStart.getTime() + into, monthStart.getTime())) } as Period };
  }
  const weekStart = startOfWeek(now);
  const thisWeek: Period = { from: weekStart, to: now };
  const lastWeek: Period = { from: addDays(weekStart, -7), to: new Date(now.getTime() - 7 * DAY_MS) };
  return { thisWeek, lastWeek };
}

/** "vs last week" or "vs last month", for the cards' comparison. */
type I18n = Awaited<ReturnType<typeof getT>>;

function versus(view: View, t: I18n["t"]) {
  return view === "month" ? t("vs last month") : t("vs last week");
}

function query(period: Period, extra = "") {
  return `from=${encodeURIComponent(period.from.toISOString())}&to=${encodeURIComponent(period.to.toISOString())}${extra}`;
}

/** A period can be empty for a moment right after midnight; treat that as no data, not an error. */
async function optional<T>(request: Promise<T>): Promise<T | null> {
  return request.catch(() => null);
}

type Day = CommissionDaily["days"][number];

async function lastSevenDays(token: string): Promise<Day[]> {
  const response = await optional(serverApiFetch<CommissionDaily>("/commissions/daily?days=7", token));
  return response?.days ?? [];
}

function dayLabel(day: Day, index: number, days: Day[], { t, date }: I18n) {
  return index === days.length - 1 ? t("Today") : date(day.from, WEEKDAY);
}

async function PageHeader({ username, subtitle, now, view }: { username: string; subtitle: string; now: Date; view: View }) {
  const { t, date } = await getT();
  const start = view === "month" ? startOfMonth(now) : startOfWeek(now);
  const label = view === "month" ? t("This month") : t("This week");
  return (
    <div className="overview-header">
      <div>
        <h1>{t("Welcome back, {name}", { name: username })}</h1>
        <p>{subtitle}</p>
      </div>
      <div className="overview-period">
        <nav className="segmented overview-period-switch" aria-label={t("Period")}>
          <Link href="/dashboard" className={view === "week" ? "is-active" : ""} aria-current={view === "week" ? "page" : undefined}>
            {t("This week")}
          </Link>
          <Link href="/dashboard?period=month" className={view === "month" ? "is-active" : ""} aria-current={view === "month" ? "page" : undefined}>
            {t("This month")}
          </Link>
        </nav>
        <span className="period-chip">
          <NamedIcon name="calendar" className="period-chip-icon" />
          {start.getTime() === startOfDay(now).getTime()
            ? t("{period} · since {day}", { period: label, day: date(start, SHORT_DATE) })
            : t("{period} · {from} to {to}", { period: label, from: date(start, SHORT_DATE), to: date(now, SHORT_DATE) })}
        </span>
      </div>
    </div>
  );
}

/**
 * The everyday jobs as big buttons at the top of the Overview, so nobody
 * has to know which menu each one is under. A number shows when something
 * is waiting.
 */
async function QuickActions({ actions }: { actions: Array<{ href: string; label: string; icon: IconName; count?: number; primary?: boolean }> }) {
  const { t } = await getT();
  return (
    <nav className="quick-actions" aria-label={t("What do you want to do?")}>
      {actions.map((action) => (
        <Link key={action.href + action.label} href={action.href} className={`quick-action${action.primary ? " is-primary" : ""}`}>
          <span className="quick-action-icon" aria-hidden="true">
            <NamedIcon name={action.icon} className="quick-action-svg" />
          </span>
          <span className="quick-action-label">{action.label}</span>
          {action.count ? <span className="quick-action-count">{action.count}</span> : null}
        </Link>
      ))}
    </nav>
  );
}

async function StatusDot({ status }: { status: UserRow["status"] }) {
  const { t } = await getT();
  return (
    <span className={`status-tag${status === "SUSPENDED" ? " is-suspended" : ""}`}>
      <span aria-hidden="true" />
      {status === "SUSPENDED" ? t("Suspended") : t("Active")}
    </span>
  );
}

function signedTone(value: number) {
  return value < 0 ? "is-bad" : value > 0 ? "is-good" : "";
}

export default async function DashboardPage(props: { searchParams: Promise<{ period?: string }> }) {
  const searchParams = await props.searchParams;
  const { getToken } = await auth();
  const token = await getToken();
  if (!token) redirect("/sign-in");

  const me = await getMe(token);

  if (me.role === "PLAYER") {
    return <PlayerHome me={me} token={token} />;
  }

  const now = new Date();
  const view: View = searchParams?.period === "month" ? "month" : "week";
  if (me.role === "SUPER_ADMIN") return <SuperAdminOverview token={token} me={me} now={now} view={view} />;
  if (me.role === "OWNER") return <OwnerOverview token={token} me={me} now={now} view={view} />;
  return <ManagerOverview token={token} me={me} now={now} view={view} />;
}

async function notificationsFor(token: string) {
  const response = await optional(serverApiFetch<NotificationResponse>("/notifications", token));
  const items = response?.items ?? [];
  return {
    latest: items.filter((item) => !item.archivedAt).slice(0, 6),
    lowBalance: items.filter((item) => item.type === "LOW_BALANCE" && !item.readAt).length,
  };
}

async function SuperAdminOverview({ token, me, now, view }: { token: string; me: MeResponse; now: Date; view: View }) {
  const i18n = await getT();
  const { t, tn } = i18n;
  const { thisWeek, lastWeek } = periods(now, view);
  const [users, pending, notifications, settlementEvents, week, previous, days] = await Promise.all([
    serverApiFetch<UserRow[]>("/users", token),
    optional(serverApiFetch<PendingApproval[]>("/users/balance/pending", token)),
    notificationsFor(token),
    optional(serverApiFetch<SettlementEvent[]>("/bets/admin/events", token)),
    optional(serverApiFetch<SuperAdminCommissions>(`/commissions/owners?${query(thisWeek)}`, token)),
    optional(serverApiFetch<SuperAdminCommissions>(`/commissions/owners?${query(lastWeek)}`, token)),
    lastSevenDays(token),
  ]);

  const count = (role: UserRow["role"]) => users.filter((user) => user.role === role).length;
  const inCirculation = users.filter((user) => user.id !== me.id).reduce((total, user) => total + Number(user.balance), 0);
  const needsSettlement = (settlementEvents ?? []).filter((event) => event.needsAttention).length;
  const totals = week?.totals;
  const previousTotals = previous?.totals;
  const chart: BarPoint[] = days.map((day, index) => ({
    label: dayLabel(day, index, days, i18n),
    value: day.staked,
    current: index === days.length - 1,
    detail: t("{amount} staked", { amount: formatMoney(day.staked) }),
  }));
  const weekStaked = days.reduce((total, day) => total + day.staked, 0);

  return (
    <div className="overview">
      <PageHeader username={me.username} now={now} view={view} subtitle={view === "month" ? t("How the whole platform is doing this month, and what each Owner owes you.") : t("How the whole platform is doing this week, and what each Owner owes you.")} />
      <QuickActions
        actions={[
          { href: "/dashboard/people?add=owner", label: t("Add an owner"), icon: "userPlus", primary: true },
          { href: "/dashboard/finance", label: t("Approve transfers"), icon: "check", count: pending?.length ?? 0 },
          { href: "/dashboard/settlement", label: t("Check results"), icon: "settlement", count: needsSettlement },
          { href: "/dashboard/odds", label: t("Set prices"), icon: "odds" },
        ]}
      />

      <div className="overview-layout">
        <div className="overview-main">
          <div className="kpi-row">
            <KpiCard
              label={t("Turnover")} help="All the money Players staked in the period shown: on sports bets that are already finished, and on casino rounds. It shows how busy the site is, not how much you earned."
              icon="turnover"
              value={formatMoney(totals?.staked ?? 0)}
              spark={days.map((day) => day.staked)}
              delta={{ current: totals?.staked ?? 0, previous: previousTotals?.staked ?? 0, label: versus(view, t) }}
              hint={
                week?.results
                  ? t("Sports {sports} · Casino {casino}", { sports: formatMoney(week.results.sports.staked), casino: formatMoney(week.results.casino.staked) })
                  : tn(totals?.bets ?? 0, "{count} settled bet", "{count} settled bets")
              }
            />
            <KpiCard
              label={t("Profit, sports and casino")} help="What all the teams made in the period shown on sports bets and the casino together: the money Players lost, minus the money paid to Players who won. Red means Players won more than they lost."
              icon="profit"
              value={formatSignedMoney(totals?.net ?? 0)}
              tone={(totals?.net ?? 0) < 0 ? "bad" : undefined}
              spark={days.map((day) => day.net)}
              delta={{ current: totals?.net ?? 0, previous: previousTotals?.net ?? 0, label: versus(view, t) }}
              hint={
                week?.results
                  ? t("Sports {sports} · Casino {casino}", { sports: formatSignedMoney(week.results.sports.net), casino: formatSignedMoney(week.results.casino.net) })
                  : t("Stakes minus payouts, across every team")
              }
            />
            <KpiCard
              label={t("Owed to you")} help="Your share of every team's profit in the period shown. Each Owner pays you their rate (%) of what their team made. You collect it on the Commissions page."
              icon="wallet"
              value={formatSignedMoney(totals?.superAdminCut ?? 0)}
              tone={(totals?.superAdminCut ?? 0) < 0 ? "bad" : undefined}
              delta={{ current: totals?.superAdminCut ?? 0, previous: previousTotals?.superAdminCut ?? 0, label: versus(view, t) }}
              hint={t("Each Owner's rate on their team's profit")}
            />
          </div>

          <Panel title={t("Daily turnover")} help="One bar for each of the last 7 days. A taller bar means more money was bet that day. Put your mouse on a bar, or tap it, to see the exact amount." icon="chart" action={<Link href="/dashboard/reports" className="panel-link">{t("Reports")}</Link>}>
            <BarChart
              points={chart}
              summary={
                <>
                  <strong>{formatMoney(weekStaked)}</strong>
                  <span>{t("staked over the last 7 days")}</span>
                </>
              }
            />
          </Panel>
        </div>

        <aside className="overview-rail">
          <Panel title={t("Needs your attention")} help="Things waiting for you. A number means you have something to do: a big transfer to approve, a match with no final score, or a user almost out of money. Tap a line to go there." icon="inbox">
            <AttentionList
              items={[
                { label: t("Delegations to approve"), count: pending?.length ?? 0, href: "/dashboard/finance" },
                { label: t("Matches needing a result"), count: needsSettlement, href: "/dashboard/settlement" },
                { label: t("Low-balance alerts"), count: notifications.lowBalance, href: "/dashboard/people" },
              ]}
            />
          </Panel>
          <Panel title={t("Platform")} help="How many Owners, Managers and Players there are, and all the money sitting in their balances together." icon="users" action={<Link href="/dashboard/people" className="panel-link">{t("People")}</Link>}>
            <Facts
              rows={[
                { label: t("Owners"), value: count("OWNER") },
                { label: t("Managers"), value: count("MANAGER") },
                { label: t("Players"), value: count("PLAYER") },
                { label: t("Balance in circulation"), value: formatMoney(inCirculation) },
              ]}
            />
          </Panel>
          <Panel title={t("Latest updates")} help="Your newest notifications: money sent, approvals and alerts. The bell at the top of the page shows all of them." icon="bell" flush>
            <ActivityFeed items={notifications.latest} now={now} />
          </Panel>
        </aside>
      </div>

      <Panel title={view === "month" ? t("Owners this month") : t("Owners this week")} help="One line for each Owner: how much their team bet and made in the period shown, and how much they owe you. Status shows if you already collected it." icon="commissions" flush action={<Link href="/dashboard/commissions" className="panel-link">{t("Earnings")}</Link>}>
        {week && week.owners.length > 0 ? (
          <table className="data-table">
            <thead>
              <tr>
                <th scope="col">{t("Owner")}</th>
                <th scope="col" className="num">{t("Rate")}</th>
                <th scope="col" className="num">{t("Players")}</th>
                <th scope="col" className="num">{t("Turnover")}</th>
                <th scope="col" className="num">{t("Team profit")}</th>
                <th scope="col" className="num">{t("Owes you")}</th>
                <th scope="col">{t("Status")}</th>
              </tr>
            </thead>
            <tbody>
              {week.owners.map((owner) => (
                <tr key={owner.id}>
                  <th scope="row" data-label={t("Owner")}>
                    <Link href={`/dashboard/people/${owner.id}`} className="person">
                      <span className="person-avatar" aria-hidden="true">{owner.username.slice(0, 2).toUpperCase()}</span>
                      {owner.username}
                    </Link>
                  </th>
                  <td className="num" data-label={t("Rate")}>{owner.commissionRate}%</td>
                  <td className="num" data-label={t("Players")}>{owner.players}</td>
                  <td className="num" data-label={t("Turnover")}>{formatMoney(owner.staked)}</td>
                  <td className={`num ${signedTone(owner.net)}`} data-label={t("Team profit")}>{formatSignedMoney(owner.net)}</td>
                  <td className={`num strong${owner.superAdminCut < 0 ? " is-bad" : ""}`} data-label={t("Owes you")}>
                    {owner.superAdminCut < 0 ? t("You owe {amount}", { amount: formatMoney(-owner.superAdminCut) }) : formatMoney(owner.superAdminCut)}
                  </td>
                  <td data-label={t("Status")}><StatusDot status={owner.status} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="panel-empty">{t("No Owners yet. Add one from the People page.")}</p>
        )}
      </Panel>
    </div>
  );
}

async function OwnerOverview({ token, me, now, view }: { token: string; me: MeResponse; now: Date; view: View }) {
  const i18n = await getT();
  const { t, tn, ts } = i18n;
  const { thisWeek, lastWeek } = periods(now, view);
  const [users, pending, notifications, week, previous, days, risk] = await Promise.all([
    serverApiFetch<UserRow[]>("/users", token),
    optional(serverApiFetch<PendingApproval[]>("/users/balance/pending", token)),
    notificationsFor(token),
    optional(serverApiFetch<TeamCommissions>(`/commissions/team?${query(thisWeek)}`, token)),
    optional(serverApiFetch<TeamCommissions>(`/commissions/team?${query(lastWeek)}`, token)),
    lastSevenDays(token),
    optional(serverApiFetch<RiskView>("/risk", token)),
  ]);

  const managers = users.filter((user) => user.role === "MANAGER").length;
  const players = users.filter((user) => user.role === "PLAYER").length;
  const teamBalance = users.filter((user) => user.id !== me.id).reduce((total, user) => total + Number(user.balance), 0);
  const totals = week?.totals;
  const previousTotals = previous?.totals;
  const chart: BarPoint[] = days.map((day, index) => ({
    label: dayLabel(day, index, days, i18n),
    value: day.net,
    current: index === days.length - 1,
    detail: t("{amount} profit", { amount: formatSignedMoney(day.net) }),
  }));
  const weekNet = days.reduce((total, day) => total + day.net, 0);
  const riskiest = [...(risk?.events ?? [])].sort((a, b) => b.worst.payout - a.worst.payout).slice(0, 3);
  const directPlayers = week?.directPlayers ?? [];

  return (
    <div className="overview">
      <PageHeader username={me.username} now={now} view={view} subtitle={view === "month" ? t("Your team's results this month, what you owe, and where your risk sits.") : t("Your team's results this week, what you owe, and where your risk sits.")} />
      <QuickActions
        actions={[
          { href: "/dashboard/people?add=player", label: t("Add a player"), icon: "userPlus", primary: true },
          { href: "/dashboard/people?add=manager", label: t("Add a manager"), icon: "userPlus" },
          { href: "/dashboard/finance", label: t("Approve transfers"), icon: "check", count: pending?.length ?? 0 },
          { href: "/dashboard/settlement", label: t("See the bets"), icon: "settlement" },
        ]}
      />

      <div className="overview-layout">
        <div className="overview-main">
          <div className="kpi-row">
            <KpiCard
              label={t("Team profit, sports and casino")} help="What your whole team made in the period shown on sports bets and the casino together: the money your Players lost, minus the money paid to Players who won. Red means your Players won more than they lost."
              icon="profit"
              value={formatSignedMoney(totals?.net ?? 0)}
              tone={(totals?.net ?? 0) < 0 ? "bad" : undefined}
              spark={days.map((day) => day.net)}
              delta={{ current: totals?.net ?? 0, previous: previousTotals?.net ?? 0, label: versus(view, t) }}
              hint={
                week?.results
                  ? t("Sports {sports} · Casino {casino}", { sports: formatSignedMoney(week.results.sports.net), casino: formatSignedMoney(week.results.casino.net) })
                  : tn(totals?.bets ?? 0, "{amount} staked on {count} bet", "{amount} staked on {count} bets", { amount: formatMoney(totals?.staked ?? 0) })
              }
            />
            <KpiCard
              label={t("You owe Super Admin")} help="Super Admin's share of your team's profit: your rate (%) of it. You pay this to Super Admin for each week."
              icon="wallet"
              value={formatSignedMoney(totals?.superAdminCut ?? 0)}
              goodWhenUp={false}
              hint={t("{rate}% of team profit, before Managers are paid", { rate: Number(me.commissionRate) })}
            />
            <KpiCard
              label={t("You keep")} help="Your money after paying Super Admin and your Managers. This is what your team earned for you in the period shown."
              icon="money"
              value={formatSignedMoney(totals?.ownerKeeps ?? 0)}
              tone={(totals?.ownerKeeps ?? 0) < 0 ? "bad" : undefined}
              delta={{ current: totals?.ownerKeeps ?? 0, previous: previousTotals?.ownerKeeps ?? 0, label: versus(view, t) }}
              hint={t("After {amount} to your Managers", { amount: formatSignedMoney(totals?.managerCommission ?? 0) })}
            />
          </div>

          <Panel title={t("Daily team profit")} help="One bar for each day. Above the line: your team made money that day. Below the line: your Players won money. Tap a bar to see the exact amount." icon="chart" action={<Link href="/dashboard/commissions" className="panel-link">{t("Earnings")}</Link>}>
            <BarChart
              points={chart}
              summary={
                <>
                  <strong className={weekNet < 0 ? "is-bad" : undefined}>{formatSignedMoney(weekNet)}</strong>
                  <span>{t("over the last 7 days")}</span>
                </>
              }
            />
          </Panel>
        </div>

        <aside className="overview-rail">
          <Panel title={t("Risk right now")} help="Bets that are not finished yet. “Worst case payout” is the most you could have to pay if the Players' picks win. The payout cap stops new bets that could pay more than it." icon="risk" action={<Link href="/dashboard/risk" className="panel-link">{t("Money at risk")}</Link>}>
            {risk ? (
              <div className="stack-tight">
                <Facts
                  rows={[
                    { label: t("Open bets"), value: risk.totals.openBets },
                    { label: t("Staked on them"), value: formatMoney(risk.totals.staked) },
                    { label: t("Worst case payout"), value: <span className="strong">{formatMoney(risk.totals.worstCase)}</span> },
                    { label: t("Payout cap"), value: risk.cap === null ? t("None set") : formatMoney(risk.cap) },
                  ]}
                />
                <p className="muted panel-hint">{t("Worst case payout: the most you'd have to pay if every open bet won.")}</p>
                {riskiest.length > 0 ? (
                  <ul className="risk-list">
                    {riskiest.map((event) => (
                      <li key={event.id}>
                        <div>
                          <strong>{event.name}</strong>
                          <span>{ts(event.worst.selection)} · {ts(event.worst.market)}</span>
                        </div>
                        <span className="num">{formatMoney(event.worst.payout)}</span>
                        {risk.cap ? <Meter share={event.worst.payout / risk.cap} label={t("{match} against the payout cap", { match: event.name })} /> : null}
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>
            ) : (
              <p className="panel-empty">{t("No open bets right now.")}</p>
            )}
          </Panel>
          <Panel title={t("Needs your attention")} help="Things waiting for you: big transfers from your Managers that need your OK, and users who are almost out of money. Tap a line to go there." icon="inbox">
            <AttentionList
              items={[
                { label: t("Delegations to approve"), count: pending?.length ?? 0, href: "/dashboard/finance" },
                { label: t("Low-balance alerts"), count: notifications.lowBalance, href: "/dashboard/people" },
              ]}
            />
          </Panel>
          <Panel title={t("Latest updates")} help="Your newest notifications: money sent, approvals and alerts. The bell at the top of the page shows all of them." icon="bell" flush>
            <ActivityFeed items={notifications.latest} now={now} />
          </Panel>
        </aside>
      </div>

      <Panel
        title={view === "month" ? t("Managers this month") : t("Managers this week")} help="One line for each Manager: how much their Players bet and lost in the period shown, and the commission you pay that Manager."
        icon="users"
        flush
        action={
          <span className="panel-meta">
            {tn(managers, "{count} Manager", "{count} Managers")} · {tn(players, "{count} Player", "{count} Players")} · {t("{amount} given out", { amount: formatMoney(teamBalance) })}
          </span>
        }
      >
        {week && (week.managers.length > 0 || directPlayers.length > 0) ? (
          <table className="data-table">
            <thead>
              <tr>
                <th scope="col">{t("Manager")}</th>
                <th scope="col" className="num">{t("Rate")}</th>
                <th scope="col" className="num">{t("Players")}</th>
                <th scope="col" className="num">{t("Turnover")}</th>
                <th scope="col" className="num">{t("Profit")}</th>
                <th scope="col" className="num">{t("You pay them")}</th>
                <th scope="col">{t("Status")}</th>
              </tr>
            </thead>
            <tbody>
              {week.managers.map((manager) => (
                <tr key={manager.id}>
                  <th scope="row" data-label={t("Manager")}>
                    <Link href={`/dashboard/people/${manager.id}`} className="person">
                      <span className="person-avatar" aria-hidden="true">{manager.username.slice(0, 2).toUpperCase()}</span>
                      {manager.username}
                    </Link>
                  </th>
                  <td className="num" data-label={t("Rate")}>{manager.commissionRate}%</td>
                  <td className="num" data-label={t("Players")}>{manager.players.length}</td>
                  <td className="num" data-label={t("Turnover")}>{formatMoney(manager.staked)}</td>
                  <td className={`num ${signedTone(manager.net)}`} data-label={t("Profit")}>{formatSignedMoney(manager.net)}</td>
                  <td className="num strong" data-label={t("You pay them")}>{formatSignedMoney(manager.commission)}</td>
                  <td data-label={t("Status")}><StatusDot status={manager.status} /></td>
                </tr>
              ))}
              {directPlayers.length > 0 ? (
                <tr className="is-muted-row">
                  <th scope="row" data-label={t("Manager")}>
                    <span className="person">
                      <span className="person-avatar" aria-hidden="true">—</span>
                      {t("Your own Players")}
                    </span>
                  </th>
                  <td className="num" data-label={t("Rate")}>—</td>
                  <td className="num" data-label={t("Players")}>{directPlayers.length}</td>
                  <td className="num" data-label={t("Turnover")}>{formatMoney(directPlayers.reduce((total, player) => total + player.staked, 0))}</td>
                  <td className="num" data-label={t("Profit")}>{formatSignedMoney(directPlayers.reduce((total, player) => total + player.net, 0))}</td>
                  <td className="num" data-label={t("You pay them")}>—</td>
                  <td data-label={t("Status")} />
                </tr>
              ) : null}
            </tbody>
          </table>
        ) : (
          <p className="panel-empty">{t("No managers yet. Add one on the Team page.")}</p>
        )}
      </Panel>
    </div>
  );
}

async function ManagerOverview({ token, me, now, view }: { token: string; me: MeResponse; now: Date; view: View }) {
  const { t, tn, date } = await getT();
  const { thisWeek, lastWeek } = periods(now, view);
  const [users, notifications, week, previous, history] = await Promise.all([
    serverApiFetch<UserRow[]>("/users", token),
    notificationsFor(token),
    optional(serverApiFetch<ManagerCommissions>(`/commissions/mine?${query(thisWeek)}`, token)),
    optional(serverApiFetch<ManagerCommissions>(`/commissions/mine?${query(lastWeek)}`, token)),
    optional(serverApiFetch<CommissionHistory>("/commissions/mine/history?weeks=8", token)),
  ]);

  const players = users.filter((user) => user.role === "PLAYER");
  const suspended = players.filter((player) => player.status === "SUSPENDED").length;
  const playerBalances = players.reduce((total, player) => total + Number(player.balance), 0);
  const results = new Map((week?.players ?? []).map((player) => [player.id, player]));
  const balance = Number(me.balance);
  const limit = Number(me.balanceLimit);
  const weeks = [...(history?.weeks ?? [])].reverse();
  const chart: BarPoint[] = weeks.map((row, index) => ({
    label: index === weeks.length - 1 ? t("This wk") : date(row.from, SHORT_DATE),
    value: row.commission,
    current: index === weeks.length - 1,
    detail: t("{amount} earned", { amount: formatSignedMoney(row.commission) }),
  }));
  const eightWeeks = weeks.reduce((total, row) => total + row.commission, 0);
  const sortedPlayers = [...players].sort((a, b) => (results.get(b.id)?.staked ?? 0) - (results.get(a.id)?.staked ?? 0));

  return (
    <div className="overview">
      <PageHeader username={me.username} now={now} view={view} subtitle={view === "month" ? t("Your Players, their balances, and what you've earned this month.") : t("Your Players, their balances, and what you've earned this week.")} />
      <QuickActions
        actions={[
          { href: "/dashboard/people?add=player", label: t("Add a player"), icon: "userPlus", primary: true },
          { href: "/dashboard/people", label: t("Give credit"), icon: "wallet" },
          { href: "/dashboard/settlement", label: t("See the bets"), icon: "settlement" },
          { href: "/dashboard/commissions", label: t("My earnings"), icon: "commissions" },
        ]}
      />

      <div className="overview-layout">
        <div className="overview-main">
          <div className="kpi-row">
            <KpiCard
              label={t("Your commission")} help="What you earned in the period shown. You get your rate (%) of the money your Players lose. Your Owner pays it to you."
              icon="money"
              value={formatSignedMoney(week?.totals.commission ?? 0)}
              tone={(week?.totals.commission ?? 0) < 0 ? "bad" : undefined}
              spark={weeks.map((row) => row.commission)}
              delta={{ current: week?.totals.commission ?? 0, previous: previous?.totals.commission ?? 0, label: versus(view, t) }}
              hint={
                week?.paidBy
                  ? t("{rate}% of the profit from your Players, paid by {name}", { rate: Number(me.commissionRate), name: week.paidBy })
                  : t("{rate}% of the profit from your Players", { rate: Number(me.commissionRate) })
              }
            />
            <KpiCard
              label={t("Profit from your Players")} help="The money your Players lost, minus the money they won, in the period shown. The higher it is, the more you earn. Red means they won more than they lost."
              icon="profit"
              value={formatSignedMoney(week?.totals.net ?? 0)}
              tone={(week?.totals.net ?? 0) < 0 ? "bad" : undefined}
              delta={{ current: week?.totals.net ?? 0, previous: previous?.totals.net ?? 0, label: versus(view, t) }}
              hint={tn(week?.totals.bets ?? 0, "{amount} staked on {count} bet", "{amount} staked on {count} bets", { amount: formatMoney(week?.totals.staked ?? 0) })}
            />
            <KpiCard
              label={t("Your balance")} help="Money you can give to your Players. Your Owner sends it to you. The bar shows how close you are to your limit."
              icon="wallet"
              value={formatMoney(balance)}
              hint={
                limit > 0 ? (
                  <>
                    <Meter share={balance / limit} label={t("Balance used against your limit")} />
                    <span className="kpi-hint-line">{t("Limit {amount}", { amount: formatMoney(limit) })}</span>
                  </>
                ) : (
                  t("Given to you by your Owner")
                )
              }
            />
          </div>

          <Panel title={t("Your commission by week")} help="What you earned in each of the last weeks. Tap a bar to see the exact amount." icon="chart" action={<Link href="/dashboard/commissions" className="panel-link">{t("Earnings")}</Link>}>
            {chart.length > 0 ? (
              <BarChart
                points={chart}
                summary={
                  <>
                    <strong className={eightWeeks < 0 ? "is-bad" : undefined}>{formatSignedMoney(eightWeeks)}</strong>
                    <span>{tn(chart.length, "over the last {count} week", "over the last {count} weeks")}</span>
                  </>
                }
              />
            ) : (
              <p className="panel-empty">{t("No settled bets yet.")}</p>
            )}
          </Panel>
        </div>

        <aside className="overview-rail">
          <Panel title={t("Your team")} help="Your Players: how many you have, how many are blocked (suspended), and how much money they hold together." icon="users" action={<Link href="/dashboard/people" className="panel-link">{t("Players")}</Link>}>
            <Facts
              rows={[
                { label: t("Players"), value: players.length },
                { label: t("Suspended"), value: suspended },
                { label: t("Their balances"), value: formatMoney(playerBalances) },
                { label: t("Your Owner"), value: me.parent?.username ?? "—" },
              ]}
            />
          </Panel>
          <Panel title={t("Needs your attention")} help="Players who are almost out of money. Tap the line to see them and top them up." icon="inbox">
            <AttentionList items={[{ label: t("Low-balance alerts"), count: notifications.lowBalance, href: "/dashboard/people" }]} />
          </Panel>
          <Panel title={t("Latest updates")} help="Your newest notifications: money sent, approvals and alerts. The bell at the top of the page shows all of them." icon="bell" flush>
            <ActivityFeed items={notifications.latest} now={now} />
          </Panel>
        </aside>
      </div>

      <Panel title={view === "month" ? t("Players this month") : t("Players this week")} help="One line for each Player: how much they bet in the period shown, and whether they won or lost." icon="users" flush action={<Link href="/dashboard/people" className="panel-link">{t("Manage Players")}</Link>}>
        {sortedPlayers.length > 0 ? (
          <table className="data-table">
            <thead>
              <tr>
                <th scope="col">{t("Player")}</th>
                <th scope="col" className="num">{t("Balance")}</th>
                <th scope="col" className="num">{t("Bets")}</th>
                <th scope="col" className="num">{t("Staked")}</th>
                <th scope="col" className="num">{t("Profit")}</th>
                <th scope="col">{t("Status")}</th>
              </tr>
            </thead>
            <tbody>
              {sortedPlayers.map((player) => {
                const result = results.get(player.id);
                return (
                  <tr key={player.id}>
                    <th scope="row" data-label={t("Player")}>
                      <Link href={`/dashboard/people/${player.id}`} className="person">
                        <span className="person-avatar" aria-hidden="true">{player.username.slice(0, 2).toUpperCase()}</span>
                        {player.username}
                      </Link>
                    </th>
                    <td className="num" data-label={t("Balance")}>{formatMoney(Number(player.balance))}</td>
                    <td className="num" data-label={t("Bets")}>{result?.bets ?? 0}</td>
                    <td className="num" data-label={t("Staked")}>{formatMoney(result?.staked ?? 0)}</td>
                    <td className={`num ${signedTone(result?.net ?? 0)}`} data-label={t("Profit")}>{formatSignedMoney(result?.net ?? 0)}</td>
                    <td data-label={t("Status")}><StatusDot status={player.status} /></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : (
          <p className="panel-empty">{t("No players yet. Add one on the Players page.")}</p>
        )}
      </Panel>
    </div>
  );
}

/** The sports on the home page's Top events, in the Bet page's order. Greyhounds have their own section. */
const HOME_SPORTS: Array<[Sport, string]> = [
  ["football", "Football"],
  ["tennis", "Tennis"],
  ["basketball", "Basketball"],
  ["volleyball", "Volleyball"],
  ["handball", "Handball"],
  ["nfl", "NFL"],
  ["mma", "MMA"],
];

/** Top events for one sport: the dedicated API first, then live + upcoming lists if that comes back empty. */
async function loadHomeEvents(sport: Sport, token: string, count: number): Promise<OddsEvent[]> {
  try {
    const top = await serverApiFetch<OddsEvent[]>(`/odds/top-events?count=${count}&sport=${sport}`, token);
    if (Array.isArray(top) && top.length > 0) return top;
  } catch (err) {
    console.error(`[home] top-events ${sport} failed`, err instanceof Error ? err.message : err);
  }
  // Fallback: same matches the Bet page lists, then pick live + the most important upcoming.
  try {
    const [live, upcoming] = await Promise.all([
      serverApiFetch<OddsEvent[]>(`/odds/events?filter=live&view=list&sport=${sport}`, token).catch(() => [] as OddsEvent[]),
      serverApiFetch<OddsEvent[]>(`/odds/events?filter=upcoming&view=list&sport=${sport}`, token).catch(() => [] as OddsEvent[]),
    ]);
    const liveIds = new Set(live.map((event) => event.id));
    // Around kick-off a match can be in both lists: it shows once, as live.
    const open = [...live, ...upcoming.filter((event) => !liveIds.has(event.id))].filter((event) => event.marketCount > 0 || (event.markets?.length ?? 0) > 0);
    const liveOnes = open.filter((event) => event.status === "LIVE");
    const soon = byImportance(open.filter((event) => event.status !== "LIVE"));
    return [...liveOnes.slice(0, 2), ...soon, ...liveOnes.slice(2)].slice(0, count);
  } catch (err) {
    console.error(`[home] events fallback ${sport} failed`, err instanceof Error ? err.message : err);
    return [];
  }
}

async function PlayerHome({ me, token }: { me: MeResponse; token: string }) {
  const { t, tn, ts, tl, date } = await getT();
  // Live first, then the most important upcoming matches in the next week: picked by the API, for each sport.
  const [bySport, nextRaces, slip, bets] = me.parent
    ? await Promise.all([
        Promise.all(HOME_SPORTS.map(([sport]) => loadHomeEvents(sport, token, 6))),
        serverApiFetch<OddsEvent[]>("/odds/top-events?count=3&sport=greyhounds", token).catch(() => [] as OddsEvent[]),
        serverApiFetch<SlipInfo>("/bets/slip", token).catch(() => null),
        serverApiFetch<MyBets>("/bets/mine?status=open", token).catch(() => null),
      ])
    : [[], [], null, null];
  // Why this account can't bet (a suspended Manager, no team yet): a warning toast, and no Top events.
  const blocked = me.status === "SUSPENDED" ? t("Your account is suspended. Ask your Manager or Owner.") : slip?.blocked ? ts(slip.blocked) : null;
  const week = bets?.week;
  const weekNet = week ? Math.round((week.returned - week.staked) * 100) / 100 : 0;

  const sports = HOME_SPORTS.map(([sport, label], index) => ({
    sport,
    label: t(label),
    events: byImportance(bySport[index] ?? []),
  })).filter((entry) => entry.events.length > 0);
  // All sports together: live first, then the most important upcoming.
  const everything = sports.flatMap(({ sport, events }) => events.map((event) => ({ sport, event })));
  const all = [
    ...everything.filter(({ event }) => event.status === "LIVE"),
    ...everything
      .filter(({ event }) => event.status !== "LIVE")
      .sort((a, b) => importance(a.event) - importance(b.event) || a.event.startsAt.localeCompare(b.event.startsAt)),
  ].slice(0, 8);
  const liveCount = (events: OddsEvent[]) => events.filter((event) => event.status === "LIVE").length;

  const tabs: SportTab[] =
    sports.length === 0
      ? []
      : [
          ...(sports.length > 1
            ? [{ key: "all" as const, label: t("All"), live: liveCount(all.map(({ event }) => event)), panel: <div className="player-top-events">{all.map(({ sport, event }) => <HomeEventCard key={event.id} event={event} sport={sport} showSport />)}</div> }]
            : []),
          ...sports.map(({ sport, label, events }) => ({ key: sport, label, live: liveCount(events), panel: <div className="player-top-events">{events.map((event) => <HomeEventCard key={event.id} event={event} sport={sport} showSport={false} />)}</div> })),
        ];

  return (
    <div className="stack player-home">
      {blocked ? <ToastOnMount kind="warning" message={blocked} /> : null}
      {me.parent ? null : <ToastOnMount kind="warning" message={t("Not yet assigned to a Manager or Owner.")} />}

      {me.parent && !blocked ? <RefreshEvery ms={120_000} /> : null}
      {me.parent && !blocked ? (
        <Link href="/dashboard/bet?day=live" className="player-live-banner" aria-label={t("Open live matches")}>
          {/* Decorative promo: the label is on the link; the picture already carries the Albanian copy. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/home/live-banner.png" alt="" width={1024} height={571} />
        </Link>
      ) : null}
      {me.parent && !blocked ? (
        <section className="stack">
          <div className="page-title-row">
            <h2 style={{ margin: 0 }}>
              {t("Top events")}
              <HelpTip text="Matches playing now first, then the most important upcoming matches in the next week, for each sport. Tap one to go straight to its prices." />
            </h2>
            <Link href="/dashboard/bet">{t("View all")} →</Link>
          </div>
          {tabs.length === 0 ? (
            <div className="card">
              <p className="muted" style={{ margin: 0 }}>{t("No matches are open for bets right now. Check back soon.")}</p>
            </div>
          ) : (
            <PlayerSportTabs tabs={tabs} label={t("Sport")} />
          )}
        </section>
      ) : null}

      {me.parent && !blocked && me.casinoOpen ? (
        <Link href="/dashboard/casino" className="player-live-banner player-casino-banner" aria-label={t("Open the Casino")}>
          {/* Decorative promo: the label is on the link; the picture already carries the Albanian copy. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/home/casino-banner.png" alt="" width={1024} height={571} />
        </Link>
      ) : null}

      {me.parent && !blocked && nextRaces.length > 0 ? (
        <section className="stack">
          <div className="page-title-row">
            <h2 style={{ margin: 0 }}>
              {t("Next races")}
              <HelpTip text="The next greyhound races. Back a dog to win, or pick the 1st and 2nd. Race bets pay the starting price, set when the race starts." />
            </h2>
            <Link href="/dashboard/bet?sport=greyhounds">{t("View all")} →</Link>
          </div>
          <div className="player-next-races">
            {nextRaces.map((race) => {
              const meta = [race.race?.distance ? `${race.race.distance} m` : null, race.race?.grade, race.race?.field ? tn(race.race.field, "{count} dog", "{count} dogs") : null].filter(Boolean).join(" · ");
              return (
                <Link key={race.id} href="/dashboard/bet?sport=greyhounds" className="card player-next-race">
                  <span className="player-top-event-league">{tl(race.league)}</span>
                  <strong>{t("Race {number}", { number: race.race?.raceNumber ?? "" })}</strong>
                  {meta ? <span className="muted player-next-race-meta">{meta}</span> : null}
                  <span className="status-pill">{date(race.startsAt, MATCH_TIME)}</span>
                </Link>
              );
            })}
          </div>
        </section>
      ) : null}

      <section className="stack">
        <h2 style={{ margin: 0 }}>
          {t("My bets")}
          <HelpTip text="Your bets. “Open” means the match is not finished yet. “Settled” means it is finished: you won, lost, or got your money back." />
        </h2>
        {/* One panel, two halves: an icon tile, the label and a chevron on top, then the figure and a line under it. */}
        <div className="player-bets-panel">
          <Link href="/dashboard/bet?tab=open" className="player-bets-stat">
            <span className="player-bets-top">
              <span className="player-bets-icon" aria-hidden="true">
                <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M4 7a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v2a2 2 0 0 0 0 4v2a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-2a2 2 0 0 0 0-4z" />
                  <path d="M14 5v12" strokeDasharray="2 2.5" />
                </svg>
              </span>
              <span className="player-bets-label">{t("Open")}</span>
              <svg className="player-bets-chevron" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m9 6 6 6-6 6" /></svg>
            </span>
            <span className="player-bets-value">{bets ? tn(bets.open.count, "{count} bet", "{count} bets") : "–"}</span>
            <span className="player-bets-sub">{bets && bets.open.count > 0 ? t("{amount} on matches not finished yet", { amount: formatMoney(bets.open.staked) }) : t("Bets still in play")}</span>
          </Link>
          <Link href="/dashboard/bet?tab=settled" className="player-bets-stat">
            <span className="player-bets-top">
              <span className="player-bets-icon" aria-hidden="true">
                <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M4 19h16M7 15v-3M12 15V8M17 15v-5" />
                </svg>
              </span>
              <span className="player-bets-label">{t("Last 7 days")}</span>
              <svg className="player-bets-chevron" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m9 6 6 6-6 6" /></svg>
            </span>
            {week && week.count > 0 ? (
              <>
                <span className={`player-bets-value ${weekNet >= 0 ? "is-positive" : "is-negative"}`}>
                  {weekNet >= 0 ? `+${formatMoney(weekNet)}` : `−${formatMoney(-weekNet)}`}
                </span>
                <span className="player-bets-sub">{tn(week.count, "{count} finished bet, {amount} bet", "{count} finished bets, {amount} bet", { amount: formatMoney(week.staked) })}</span>
              </>
            ) : (
              <>
                <span className="player-bets-value">{tn(0, "{count} bet", "{count} bets")}</span>
                <span className="player-bets-sub">{t("No finished bets this week")}</span>
              </>
            )}
          </Link>
        </div>
      </section>
    </div>
  );
}
