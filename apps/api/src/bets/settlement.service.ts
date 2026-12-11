import { gradeExtraTime, isExtraTimeMarket, type ExtraTimeResult } from "../odds/extra-time";
import { BadRequestException, Injectable, Logger, NotFoundException, OnModuleDestroy, OnModuleInit, Optional } from "@nestjs/common";
import { BalanceTransactionType, BetKind, BetStatus, EventStatus, NotificationSeverity, NotificationType, Prisma, Role, SelectionResult } from "@prisma/client";
import { AuditService } from "../audit/audit.service";
import { Actor } from "../auth/permissions";
import { NotificationsService } from "../notifications/notifications.service";
import { RACE_TRICAST, RACE_WINNER, gradeRace, raceResultOf, raceSettlePrice } from "../odds/greyhounds";
import { POINTS_SPORTS, gradeBasketball, periodsResultOf } from "../odds/basketball";
import { gradeVolleyball, volleyballResultOf } from "../odds/volleyball";
import { fightResultOf, gradeFight } from "../odds/mma";
import { gradeTennis, tennisResultOf } from "../odds/tennis";
import { type MatchMoment, OddsSyncService, UNPLAYED_VOID_MS } from "../odds/odds-sync.service";
import { PrismaService } from "../prisma.service";
import { RealtimeService } from "../realtime/realtime.service";
import { UsersService } from "../users/users.service";
import { betSelect, betView } from "./bets.service";
import { GoalRecord, isGoalMarket } from "./goals";
import { LATE_CHECK_WAIT_MS, LATE_REASONS, LATE_RULE_VERSION, type LateDecision, type LateRecord, type LateTimeline, type SeenScore, cornerMarksOf, lateDecision, liveStateOf, timelineOf } from "./late";
import { builderOutcome } from "./builder";
import { systemOutcome } from "./system";
import { accumulatorOutcome, gradeSelection, payBlockedReason, payoutFor } from "./grading";
import { teamOf } from "./team";
import { formatAll } from "../money";

type Change = { betId?: string; playerId: string; eventName: string; delta: Prisma.Decimal; status: BetStatus; voidReason?: string | null; accumulator?: boolean; builder?: boolean; system?: { won: number; lines: number } };

/** What a settled bet's notification says about it, besides its words: the page builds its message from these. */
const NOTIFIED_BET = {
  id: true,
  kind: true,
  stake: true,
  odds: true,
  selection: { select: { name: true, market: { select: { name: true, event: { select: { sport: true, resultHome: true, resultAway: true } } } } } },
  _count: { select: { legs: true } },
} satisfies Prisma.BetSelect;
type NotifiedBet = Prisma.BetGetPayload<{ select: typeof NOTIFIED_BET }>;
/** Sports whose result is a score worth showing next to the match's name. */
const SCORED_SPORTS = new Set(["football", "basketball", "nfl", "volleyball", "handball"]);

const money = (value: Prisma.Decimal | number) => `${formatAll(Number(value))}`;

/** What `move` needs to know about a bet. */
const movable = {
  id: true,
  playerId: true,
  stake: true,
  payout: true,
  status: true,
  description: true,
  settledAt: true,
  ownerId: true,
  managerId: true,
  ownerRate: true,
  managerRate: true,
  voidReason: true,
} satisfies Prisma.BetSelect;

type MovableBet = Prisma.BetGetPayload<{ select: typeof movable }>;

/** Only won and lost bets count in a team's results; a void one was refunded. */
function counted(status: BetStatus, stake: Prisma.Decimal, payout: Prisma.Decimal) {
  const zero = new Prisma.Decimal(0);
  return status === BetStatus.WON || status === BetStatus.LOST ? { bets: 1, stake, payout } : { bets: 0, stake: zero, payout: zero };
}

/** The id of the row that records where a bet settled before the journal existed. Fixed, so it's only ever written once. */
const baseEntryId = (betId: string) => `bf_${betId}`;

/** Settled live bets placed this long ago or less are looked at again when their match's timeline comes in late. */
const LATE_RECHECK_MS = 4 * 86_400_000;
/**
 * Settled live bets placed in the last LATE_SWEEP_DAYS days that the late
 * check never decided, or decided under an older rule (LATE_RULE_VERSION),
 * are checked again every LATE_SWEEP_MS. LATE_RECHECK_SWEEP=off stops it.
 */
const LATE_SWEEP_DAYS = Number(process.env.LATE_SWEEP_DAYS) || 7;
const LATE_SWEEP_MS = 10 * 60_000;

/**
 * A finished match's decision as settlement acts on it: a bet whose later
 * goal can't be timed at all is void, never paid (bets/late.ts).
 */
const settled = (decision: LateDecision): LateDecision => (decision.undecided ? { ...decision, late: true } : decision);
/** Whether a stored live bet's late decision is from the rule in force now. */
const decidedNow = (live: Prisma.JsonValue | null) => ((live as { late?: { version?: number } } | null)?.late?.version ?? 0) === LATE_RULE_VERSION;

/** A score the feed changed is used once it has stayed the same this long, so a feed that flips back and forth doesn't move money each time. */
const FEED_CORRECTION_DELAY_MS = 10 * 60_000;
const UNPLAYED_HOURS = Math.round(UNPLAYED_VOID_MS / 3_600_000);
const NOT_PLAYED = `Not played within ${UNPLAYED_HOURS} hours of kick-off`;
const MOVED = `Moved more than ${UNPLAYED_HOURS} hours after the original kick-off`;
const RACE_UNPLAYED_HOURS = Number(process.env.RACE_UNPLAYED_HOURS) || 6;
const RACE_UNPLAYED_MS = RACE_UNPLAYED_HOURS * 3_600_000;
const RACE_NOT_RUN = `No official result within ${RACE_UNPLAYED_HOURS} hours of the race`;

/** Open bets, or accumulator picks still waiting on an open bet: what an unplayed match can still refund. */
const hasOpenBets = {
  markets: {
    some: {
      selections: {
        some: { OR: [{ bets: { some: { status: BetStatus.OPEN } } }, { legs: { some: { result: null, voidReason: null, bet: { status: BetStatus.OPEN, voidReason: null } } } }] },
      },
    },
  },
} satisfies Prisma.EventWhereInput;

/**
 * Pays bets out, as soon as the live sync sees a match finish
 * (OddsSyncService.onFinished) and every SETTLEMENT_INTERVAL_MS (one minute
 * by default) besides. Each round it
 * settles the open bets on matches the feed reports as finished (from the
 * 90-minute score) or cancelled (refunded), re-settles matches whose score
 * the feed corrected, and refunds bets on matches not played within
 * UNPLAYED_VOID_MS of kick-off (postponed, never finished, or moved to a
 * later date). Super Admin can also void a bet or a whole match, and correct
 * a result, which re-settles bets that were already paid.
 *
 * Each bet is moved with a conditional update on its current status and
 * payout, and the Player's balance changes in the same transaction by the
 * difference, so running twice (or on two API instances) never pays twice.
 */
@Injectable()
export class SettlementService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(SettlementService.name);
  private timer?: NodeJS.Timeout;
  private running = false;
  /** Asked to settle while a round was running: one more round right after it. */
  private again = false;
  /** When settled live bets were last swept for the late check (sweepLate). */
  private sweptAt = 0;

  constructor(
    private readonly prisma: PrismaService,
    private readonly realtime: RealtimeService,
    private readonly notifications: NotificationsService,
    private readonly users: UsersService,
    private readonly audit: AuditService,
    @Optional() private readonly sync?: OddsSyncService,
  ) {
    if (sync) {
      // A match the live sync just saw finish is paid out now, not at the next round.
      sync.onFinished = () => this.settleDue();
      // A goal the site just saw voids the open live bets placed after it now, not at full time.
      sync.onGoalSeen = (eventId, timeline) => this.voidLateOnArrival(eventId, timeline);
      // A timeline that came in after a match's bets settled: the late ones among them are voided.
      sync.onTimeline = (eventIds) => this.recheckLate({ eventIds, since: new Date(Date.now() - LATE_RECHECK_MS) });
      // A goal or a red card: the Players with open bets on the match hear of it.
      sync.onMatchMoment = (eventId, moment) => this.alertOpenBets(eventId, moment);
    }
  }

  /**
   * A goal or a red card in a live match: each Player with open bets on it
   * (a single, or a leg of an accumulator, bet builder or system) gets one
   * alert, in the bell and as a pop-up, with the score and the minute and
   * how many of their bets are on the match. Never emailed. Players who turned
   * off money alerts (Finance) don't get it.
   */
  async alertOpenBets(eventId: string, moment: MatchMoment) {
    const event = await this.prisma.event.findUnique({ where: { id: eventId }, select: { name: true, homeTeam: true, awayTeam: true, homeScore: true, awayScore: true, elapsed: true } });
    if (!event) return 0;
    const onMatch = { market: { eventId } };
    const bets = await this.prisma.bet.findMany({
      where: { status: BetStatus.OPEN, OR: [{ selection: onMatch }, { legs: { some: { selection: onMatch } } }] },
      select: { playerId: true },
    });
    if (bets.length === 0) return 0;
    const perPlayer = new Map<string, number>();
    for (const bet of bets) perPlayer.set(bet.playerId, (perPlayer.get(bet.playerId) ?? 0) + 1);
    const home = moment.home ?? event.homeScore;
    const away = moment.away ?? event.awayScore;
    const minute = moment.minute ?? event.elapsed;
    const score = home !== null && away !== null ? `${home}–${away}` : null;
    const team = moment.side === "home" ? event.homeTeam : moment.side === "away" ? event.awayTeam : null;
    const at = minute !== null ? ` (${minute}')` : "";
    const what = moment.kind === "goal" ? (score ? `It's ${score}${at}.` : null) : team ? `A red card for ${team}${at}.` : null;
    if (!what) return 0;
    const title = moment.kind === "goal" ? `Goal in ${event.name}` : `Red card in ${event.name}`;
    for (const [playerId, count] of perPlayer) {
      await this.notifications.create({
        userId: playerId,
        type: NotificationType.MATCH_ALERT,
        title,
        message: `${what} ${count === 1 ? "You have an open bet on this match." : `You have ${count} open bets on this match.`}`,
        severity: NotificationSeverity.INFO,
        deepLink: "/dashboard/bet?tab=open",
        metadata: { eventId, kind: moment.kind },
        email: false,
      });
    }
    this.logger.log(`Match alert on ${event.name} (${moment.kind}${score ? `, ${score}` : ""}): ${perPlayer.size} Player(s) with ${bets.length} open bet(s)`);
    return perPlayer.size;
  }

  async onModuleInit() {
    await this.backfillJournal().catch((error) => this.logger.error(`Couldn't fill in the settlement journal: ${error instanceof Error ? error.message : String(error)}`));
    const every = Number(process.env.SETTLEMENT_INTERVAL_MS) || 60_000;
    this.timer = setInterval(() => void this.settleDue(), every);
  }

  /**
   * For bets from before teams, rates and the settlement journal were
   * recorded: the team and rates the Player has now, and one journal row per
   * settled bet, dated when it settled. Safe to run on every start and on
   * several instances at once; after the first run there's nothing to do.
   */
  async backfillJournal() {
    const teams = await this.prisma.$executeRaw`
      UPDATE bets b SET
        owner_id = CASE WHEN parent.role = 'OWNER' THEN parent.id WHEN parent.role = 'MANAGER' AND grand.role = 'OWNER' THEN grand.id END,
        manager_id = CASE WHEN parent.role = 'MANAGER' THEN parent.id END,
        owner_rate = CASE WHEN parent.role = 'OWNER' THEN parent.commission_rate WHEN parent.role = 'MANAGER' AND grand.role = 'OWNER' THEN grand.commission_rate ELSE 0 END,
        manager_rate = CASE WHEN parent.role = 'MANAGER' THEN parent.commission_rate ELSE 0 END
      FROM users p
      LEFT JOIN users parent ON parent.id = p.parent_id
      LEFT JOIN users grand ON grand.id = parent.parent_id
      WHERE b.player_id = p.id AND b.owner_rate IS NULL
    `;
    const entries = await this.prisma.$executeRaw`
      INSERT INTO settlement_entries (id, bet_id, player_id, owner_id, manager_id, owner_rate, manager_rate, bets, stake, payout, created_at)
      SELECT 'bf_' || b.id, b.id, b.player_id, b.owner_id, b.manager_id, COALESCE(b.owner_rate, 0), COALESCE(b.manager_rate, 0), 1, b.stake, b.payout, COALESCE(b.settled_at, b.placed_at)
      FROM bets b
      WHERE b.status IN ('WON', 'LOST') AND NOT EXISTS (SELECT 1 FROM settlement_entries e WHERE e.bet_id = b.id)
      ON CONFLICT (id) DO NOTHING
    `;
    if (teams > 0 || entries > 0) this.logger.log(`Recorded the team for ${teams} earlier bets and journalled ${entries} earlier settlements`);
  }

  onModuleDestroy() {
    clearInterval(this.timer);
  }

  /** Settles finished and cancelled matches, applies the feed's corrections, and refunds unplayed matches. Returns how many bets moved. */
  async settleDue(): Promise<number> {
    if (this.running) {
      // A match may have finished after this round looked: it gets one more.
      this.again = true;
      return 0;
    }
    this.running = true;
    let settled = 0;
    try {
      do {
        this.again = false;
        // Each step on its own, so one failing doesn't hold up the others.
        for (const step of [this.settleFinished, this.applyFeedCorrections, this.refundUnplayed, this.sweepLate]) {
          settled += await step.call(this).catch((error: unknown) => {
            this.logger.warn(`Settlement (${step.name}) failed: ${error instanceof Error ? error.message : String(error)}`);
            return 0;
          });
        }
      } while (this.again);
    } finally {
      this.running = false;
    }
    return settled;
  }

  /** Every finished or cancelled match that still has open bets. */
  private async settleFinished(): Promise<number> {
    const events = await this.prisma.event.findMany({
      where: {
        OR: [
          { status: EventStatus.COMPLETED, resultHome: { not: null }, resultAway: { not: null } },
          // A greyhound race is only marked finished once its result is final.
          { status: EventStatus.COMPLETED, sport: "greyhounds" },
          // A fight is marked finished once its result is in.
          { status: EventStatus.COMPLETED, sport: "mma" },
          // A tennis match too: its result is the sets, and it may have ended with a retirement.
          { status: EventStatus.COMPLETED, sport: "tennis" },
          { status: EventStatus.CANCELLED },
        ],
        markets: {
          some: {
            selections: {
              some: { OR: [{ bets: { some: { status: BetStatus.OPEN } } }, { legs: { some: { result: null, voidReason: null, bet: { voidReason: null } } } }] },
            },
          },
        },
      },
      select: { id: true },
      // Newest first: matches whose picks wait for Super Admin (a goalscorer the
      // feed can't name for sure) stay in this list, and mustn't hold up new ones.
      orderBy: { startsAt: "desc" },
      take: 200,
    });
    let settled = 0;
    for (const event of events) settled += (await this.settleEvent(event.id)).length;
    return settled;
  }

  /**
   * Matches whose score the feed changed after their bets were settled (see
   * OddsSyncService.recordResult): once the new score has held for
   * FEED_CORRECTION_DELAY_MS, the bets are settled again on it, like a
   * correction Super Admin makes by hand, and Super Admin is told.
   */
  private async applyFeedCorrections(): Promise<number> {
    const events = await this.prisma.event.findMany({
      where: { resultChangedAt: { not: null, lte: new Date(Date.now() - FEED_CORRECTION_DELAY_MS) } },
      select: { id: true, name: true, sport: true, status: true, resultSource: true, resultHome: true, resultAway: true, resultChangedAt: true },
      take: 20,
    });
    let settled = 0;
    for (const event of events) {
      // A result Super Admin set by hand was settled when they set it.
      const changes = event.status === EventStatus.COMPLETED && event.resultSource === "feed" ? await this.settleEvent(event.id, true) : [];
      // Cleared only if the feed hasn't changed it again meanwhile; then it waits its turn once more.
      await this.prisma.event.updateMany({ where: { id: event.id, resultChangedAt: event.resultChangedAt }, data: { resultChangedAt: null } });
      if (changes.length === 0) continue;
      settled += changes.length;
      // Races and fights have no score to name.
      const race = event.sport === "greyhounds" || event.sport === "mma" || event.sport === "tennis";
      const score = race ? "a new result" : `${event.resultHome}-${event.resultAway}`;
      await this.audit.log({ action: "bet.result_feed_correct", metadata: { eventId: event.id, event: event.name, to: score, betsChanged: changes.length } });
      const admins = await this.prisma.user.findMany({ where: { role: Role.SUPER_ADMIN }, select: { id: true } });
      for (const admin of admins) {
        await this.notifications.create({
          userId: admin.id,
          type: NotificationType.BET_SETTLED,
          severity: NotificationSeverity.WARNING,
          title: "Result corrected by the feed",
          message: race
            ? changes.length === 1
              ? `The feed changed the result of ${event.name}, so 1 bet was settled again.`
              : `The feed changed the result of ${event.name}, so ${changes.length} bets were settled again.`
            : changes.length === 1
              ? `The feed changed ${event.name} to ${score}, so 1 bet was settled again.`
              : `The feed changed ${event.name} to ${score}, so ${changes.length} bets were settled again.`,
          deepLink: "/dashboard/settlement",
          metadata: { eventId: event.id, betsChanged: changes.length },
        });
      }
    }
    return settled;
  }

  /**
   * Every LATE_SWEEP_MS: settled live bets from the last LATE_SWEEP_DAYS days
   * that the late check never decided, or decided under an older rule, are
   * checked again (recheckLate), so a bet paid before the check could see it
   * is voided and its winnings taken back. Returns how many moved.
   */
  private async sweepLate(): Promise<number> {
    if (process.env.LATE_RECHECK_SWEEP === "off" || Date.now() - this.sweptAt < LATE_SWEEP_MS) return 0;
    this.sweptAt = Date.now();
    const { voided } = await this.recheckLate({ since: new Date(Date.now() - LATE_SWEEP_DAYS * 86_400_000), unchecked: true });
    return voided;
  }

  /**
   * Refunds open bets on matches that weren't played within UNPLAYED_VOID_MS
   * of kick-off: postponed, or never reported finished. A match the feed
   * moved to a later date refunds the bets placed before the move; bets
   * placed for the new date stand.
   */
  private async refundUnplayed(): Promise<number> {
    let refunded = 0;
    const moved = await this.prisma.event.findMany({ where: { rescheduledAt: { not: null } }, select: { id: true, name: true, rescheduledAt: true }, take: 50 });
    for (const event of moved) {
      refunded += (await this.refund(event, MOVED, event.rescheduledAt!)).length;
      await this.prisma.event.updateMany({ where: { id: event.id, rescheduledAt: event.rescheduledAt }, data: { rescheduledAt: null } });
    }
    const unplayed = await this.prisma.event.findMany({
      where: {
        externalId: { not: null },
        status: { in: [EventStatus.UPCOMING, EventStatus.LIVE, EventStatus.POSTPONED] },
        // A race's result normally arrives within 20 minutes; one with none after RACE_UNPLAYED_HOURS is refunded.
        OR: [
          { sport: { not: "greyhounds" }, startsAt: { lt: new Date(Date.now() - UNPLAYED_VOID_MS) } },
          { sport: "greyhounds", startsAt: { lt: new Date(Date.now() - RACE_UNPLAYED_MS) } },
        ],
        ...hasOpenBets,
      },
      select: { id: true, name: true, sport: true },
      take: 50,
    });
    for (const event of unplayed) refunded += (await this.refund(event, event.sport === "greyhounds" ? RACE_NOT_RUN : NOT_PLAYED)).length;
    return refunded;
  }

  /** Voids a match's open bets (only those placed before `placedBefore`, if given) and the matching accumulator picks, refunding the stakes. */
  private async refund(event: { id: string; name: string }, reason: string, placedBefore?: Date): Promise<Change[]> {
    const placed = placedBefore ? { placedAt: { lt: placedBefore } } : {};
    const bets = await this.prisma.bet.findMany({
      where: { selection: { market: { eventId: event.id } }, status: BetStatus.OPEN, voidReason: null, ...placed },
      select: movable,
    });
    const changes: Change[] = [];
    for (const bet of bets) {
      const change = await this.move(bet, BetStatus.VOID, bet.stake, reason);
      if (change) changes.push({ ...change, eventName: event.name, voidReason: reason });
    }
    // In an accumulator only this match's pick is void; the rest still counts.
    const legs = await this.prisma.betLeg.findMany({
      where: { selection: { market: { eventId: event.id } }, result: null, voidReason: null, bet: { status: BetStatus.OPEN, voidReason: null, ...placed } },
      select: { id: true, betId: true },
    });
    for (const leg of legs) await this.prisma.betLeg.update({ where: { id: leg.id }, data: { result: SelectionResult.VOID, voidReason: reason } });
    changes.push(...(await this.resettleAccumulators([...new Set(legs.map((leg) => leg.betId))], false)));
    await this.announce(changes, "voided");
    if (bets.length > 0 || legs.length > 0) {
      await this.audit.log({ action: "bet.void_unplayed", metadata: { eventId: event.id, event: event.name, reason, bets: bets.length, accumulatorPicks: legs.length } });
    }
    return changes;
  }

  /**
   * Grades a match's selections and settles its bets. With `regrade`, bets
   * already settled are corrected too (after Super Admin changed the result);
   * bets Super Admin voided by hand always stay void.
   */
  async settleEvent(eventId: string, regrade = false, actorId: string | null = null): Promise<Change[]> {
    const event = await this.prisma.event.findUnique({
      where: { id: eventId },
      include: { markets: { include: { selections: { select: { id: true, key: true, name: true, result: true, resultSource: true, withdrawn: true } } } } },
    });
    if (!event) return [];
    const race = event.sport === "greyhounds";
    const raceResult = race ? raceResultOf(event.raceResult) : null;
    /** Each outcome's market and key, for the price a race bet is paid at. */
    const outcomeOf = new Map(event.markets.flatMap((market) => market.selections.map((s) => [s.id, { market: market.key, key: s.key }] as const)));

    const record = goalsOf(event.resultGoals);
    // Live bets on a finished football match: placed after a goal (or, on a cards market, a card) the site hadn't
    // shown yet, they're void (bets/late.ts). They wait for the match's timeline, LATE_CHECK_WAIT_MS at most;
    // after that they're checked on when the site saw each score alone.
    const timeline = timelineOf(event.lateCheck);
    const seen = await this.seenScores(event.id);
    const finishedAt = event.finishedAt ?? new Date(event.startsAt.getTime() + 2 * 3_600_000);
    const stopWaiting = Date.now() - finishedAt.getTime() > LATE_CHECK_WAIT_MS;
    const marketOf = new Map(event.markets.flatMap((market) => market.selections.map((s) => [s.id, market.key] as const)));
    const pickOf = new Map(event.markets.flatMap((market) => market.selections.map((s) => [s.id, s.key] as const)));
    const result = event.resultHome !== null && event.resultAway !== null ? { home: event.resultHome, away: event.resultAway } : null;
    const lateFor = (live: Prisma.JsonValue | null, placedAt: Date, selectionId: string): "wait" | LateDecision | null => {
      const state = liveStateOf(live);
      if (!state || event.sport !== "football" || event.status !== EventStatus.COMPLETED) return null;
      if (!timeline && !stopWaiting) return "wait";
      // Past the wait without a timeline, a later goal nothing can time voids the bet rather than letting it be paid.
      return settled(lateDecision({ state, placedAt, marketKey: marketOf.get(selectionId) ?? "", selectionKey: pickOf.get(selectionId), timeline, seen, result, cornerMarks: cornerMarksOf(event.matchCentre) }));
    };
    /** Late live bets, told to their Players as voided rather than settled. */
    const late: Change[] = [];
    const grades = new Map<string, SelectionResult | null>();
    // Goal-event outcomes graded before a score correction that can't be graded now
    // (the goals saved for the old score were dropped): their bets go back to open,
    // so the goals are fetched again and they settle on the new score, or wait for Super Admin.
    const reopen = new Set<string>();
    for (const market of event.markets) {
      const marketNames = market.selections.map((s) => s.name);
      for (const selection of market.selections) {
        let grade: SelectionResult | null = null;
        if (event.status === EventStatus.CANCELLED) grade = SelectionResult.VOID;
        // A pick taken off its market is void whatever the score (races grade their own non-runners below).
        else if (selection.withdrawn && !race) grade = SelectionResult.VOID;
        // An outcome Super Admin settled by hand stays as they set it.
        else if (selection.resultSource === "manual") grade = selection.result;
        else if (race) grade = event.status === EventStatus.COMPLETED ? gradeRace(market.key, selection.key, raceResult, selection.withdrawn) : null;
        else if (event.sport === "mma") grade = event.status === EventStatus.COMPLETED ? gradeFight(market.key, selection.key, fightResultOf(event.fightResult)) : null;
        else if (event.sport === "tennis") grade = event.status === EventStatus.COMPLETED ? gradeTennis(market.key, selection.key, tennisResultOf(event.fightResult)) : null;
        // Volleyball settles on the sets won, and the points markets on every set's points.
        else if (event.sport === "volleyball") grade = event.status === EventStatus.COMPLETED && event.resultHome !== null && event.resultAway !== null ? gradeVolleyball(market.key, selection.key, event.resultHome, event.resultAway, volleyballResultOf(event.fightResult)) : null;
        // Basketball and the NFL settle on the final score, overtime included.
        else if (POINTS_SPORTS.has(event.sport)) grade = event.status === EventStatus.COMPLETED && event.resultHome !== null && event.resultAway !== null ? gradeBasketball(market.key, selection.key, event.resultHome, event.resultAway, periodsResultOf(event.fightResult)) : null;
        // Extra time and penalties settle on extra time's own goals and the shootout (extra-time.ts).
        else if (isExtraTimeMarket(market.key)) grade = event.status === EventStatus.COMPLETED && event.resultHome !== null && event.resultAway !== null ? gradeExtraTime(market.key, selection.key, extraTimeResultOf(event)) : null;
        else if (event.status === EventStatus.COMPLETED && event.resultHome !== null && event.resultAway !== null) {
          const half = event.resultHalfHome !== null && event.resultHalfAway !== null ? { home: event.resultHalfHome, away: event.resultHalfAway } : null;
          grade = gradeSelection(market.key, selection.key, event.resultHome, event.resultAway, half, statsOf(event), { record, selectionName: selection.name, marketNames });
        }
        grades.set(selection.id, grade);
        if (grade !== null && grade !== selection.result) {
          await this.prisma.selection.update({ where: { id: selection.id }, data: { result: grade } });
        } else if (regrade && grade === null && selection.result !== null && isGoalMarket(market.key) && event.status === EventStatus.COMPLETED) {
          reopen.add(selection.id);
          await this.prisma.selection.update({ where: { id: selection.id }, data: { result: null } });
        }
      }
    }

    const bets = await this.prisma.bet.findMany({
      where: {
        selectionId: { in: [...grades.keys()] },
        ...(regrade ? { voidReason: null } : { status: BetStatus.OPEN }),
      },
      select: { ...movable, odds: true, spCap: true, spMargin: true, selectionId: true, live: true, placedAt: true },
    });
    const changes: Change[] = [];
    for (const bet of bets) {
      const lateness = lateFor(bet.live, bet.placedAt, bet.selectionId!);
      if (lateness === "wait") continue;
      if (lateness) await this.noteLate({ kind: "bet", id: bet.id, betId: bet.id, playerId: bet.playerId, live: bet.live, eventId: event.id, eventName: event.name, stake: Number(bet.stake) }, lateness, "settlement", actorId);
      if (lateness?.late) {
        const change = await this.move(bet, BetStatus.VOID, bet.stake, lateness.reason, actorId);
        if (change) late.push({ ...change, eventName: event.name });
        continue;
      }
      // A race bet paid at the starting price: its price is known once the result (with the SP or dividend) is in.
      if (bet.spCap !== null) {
        const grade = grades.get(bet.selectionId!);
        if (!grade) continue;
        const outcome = outcomeOf.get(bet.selectionId!)!;
        const price = grade === SelectionResult.WON ? raceSettlePrice(outcome.market, outcome.key, raceResult, Number(bet.spMargin ?? 0), Number(bet.spCap)) : null;
        // Won, but the feed hasn't sent the price yet: it waits.
        if (grade === SelectionResult.WON && price === null) continue;
        const odds = price === null ? null : new Prisma.Decimal(price.toFixed(2));
        if (!(odds === null ? bet.odds === null : bet.odds?.equals(odds))) await this.prisma.bet.update({ where: { id: bet.id }, data: { odds } });
        const status = grade as BetStatus;
        const change = await this.move(bet, status, payoutFor(status, bet.stake, odds ?? new Prisma.Decimal(0)), null, actorId);
        if (change) changes.push({ ...change, eventName: event.name });
        continue;
      }
      if (reopen.has(bet.selectionId!) && bet.status !== BetStatus.OPEN) {
        const change = await this.move(bet, BetStatus.OPEN, new Prisma.Decimal(0), null, actorId);
        if (change) changes.push({ ...change, eventName: event.name });
        continue;
      }
      const grade = grades.get(bet.selectionId!);
      if (!grade || bet.odds === null) continue;
      const status = grade as BetStatus;
      const change = await this.move(bet, status, payoutFor(status, bet.stake, bet.odds), null, actorId);
      if (change) changes.push({ ...change, eventName: event.name });
    }

    // Accumulator legs on this match: record each leg's result, then work
    // out the whole bet again from all its legs.
    const legs = await this.prisma.betLeg.findMany({
      where: { selectionId: { in: [...grades.keys()] }, voidReason: null, bet: { voidReason: null } },
      select: { id: true, selectionId: true, result: true, betId: true, live: true, bet: { select: { placedAt: true, playerId: true } } },
    });
    const touched = new Set<string>();
    for (const leg of legs) {
      const lateness = lateFor(leg.live, leg.bet.placedAt, leg.selectionId);
      if (lateness === "wait") continue;
      if (lateness) await this.noteLate({ kind: "leg", id: leg.id, betId: leg.betId, playerId: leg.bet.playerId, live: leg.live, eventId: event.id, eventName: event.name }, lateness, "settlement", actorId);
      if (lateness?.late) {
        await this.prisma.betLeg.update({ where: { id: leg.id }, data: { result: SelectionResult.VOID, voidReason: lateness.reason } });
        touched.add(leg.betId);
        continue;
      }
      if (reopen.has(leg.selectionId) && leg.result !== null) {
        await this.prisma.betLeg.update({ where: { id: leg.id }, data: { result: null } });
        touched.add(leg.betId);
        continue;
      }
      const grade = grades.get(leg.selectionId);
      if (!grade) continue;
      if (grade !== leg.result) await this.prisma.betLeg.update({ where: { id: leg.id }, data: { result: grade } });
      touched.add(leg.betId);
    }
    changes.push(...(await this.resettleAccumulators([...touched], regrade, actorId)));

    await this.announce(changes, regrade ? "corrected" : "settled");
    if (late.length > 0) {
      this.logger.warn(`${late.length} late live bet(s) on ${event.name} voided: ${late.map((change) => `${change.betId ?? "?"} (${change.voidReason ?? "late"})`).join(", ")}`);
      await this.announce(late, "voided");
    }
    return [...changes, ...late];
  }

  /** When the site first saw each score of a match (GoalSeen), for the late check. */
  /**
   * When we first knew of each score on a match: our own feed's sightings
   * (GoalSeen) and a faster source's (EarlyGoal, SportScore), the earlier of
   * the two for each score. A bet placed after that, on a score without it,
   * was placed after a goal we could have shown.
   */
  private async seenScores(eventId: string): Promise<SeenScore[]> {
    const [ours, early] = await Promise.all([
      this.prisma.goalSeen.findMany({ where: { eventId }, select: { homeScore: true, awayScore: true, seenAt: true } }),
      this.prisma.earlyGoal.findMany({ where: { eventId }, select: { homeScore: true, awayScore: true, seenAt: true } }),
    ]);
    const first = new Map<string, SeenScore>();
    for (const row of [...ours, ...early]) {
      const key = `${row.homeScore}:${row.awayScore}`;
      const was = first.get(key);
      if (!was || row.seenAt < was.seenAt) first.set(key, { home: row.homeScore, away: row.awayScore, seenAt: row.seenAt });
    }
    return [...first.values()];
  }

  /**
   * Keeps the late check's decision on a live bet (or accumulator pick) with
   * it, and logs it: every void with its reason, and each bet that stands
   * with what it was checked against. A void goes in the audit log too.
   */
  private async noteLate(
    target: { kind: "bet" | "leg"; id: string; betId: string; playerId: string; live: Prisma.JsonValue | null; eventId: string; eventName: string; stake?: number },
    decision: LateDecision,
    when: LateRecord["when"],
    actorId: string | null,
    /** "record": keep it on the bet (and a void in the audit log); "dry-run" and "log": only log it. */
    mode: "record" | "dry-run" | "log" = "record",
  ) {
    const what = `${target.kind === "leg" ? `accumulator pick ${target.id} of bet` : "bet"} ${target.betId} on ${target.eventName}`;
    const tag = `${when}${mode === "dry-run" ? ", dry run" : ""}`;
    if (decision.late) this.logger.warn(`Late check (${tag}): ${what} is void, ${decision.reason}: ${decision.detail}`);
    else this.logger.log(`Late check (${tag}): ${what} stands: ${decision.detail}`);
    if (mode !== "record") return;
    const late: LateRecord = { ...decision, checkedAt: new Date().toISOString(), when };
    const live = { ...((target.live as Record<string, unknown> | null) ?? {}), late } as Prisma.InputJsonValue;
    if (target.kind === "bet") await this.prisma.bet.update({ where: { id: target.id }, data: { live } });
    else await this.prisma.betLeg.update({ where: { id: target.id }, data: { live } });
    // Only a new void goes in the audit log: a re-check that upholds a void already made moves no money, so it isn't logged again.
    const before = ((target.live as { late?: { late?: boolean; reason?: string | null } } | null)?.late) ?? null;
    if (decision.late && !(before?.late && before.reason === decision.reason)) {
      await this.audit.log({
        actorId,
        action: "bet.void_late",
        targetId: target.playerId,
        metadata: {
          betId: target.betId,
          ...(target.kind === "leg" ? { legId: target.id } : {}),
          // A single's stake comes back; an accumulator pick is taken out and the rest of the bet settles without it.
          ...(target.stake !== undefined ? { amount: target.stake } : {}),
          eventId: target.eventId,
          event: target.eventName,
          reason: decision.reason,
          detail: decision.detail,
          when,
        },
      });
    }
  }

  /**
   * The late check on a match that's still live, as soon as the site sees a
   * goal (OddsSyncService.onGoalSeen): open live bets on it placed on a score
   * without that goal, in the goal's window (bets/late.ts), are void now
   * rather than at full time. `timeline` is the feed's timeline so far, if it
   * could be fetched and has the goal; without it, only when the site saw the
   * goal counts. Settlement checks again at full time.
   */
  async voidLateOnArrival(eventId: string, timeline: LateTimeline | null): Promise<Change[]> {
    const event = await this.prisma.event.findUnique({ where: { id: eventId }, select: { id: true, name: true, sport: true, status: true, matchCentre: true } });
    if (!event || event.sport !== "football" || event.status !== EventStatus.LIVE) return [];
    const seen = await this.seenScores(eventId);
    this.logger.log(`Late check on arrival for ${event.name}: scores seen ${seen.map((row) => `${row.home}–${row.away} at ${row.seenAt.toISOString()}`).join(", ") || "none"}; ${timeline ? `feed timeline with ${timeline.goals.length} goal(s)` : "no feed timeline"}`);
    // A timeline that doesn't have every goal the site saw yet would miss the new one.
    const latest = seen.reduce((top, row) => (row.home + row.away > top ? row.home + row.away : top), 0);
    const usable = timeline && timeline.goals.length >= latest ? timeline : null;
    const onMatch = { market: { eventId } } satisfies Prisma.SelectionWhereInput;
    const bets = await this.prisma.bet.findMany({
      where: { status: BetStatus.OPEN, voidReason: null, live: { not: Prisma.DbNull }, selection: onMatch },
      select: { ...movable, live: true, placedAt: true, selection: { select: { key: true, market: { select: { key: true } } } } },
    });
    const legs = await this.prisma.betLeg.findMany({
      where: { result: null, voidReason: null, live: { not: Prisma.DbNull }, selection: onMatch, bet: { status: BetStatus.OPEN, voidReason: null } },
      select: { id: true, betId: true, live: true, selection: { select: { key: true, market: { select: { key: true } } } }, bet: { select: { placedAt: true, playerId: true } } },
    });
    const changes: Change[] = [];
    for (const bet of bets) {
      const state = liveStateOf(bet.live);
      if (!state) continue;
      const decision = lateDecision({ state, placedAt: bet.placedAt, marketKey: bet.selection!.market.key, selectionKey: bet.selection!.key, timeline: usable, seen, cornerMarks: cornerMarksOf(event.matchCentre) });
      // A bet that stands now is only logged: it's checked again, and recorded, at full time with the whole timeline.
      if (!decision.late) {
        await this.noteLate({ kind: "bet", id: bet.id, betId: bet.id, playerId: bet.playerId, live: bet.live, eventId, eventName: event.name, stake: Number(bet.stake) }, decision, "arrival", null, "log");
        continue;
      }
      await this.noteLate({ kind: "bet", id: bet.id, betId: bet.id, playerId: bet.playerId, live: bet.live, eventId, eventName: event.name, stake: Number(bet.stake) }, decision, "arrival", null);
      const change = await this.move(bet, BetStatus.VOID, bet.stake, decision.reason, null);
      if (change) changes.push({ ...change, eventName: event.name });
    }
    await this.announce(changes, "voided");
    const touched: string[] = [];
    for (const leg of legs) {
      const state = liveStateOf(leg.live);
      if (!state) continue;
      const decision = lateDecision({ state, placedAt: leg.bet.placedAt, marketKey: leg.selection.market.key, selectionKey: leg.selection.key, timeline: usable, seen, cornerMarks: cornerMarksOf(event.matchCentre) });
      if (!decision.late) {
        await this.noteLate({ kind: "leg", id: leg.id, betId: leg.betId, playerId: leg.bet.playerId, live: leg.live, eventId, eventName: event.name }, decision, "arrival", null, "log");
        continue;
      }
      await this.noteLate({ kind: "leg", id: leg.id, betId: leg.betId, playerId: leg.bet.playerId, live: leg.live, eventId, eventName: event.name }, decision, "arrival", null);
      await this.prisma.betLeg.update({ where: { id: leg.id }, data: { result: SelectionResult.VOID, voidReason: decision.reason } });
      touched.push(leg.betId);
    }
    const accas = await this.resettleAccumulators([...new Set(touched)], true);
    await this.announce(accas, "corrected");
    return [...changes, ...accas];
  }

  /**
   * Super Admin's late re-check (recheckLate) for a Player by username, bets
   * placed since a time, or one match. The matches' timelines are fetched
   * first if they never came in.
   */
  async recheckLateFor(actor: Actor, input: { player?: string; since?: Date; eventId?: string; dryRun: boolean }) {
    if (!input.player && !input.since && !input.eventId) throw new BadRequestException("Give a Player, a start time or a match to check");
    const player = input.player ? await this.prisma.user.findFirst({ where: { username: input.player, role: Role.PLAYER }, select: { id: true } }) : null;
    if (input.player && !player) throw new NotFoundException(`No Player called ${input.player}`);
    const missing = await this.prisma.event.findMany({
      where: {
        sport: "football",
        status: EventStatus.COMPLETED,
        lateCheck: { equals: Prisma.DbNull },
        ...(input.eventId ? { id: input.eventId } : {}),
        markets: { some: { selections: { some: { bets: { some: { live: { not: Prisma.DbNull }, ...(player ? { playerId: player.id } : {}), ...(input.since ? { placedAt: { gte: input.since } } : {}) } } } } } },
      },
      select: { id: true },
      take: 40,
    });
    if (missing.length > 0) await this.sync?.refreshLateChecks(missing.map((event) => event.id)).catch((error) => this.logger.warn(`Timelines for the late re-check not fetched: ${error instanceof Error ? error.message : String(error)}`));
    return this.recheckLate({ playerId: player?.id, since: input.since, eventIds: input.eventId ? [input.eventId] : undefined, dryRun: input.dryRun, actorId: actor.id });
  }

  /**
   * Looks again at live bets that already settled as won or lost, and voids
   * the late ones (bets/late.ts), taking back what a won one paid over its
   * stake. A live bet the late check voided under an older rule
   * (LATE_RULE_VERSION) that the rule in force lets stand (its late goal
   * didn't help it, say) is put back and settled on the result like any other
   * bet. Run when a match's timeline comes in after its bets settled
   * (OddsSyncService.onTimeline), by the sweep (sweepLate), and by Super
   * Admin. Filters: matches, a Player, bets placed since a date. `dryRun`
   * only says what it would do. Every decision is logged.
   */
  async recheckLate(filter: { eventIds?: string[]; playerId?: string; since?: Date; dryRun?: boolean; actorId?: string | null; /** Only bets the rule in force never decided (sweepLate). */ unchecked?: boolean }) {
    const dryRun = filter.dryRun === true;
    const actorId = filter.actorId ?? null;
    const onEvent = {
      market: { event: { sport: "football", status: EventStatus.COMPLETED, ...(filter.eventIds ? { id: { in: filter.eventIds } } : {}) } },
    } satisfies Prisma.SelectionWhereInput;
    const placed = filter.since ? { placedAt: { gte: filter.since } } : {};
    const player = filter.playerId ? { playerId: filter.playerId } : {};
    const fresh = <T extends { live: Prisma.JsonValue | null }>(rows: T[]) => (filter.unchecked ? rows.filter((row) => !decidedNow(row.live)) : rows);
    // Settled bets, and bets the late check voided under an older rule (never one Super Admin voided by hand).
    const bets = await this.prisma.bet
      .findMany({
        where: {
          live: { not: Prisma.DbNull },
          selection: onEvent,
          OR: [{ status: { in: [BetStatus.WON, BetStatus.LOST] }, voidReason: null }, { status: BetStatus.VOID, voidReason: { in: LATE_REASONS } }],
          ...placed,
          ...player,
        },
        select: { ...movable, voidReason: true, live: true, placedAt: true, selection: { select: { key: true, market: { select: { key: true, eventId: true } } } } },
        orderBy: { placedAt: "desc" },
        take: 500,
      })
      .then((rows) => fresh(rows).filter((row) => row.status !== BetStatus.VOID || !decidedNow(row.live)));
    const legs = await this.prisma.betLeg
      .findMany({
        where: {
          live: { not: Prisma.DbNull },
          selection: onEvent,
          bet: { voidReason: null, ...placed, ...player },
          OR: [{ result: { in: [SelectionResult.WON, SelectionResult.LOST] }, voidReason: null }, { result: SelectionResult.VOID, voidReason: { in: LATE_REASONS } }],
        },
        select: { id: true, betId: true, result: true, voidReason: true, live: true, selection: { select: { key: true, market: { select: { key: true, eventId: true } } } }, bet: { select: { placedAt: true, playerId: true } } },
        orderBy: { bet: { placedAt: "desc" } },
        take: 500,
      })
      .then((rows) => fresh(rows).filter((row) => row.result !== SelectionResult.VOID || !decidedNow(row.live)));
    const eventIds = [...new Set([...bets.map((bet) => bet.selection!.market.eventId), ...legs.map((leg) => leg.selection.market.eventId)])];
    const events = new Map(
      (await this.prisma.event.findMany({ where: { id: { in: eventIds } }, select: { id: true, name: true, lateCheck: true, resultHome: true, resultAway: true, matchCentre: true } })).map((event) => [event.id, event]),
    );
    const seenBy = new Map<string, SeenScore[]>();
    for (const id of eventIds) seenBy.set(id, await this.seenScores(id));
    const decide = (live: Prisma.JsonValue | null, placedAt: Date, marketKey: string, selectionKey: string, eventId: string) => {
      const state = liveStateOf(live);
      const event = events.get(eventId);
      const result = event && event.resultHome !== null && event.resultAway !== null ? { home: event.resultHome, away: event.resultAway } : null;
      // The match is over: a later goal nothing can time voids the bet (settled).
      return state ? settled(lateDecision({ state, placedAt, marketKey, selectionKey, timeline: timelineOf(event?.lateCheck), seen: seenBy.get(eventId) ?? [], result, cornerMarks: cornerMarksOf(event?.matchCentre) })) : null;
    };
    const results: Array<{ betId: string; legId?: string; playerId: string; event: string; status: BetStatus | SelectionResult; void: boolean; reinstated?: boolean; reason: string | null; detail: string; balanceChange: number }> = [];
    const voided: Change[] = [];
    /** Matches with bets put back, settled again once all are back. */
    const resettle = new Set<string>();
    for (const bet of bets) {
      const eventId = bet.selection!.market.eventId;
      const eventName = events.get(eventId)?.name ?? "A match";
      const decision = decide(bet.live, bet.placedAt, bet.selection!.market.key, bet.selection!.key, eventId);
      if (!decision) continue;
      const wasVoided = bet.status === BetStatus.VOID;
      // A late void that the rule in force upholds stays as it is; only its decision is brought up to date.
      if (wasVoided && decision.late) {
        await this.noteLate({ kind: "bet", id: bet.id, betId: bet.id, playerId: bet.playerId, live: bet.live, eventId, eventName, stake: Number(bet.stake) }, decision, "recheck", actorId, dryRun ? "dry-run" : "record");
        results.push({ betId: bet.id, playerId: bet.playerId, event: eventName, status: bet.status, void: true, reason: decision.reason, detail: decision.detail, balanceChange: 0 });
        continue;
      }
      // A late void the rule in force no longer upholds is put back only by Super Admin's own re-check: the automatic
      // sweep never turns a voided bet into a paid one. It stays void, and is listed for Super Admin to look at.
      if (wasVoided && !actorId) {
        this.logger.warn(`Late check (sweep): bet ${bet.id} on ${eventName} was voided (${bet.voidReason}) under an older rule and would stand now: left void for Super Admin's re-check`);
        results.push({ betId: bet.id, playerId: bet.playerId, event: eventName, status: bet.status, void: false, reason: decision.reason, detail: decision.detail, balanceChange: 0 });
        continue;
      }
      await this.noteLate({ kind: "bet", id: bet.id, betId: bet.id, playerId: bet.playerId, live: bet.live, eventId, eventName, stake: Number(bet.stake) }, decision, "recheck", actorId, dryRun ? "dry-run" : "record");
      let balanceChange = 0;
      if (wasVoided) {
        // Voided under an older rule, standing under this one: back to open (the refunded stake comes back off the balance), then settled.
        balanceChange = -Number(bet.payout);
        if (!dryRun && (await this.move(bet, BetStatus.OPEN, new Prisma.Decimal(0), null, actorId, true))) {
          resettle.add(eventId);
          await this.audit.log({ actorId, action: "bet.reinstate_late", targetId: bet.playerId, metadata: { betId: bet.id, amount: Number(bet.stake), eventId, event: eventName, previousReason: bet.voidReason } });
        }
        this.logger.warn(`Late check (recheck${dryRun ? ", dry run" : ""}): bet ${bet.id} on ${eventName} was voided (${bet.voidReason}) under an older rule and stands now: ${dryRun ? "would be put" : "put"} back and settled on the result`);
      } else if (decision.late) {
        balanceChange = Number(bet.stake.sub(bet.payout));
        if (!dryRun) {
          const change = await this.move(bet, BetStatus.VOID, bet.stake, decision.reason, actorId);
          if (change) voided.push({ ...change, eventName });
        }
      }
      results.push({ betId: bet.id, playerId: bet.playerId, event: eventName, status: bet.status, void: !wasVoided && decision.late, ...(wasVoided ? { reinstated: true } : {}), reason: decision.reason, detail: decision.detail, balanceChange });
    }
    if (!dryRun) await this.announce(voided, "voided");
    const touched = new Set<string>();
    for (const leg of legs) {
      const eventId = leg.selection.market.eventId;
      const eventName = events.get(eventId)?.name ?? "A match";
      const decision = decide(leg.live, leg.bet.placedAt, leg.selection.market.key, leg.selection.key, eventId);
      if (!decision) continue;
      const wasVoided = leg.result === SelectionResult.VOID;
      // As for single bets: only Super Admin's re-check puts a late-voided leg back.
      if (wasVoided && !decision.late && !actorId) continue;
      await this.noteLate({ kind: "leg", id: leg.id, betId: leg.betId, playerId: leg.bet.playerId, live: leg.live, eventId, eventName }, decision, "recheck", actorId, dryRun ? "dry-run" : "record");
      if (wasVoided && !decision.late) {
        // Back to waiting for its result, which settling the match again gives it.
        if (!dryRun) {
          await this.prisma.betLeg.update({ where: { id: leg.id }, data: { result: null, voidReason: null } });
          resettle.add(eventId);
          await this.audit.log({ actorId, action: "bet.reinstate_late", targetId: leg.bet.playerId, metadata: { betId: leg.betId, legId: leg.id, eventId, event: eventName, previousReason: leg.voidReason } });
        }
      } else if (!wasVoided && decision.late && !dryRun) {
        await this.prisma.betLeg.update({ where: { id: leg.id }, data: { result: SelectionResult.VOID, voidReason: decision.reason } });
        touched.add(leg.betId);
      }
      results.push({ betId: leg.betId, legId: leg.id, playerId: leg.bet.playerId, event: eventName, status: leg.result!, void: !wasVoided && decision.late, ...(wasVoided && !decision.late ? { reinstated: true } : {}), reason: decision.reason, detail: decision.detail, balanceChange: 0 });
    }
    const accas = dryRun ? [] : await this.resettleAccumulators([...touched], true, actorId);
    if (!dryRun) await this.announce(accas, "corrected");
    for (const change of accas) {
      for (const row of results) if (row.legId && row.betId === change.betId) row.balanceChange = Number(change.delta);
    }
    // Bets put back are settled on the match's result like any other (and the late check, under the rule in force, lets them stand).
    for (const eventId of resettle) {
      const changes = await this.settleEvent(eventId, true, actorId);
      for (const change of changes) for (const row of results) if (row.reinstated && row.betId === change.betId) row.balanceChange += Number(change.delta);
    }
    const voids = results.filter((row) => row.void);
    const reinstated = results.filter((row) => row.reinstated).length;
    if (voids.length > 0 || reinstated > 0 || actorId) {
      this.logger.warn(`Late re-check${dryRun ? " (dry run)" : ""}: ${results.length} live bet(s) checked, ${voids.length} void, ${reinstated} put back`);
    }
    if (actorId) await this.audit.log({ actorId, action: "bet.recheck_late", metadata: { dryRun, playerId: filter.playerId ?? null, since: filter.since?.toISOString() ?? null, checked: results.length, voided: voids.length, reinstated } });
    return { dryRun, checked: results.length, voided: voids.length, reinstated, bets: results };
  }

  /**
   * Settles accumulators and bet builders from their legs. Without `regrade`
   * only open ones move (a lost one is final until a result is corrected);
   * with it, a settled one can move again, even back to open. A builder pays
   * at its own locked price, and a void pick refunds it (see builder.ts).
   */
  private async resettleAccumulators(betIds: string[], regrade: boolean, actorId: string | null = null): Promise<Change[]> {
    if (betIds.length === 0) return [];
    const bets = await this.prisma.bet.findMany({
      where: { id: { in: betIds }, voidReason: null, ...(regrade ? {} : { status: BetStatus.OPEN }) },
      select: { ...movable, kind: true, odds: true, system: true, legs: { orderBy: { sortOrder: "asc" }, select: { odds: true, result: true } } },
    });
    const changes: Change[] = [];
    for (const bet of bets) {
      if (bet.kind === BetKind.SYSTEM) {
        const info = bet.system as { sizes: number[]; lineStake: number };
        const outcome = systemOutcome(bet.legs, info.sizes, new Prisma.Decimal(info.lineStake));
        const change = await this.move(bet, BetStatus[outcome.status], outcome.payout, null, actorId);
        if (change) changes.push({ ...change, eventName: bet.description ?? "System", accumulator: true, system: { won: outcome.won, lines: outcome.lines } });
        continue;
      }
      const outcome = bet.kind === BetKind.BUILDER ? { status: BetStatus[builderOutcome(bet.legs)], odds: bet.odds ?? new Prisma.Decimal(1) } : accumulatorOutcome(bet.legs);
      const payout = outcome.status === BetStatus.OPEN ? new Prisma.Decimal(0) : payoutFor(outcome.status, bet.stake, outcome.odds);
      const change = await this.move(bet, outcome.status, payout, null, actorId);
      if (change) changes.push({ ...change, eventName: bet.description ?? "Accumulator", accumulator: true, builder: bet.kind === BetKind.BUILDER });
    }
    return changes;
  }

  /** Super Admin: sets the score bets settle on, and re-settles the match. */
  async correctResult(
    actor: Actor,
    eventId: string,
    home: number,
    away: number,
    half: { home: number; away: number } | null = null,
    stats: { cornersHome: number; cornersAway: number; cardsHome: number; cardsAway: number } | null = null,
  ) {
    if (half && (half.home > home || half.away > away)) throw new BadRequestException("The half-time score can't be higher than the full-time score");
    const event = await this.prisma.event.findUnique({
      where: { id: eventId },
      select: { id: true, name: true, sport: true, status: true, startsAt: true, resultHome: true, resultAway: true, resultHalfHome: true, resultHalfAway: true, fightResult: true },
    });
    if (!event) throw new NotFoundException("Match not found");
    if (event.sport === "greyhounds") throw new BadRequestException("A race has no score. Settle its picks one by one, or void the race.");
    if (event.sport === "mma") throw new BadRequestException("A fight has no score. Settle its picks one by one, or void the fight.");
    if (event.sport === "tennis") throw new BadRequestException("A tennis match is settled on its sets. Settle its picks one by one, or void the match.");
    // A basketball or NFL game is corrected by its final score alone: there's no half-time score, corners or cards to enter.
    // The quarters the feed sent stay for the period markets while they still add up to it; otherwise those picks wait for Super Admin.
    let periodsStale = false;
    if (POINTS_SPORTS.has(event.sport)) {
      half = null;
      stats = null;
      const periods = periodsResultOf(event.fightResult);
      const sum = periods ? [...periods.quarters, periods.overtime ?? [0, 0]].reduce((t, [h, a]) => ({ home: t.home + h, away: t.away + a }), { home: 0, away: 0 }) : null;
      periodsStale = sum !== null && (sum.home !== home || sum.away !== away);
    } else if (event.sport === "volleyball") {
      // A volleyball result is the sets won. The set points the feed sent stay while their winners still add up to it.
      half = null;
      stats = null;
      if (home === away || Math.max(home, away) !== 3 || home > 3 || away > 3) throw new BadRequestException("A volleyball result is the sets won: 3–0, 3–1, 3–2, or the other way round");
      const sets = volleyballResultOf(event.fightResult)?.sets ?? null;
      const homeSets = sets ? sets.filter(([h, a]) => h > a).length : 0;
      periodsStale = sets !== null && (homeSets !== home || sets.length - homeSets !== away);
    } else if (home > 99 || away > 99) throw new BadRequestException("A football or handball score can't be more than 99");
    if (event.startsAt > new Date()) throw new BadRequestException("This match hasn't started yet");
    if (event.status === EventStatus.CANCELLED) throw new BadRequestException("This match was cancelled and its bets refunded");
    await this.prisma.event.update({
      where: { id: eventId },
      // Without a half-time score the one already stored stays, unless it no longer fits the new full-time score.
      data: {
        resultHome: home,
        resultAway: away,
        ...(half
          ? { resultHalfHome: half.home, resultHalfAway: half.away }
          : (event.resultHalfHome ?? 0) > home || (event.resultHalfAway ?? 0) > away
            ? { resultHalfHome: null, resultHalfAway: null }
            : {}),
        ...(stats
          ? {
              resultCornersHome: stats.cornersHome,
              resultCornersAway: stats.cornersAway,
              resultCardsHome: stats.cardsHome,
              resultCardsAway: stats.cardsAway,
              statsSource: "manual",
            }
          : {}),
        ...(periodsStale ? { fightResult: Prisma.DbNull, resultHalfHome: null, resultHalfAway: null } : {}),
        resultSource: "manual",
        status: EventStatus.COMPLETED,
        // A different score makes the goals saved for the old one useless: they're fetched again.
        ...(event.resultHome !== home || event.resultAway !== away ? { resultGoals: Prisma.DbNull, goalsCheckedAt: null } : {}),
      },
    });
    const changes = await this.settleEvent(eventId, true, actor.id);
    await this.audit.log({
      actorId: actor.id,
      action: "bet.result_correct",
      metadata: { eventId, event: event.name, from: event.resultHome === null ? null : `${event.resultHome}-${event.resultAway}`, to: `${home}-${away}`, halfTime: half ? `${half.home}-${half.away}` : undefined, stats: stats ?? undefined, betsChanged: changes.length },
    });
    return { eventId, result: { home, away }, betsChanged: changes.length };
  }

  /**
   * Super Admin: settles one outcome of a finished match by hand, for picks
   * the feed can't settle (a goalscorer whose name matches no one for sure,
   * statistics the feed never sent). Settlement keeps this result from then
   * on, and the match's bets are settled again.
   */
  async settleSelection(actor: Actor, selectionId: string, result: SelectionResult) {
    const selection = await this.prisma.selection.findUnique({
      where: { id: selectionId },
      select: { id: true, key: true, name: true, result: true, market: { select: { key: true, name: true, event: { select: { id: true, name: true, sport: true, status: true, resultHome: true, raceResult: true } } } } },
    });
    if (!selection) throw new NotFoundException("Pick not found");
    const event = selection.market.event;
    if (event.sport === "greyhounds") {
      if (event.status !== EventStatus.COMPLETED) throw new BadRequestException("This race hasn't got its final result yet");
      // A winning race bet is paid at the SP or dividend, so it can only be settled as won once the feed has sent it.
      if (result === SelectionResult.WON && raceSettlePrice(selection.market.key, selection.key, raceResultOf(event.raceResult), 0, Number.MAX_SAFE_INTEGER) === null) {
        throw new BadRequestException(
          selection.market.key === RACE_WINNER
            ? "The starting price isn't known yet, so this can't be settled as won"
            : selection.market.key === RACE_TRICAST
              ? "The tricast dividend isn't known yet, so this can't be settled as won"
              : "The forecast dividend isn't known yet, so this can't be settled as won",
        );
      }
    } else if (event.sport === "mma") {
      if (event.status !== EventStatus.COMPLETED) throw new BadRequestException("This fight hasn't got its result yet");
    } else if (event.sport === "tennis") {
      if (event.status !== EventStatus.COMPLETED) throw new BadRequestException("This match hasn't got its result yet");
    } else if (event.status !== EventStatus.COMPLETED || event.resultHome === null) throw new BadRequestException("Set the match's result first");
    await this.prisma.selection.update({ where: { id: selectionId }, data: { result, resultSource: "manual" } });
    const changes = await this.settleEvent(event.id, true, actor.id);
    await this.audit.log({
      actorId: actor.id,
      action: "bet.selection_result",
      metadata: { eventId: event.id, event: event.name, market: selection.market.name, selection: selection.name, from: selection.result, to: result, betsChanged: changes.length },
    });
    return { selectionId, result, betsChanged: changes.length };
  }

  /** Super Admin: voids one bet and refunds the stake, whatever state it's in. */
  async voidBet(actor: Actor, betId: string, reason: string) {
    const bet = await this.prisma.bet.findUnique({
      where: { id: betId },
      select: { ...movable, voidReason: true },
    });
    if (!bet) throw new NotFoundException("Bet not found");
    if (bet.status === BetStatus.VOID && bet.voidReason) throw new BadRequestException("This bet is already void");
    const change = await this.move(bet, BetStatus.VOID, bet.stake, reason, actor.id);
    if (!change) throw new BadRequestException("This bet changed while you were voiding it. Refresh and try again.");
    await this.announce([{ ...change, eventName: bet.description ?? "A bet", voidReason: reason }], "voided");
    await this.audit.log({ actorId: actor.id, action: "bet.void", targetId: bet.playerId, metadata: { betId, reason, from: bet.status, refund: Number(change.delta) } });
    const updated = await this.prisma.bet.findUniqueOrThrow({ where: { id: betId }, select: { id: true, status: true, payout: true } });
    return { id: updated.id, status: updated.status, payout: Number(updated.payout) };
  }

  /** Super Admin: voids every bet on a match and stops new ones. */
  async voidEvent(actor: Actor, eventId: string, reason: string) {
    const event = await this.prisma.event.findUnique({ where: { id: eventId }, select: { id: true, name: true } });
    if (!event) throw new NotFoundException("Match not found");
    await this.prisma.event.update({ where: { id: eventId }, data: { suspended: true } });
    const bets = await this.prisma.bet.findMany({
      where: { selection: { market: { eventId } }, voidReason: null },
      select: movable,
    });
    const changes: Change[] = [];
    for (const bet of bets) {
      const change = await this.move(bet, BetStatus.VOID, bet.stake, reason, actor.id);
      if (change) changes.push({ ...change, eventName: event.name, voidReason: reason });
    }
    // In an accumulator only this match's pick is voided; the rest still counts.
    const legs = await this.prisma.betLeg.findMany({ where: { selection: { market: { eventId } }, voidReason: null }, select: { id: true, betId: true } });
    for (const leg of legs) await this.prisma.betLeg.update({ where: { id: leg.id }, data: { result: SelectionResult.VOID, voidReason: reason } });
    const accaChanges = await this.resettleAccumulators([...new Set(legs.map((leg) => leg.betId))], true, actor.id);
    changes.push(...accaChanges);
    await this.announce(changes, "voided");
    await this.audit.log({ actorId: actor.id, action: "bet.void_event", metadata: { eventId, event: event.name, reason, bets: changes.length } });
    return { eventId, betsVoided: changes.length };
  }

  /**
   * Matches with bets on them, newest first. Super Admin sees every bet, to
   * settle by hand; with `teamOf`, only that Owner's or Manager's Players'
   * bets are counted (Players they created, plus their Managers' Players).
   */
  async adminEvents(teamOf?: string) {
    const team = teamOf ? Prisma.sql`WHERE p.parent_id = ${teamOf} OR pm.parent_id = ${teamOf}` : Prisma.empty;
    const rows = await this.prisma.$queryRaw<Array<{ event_id: string; open: bigint; total: bigint; staked: Prisma.Decimal; open_staked: Prisma.Decimal }>>`
      SELECT m.event_id,
             COUNT(*) FILTER (WHERE b.status = 'OPEN') AS open,
             COUNT(*) AS total,
             COALESCE(SUM(b.stake), 0) AS staked,
             COALESCE(SUM(b.stake) FILTER (WHERE b.status = 'OPEN'), 0) AS open_staked
      FROM bets b
      JOIN users p ON p.id = b.player_id
      LEFT JOIN users pm ON pm.id = p.parent_id
      LEFT JOIN bet_legs l ON l.bet_id = b.id
      JOIN selections s ON s.id = COALESCE(l.selection_id, b.selection_id)
      JOIN markets m ON m.id = s.market_id
      ${team}
      GROUP BY m.event_id
    `;
    const stats = new Map(rows.map((r) => [r.event_id, r]));
    const events = await this.prisma.event.findMany({
      where: { id: { in: [...stats.keys()] } },
      orderBy: { startsAt: "desc" },
      take: 100,
      select: { id: true, sport: true, name: true, league: true, startsAt: true, status: true, homeScore: true, awayScore: true, resultHome: true, resultAway: true, resultHalfHome: true, resultHalfAway: true, resultCornersHome: true, resultCornersAway: true, resultCardsHome: true, resultCardsAway: true, statsSource: true, extraTime: true, resultSource: true, suspended: true },
    });
    // Outcomes of finished matches that still have open bets: the feed couldn't settle them.
    const finished = events.filter((e) => e.status === EventStatus.COMPLETED && (e.resultHome !== null || e.sport !== "football")).map((e) => e.id);
    const openPick = { OR: [{ bets: { some: { status: BetStatus.OPEN } } }, { legs: { some: { result: null, voidReason: null, bet: { voidReason: null } } } }] };
    const stuck =
      finished.length === 0
        ? []
        : await this.prisma.selection.findMany({
            // A race pick can also be graded (won) but wait for its starting price.
            where: { AND: [{ OR: [{ result: null }, { market: { event: { sport: "greyhounds" } } }] }, openPick], market: { eventId: { in: finished } } },
            select: { id: true, name: true, market: { select: { eventId: true, name: true } }, _count: { select: { bets: { where: { status: BetStatus.OPEN } }, legs: { where: { result: null } } } } },
            take: 500,
          });
    const waitingBy = new Map<string, Array<{ selectionId: string; market: string; name: string; bets: number }>>();
    for (const pick of stuck) {
      const list = waitingBy.get(pick.market.eventId) ?? [];
      list.push({ selectionId: pick.id, market: pick.market.name, name: pick.name, bets: pick._count.bets + pick._count.legs });
      waitingBy.set(pick.market.eventId, list);
    }
    const now = new Date();
    return events.map((event) => {
      const stat = stats.get(event.id)!;
      const open = Number(stat.open);
      return {
        ...event,
        result: event.resultHome === null || event.resultAway === null ? null : { home: event.resultHome, away: event.resultAway },
        halfTime: event.resultHalfHome === null || event.resultHalfAway === null ? null : { home: event.resultHalfHome, away: event.resultHalfAway },
        stats: statsOf(event),
        bets: { open, total: Number(stat.total), staked: Number(stat.staked), openStaked: Number(stat.open_staked) },
        /** Super Admin only: picks of a finished match still waiting for a result, to settle by hand. */
        waiting: teamOf ? [] : waitingBy.get(event.id) ?? [],
        /** Started long ago but still has open bets: the feed hasn't settled it, so it may need a hand. */
        needsAttention: open > 0 && event.startsAt.getTime() < now.getTime() - 3 * 3_600_000,
      };
    });
  }

  /** Recent bets: every Player's for Super Admin (to find one to void), or only the team's with `teamOf`. */
  async adminBets(filter: { status?: BetStatus; player?: string; playerId?: string; eventId?: string }, teamOf?: string) {
    const bets = await this.prisma.bet.findMany({
      where: {
        ...(filter.status ? { status: filter.status } : {}),
        player: {
          AND: [
            teamOf ? teamPlayers(teamOf) : {},
            filter.player ? { username: { contains: filter.player.toLowerCase() } } : {},
            filter.playerId ? { id: filter.playerId } : {},
          ],
        },
        ...(filter.eventId ? { OR: [{ selection: { market: { eventId: filter.eventId } } }, { legs: { some: { selection: { market: { eventId: filter.eventId } } } } }] } : {}),
      },
      orderBy: { placedAt: "desc" },
      take: 100,
      select: { ...betSelectWithPlayer },
    });
    return bets.map(({ player, ...bet }) => ({ ...betView(bet), player }));
  }

  /** Open bets per Player: how many and their total stake. Every Player for Super Admin, only the team's with `teamOf`. */
  async openByPlayer(teamOf?: string): Promise<Record<string, { bets: number; staked: number }>> {
    const groups = await this.prisma.bet.groupBy({
      by: ["playerId"],
      where: { status: BetStatus.OPEN, ...(teamOf ? { player: teamPlayers(teamOf) } : {}) },
      _count: { _all: true },
      _sum: { stake: true },
    });
    return Object.fromEntries(groups.map((g) => [g.playerId, { bets: g._count._all, staked: Number(g._sum.stake ?? 0) }]));
  }

  /**
   * Moves one bet to `status` paying `payout`, and changes the Player's
   * balance by the difference from what it paid before, with a matching
   * entry in their balance ledger and in the settlement journal. `actorId` is
   * Super Admin for a change made by hand, null when the feed settled it.
   * Returns null when nothing changed or someone else moved the bet first.
   *
   * The bet keeps the date it first settled: a later correction is dated in
   * the journal instead, so a week already reported and paid stays as it was.
   */
  private async move(
    bet: MovableBet,
    status: BetStatus,
    payout: Prisma.Decimal,
    voidReason: string | null,
    actorId: string | null = null,
    /** A late void being undone (recheckLate): the bet's void reason goes too. */
    reinstate = false,
  ): Promise<Omit<Change, "eventName"> | null> {
    if (bet.status === status && bet.payout.equals(payout) && !voidReason && !reinstate) return null;
    // A bet voided by hand or by the late check stays void: only Super Admin's own re-check may put it back.
    if (bet.voidReason && status !== BetStatus.VOID && !(reinstate && actorId)) {
      await this.refusePay(bet, status, `the bet was voided (${bet.voidReason})`, actorId);
      return null;
    }
    if (status === BetStatus.WON) {
      const blocked = await this.payBlocked(bet);
      if (blocked) {
        await this.refusePay(bet, status, blocked.reason, actorId);
        // A single on a void pick is refunded instead, the way any void pick is; an accumulator waits for Super Admin.
        if (!blocked.single || bet.status === BetStatus.VOID) return null;
        return this.move(bet, BetStatus.VOID, bet.stake, null, actorId);
      }
    }
    const delta = payout.sub(bet.payout);
    const settledAt = status === BetStatus.OPEN ? { settledAt: null } : bet.status === BetStatus.OPEN || !bet.settledAt ? { settledAt: new Date() } : {};
    const moved = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.bet.updateMany({
        // Also unchanged since it was read: a void that landed meanwhile (by hand or the late check) is never paid over.
        where: { id: bet.id, status: bet.status, payout: bet.payout, voidReason: bet.voidReason },
        data: { status, payout, ...settledAt, ...(voidReason ? { voidReason } : {}), ...(reinstate ? { voidReason: null } : {}) },
      });
      if (updated.count === 0) return false;
      if (!delta.isZero()) {
        await tx.user.update({ where: { id: bet.playerId }, data: { balance: { increment: delta } } });
        await tx.balanceTransaction.create({
          data: {
            toUserId: bet.playerId,
            actorId,
            type: BalanceTransactionType.BET_SETTLEMENT,
            amount: delta,
            reason: ledgerReason(bet.status, status, delta, bet.description ?? null, voidReason, reinstate),
            betId: bet.id,
          },
        });
      }
      await this.journal(tx, bet, status, payout);
      return true;
    });
    return moved ? { betId: bet.id, playerId: bet.playerId, delta, status, voidReason } : null;
  }

  /** Whether a bet about to be settled as won must not be (see payBlockedReason), and whether it's a single. */
  private async payBlocked(bet: MovableBet): Promise<{ reason: string; single: boolean } | null> {
    const pick = { withdrawn: true, result: true, market: { select: { event: { select: { status: true } } } } } satisfies Prisma.SelectionSelect;
    const row = await this.prisma.bet.findUnique({
      where: { id: bet.id },
      select: { voidReason: true, selection: { select: pick }, legs: { select: { result: true, voidReason: true, selection: { select: pick } } } },
    });
    if (!row) return { reason: "the bet no longer exists", single: false };
    const single = row.legs.length === 0;
    const picks = single
      ? row.selection
        ? [{ withdrawn: row.selection.withdrawn, result: row.selection.result, eventStatus: row.selection.market.event.status }]
        : []
      : row.legs.map((leg) => ({ withdrawn: leg.selection.withdrawn, result: leg.selection.result, eventStatus: leg.selection.market.event.status, leg: { result: leg.result, voidReason: leg.voidReason } }));
    if (single && picks.length === 0) return { reason: "it has no pick", single: false };
    const reason = payBlockedReason({ kind: single ? "single" : "multi", voidReason: row.voidReason }, picks);
    return reason ? { reason, single } : null;
  }

  /** A payout the void guard stopped: logged loudly and kept in the audit log, since settlement should never have asked. */
  private async refusePay(bet: MovableBet, status: BetStatus, reason: string, actorId: string | null) {
    this.logger.error(`Refused to settle bet ${bet.id} as ${status}: ${reason}`);
    await this.audit.log({ actorId, action: "bet.pay_refused", targetId: bet.playerId, metadata: { betId: bet.id, from: bet.status, to: status, reason } });
  }

  /** Records in the settlement journal what this move changes in the team's results. */
  private async journal(tx: Prisma.TransactionClient, bet: MovableBet, status: BetStatus, payout: Prisma.Decimal) {
    const before = counted(bet.status, bet.stake, bet.payout);
    const after = counted(status, bet.stake, payout);
    const change = { bets: after.bets - before.bets, stake: after.stake.sub(before.stake), payout: after.payout.sub(before.payout) };
    if (change.bets === 0 && change.stake.isZero() && change.payout.isZero()) return;

    // A bet placed before teams were recorded gets the team its Player has now.
    let team = { ownerId: bet.ownerId, managerId: bet.managerId, ownerRate: bet.ownerRate, managerRate: bet.managerRate };
    if (team.ownerRate === null || team.managerRate === null) {
      team = await teamOf(tx, bet.playerId);
      await tx.bet.update({ where: { id: bet.id }, data: team });
    }
    const row = { betId: bet.id, playerId: bet.playerId, ownerId: team.ownerId, managerId: team.managerId, ownerRate: team.ownerRate ?? 0, managerRate: team.managerRate ?? 0 };

    // Settled before the journal existed and not filled in yet: first record
    // where it stood, on the day it settled, so this move adds only the difference.
    if (before.bets > 0 && (await tx.settlementEntry.count({ where: { betId: bet.id } })) === 0) {
      await tx.settlementEntry.createMany({
        data: [{ id: baseEntryId(bet.id), ...row, ...before, createdAt: bet.settledAt ?? new Date() }],
        skipDuplicates: true,
      });
    }
    await tx.settlementEntry.create({ data: { ...row, ...change } });
  }

  /** Live balances, a refresh of the Player's bets, and one notification per Player per match. */
  private async announce(changes: Change[], kind: "settled" | "corrected" | "voided") {
    if (changes.length === 0) return;
    const players = [...new Set(changes.map((c) => c.playerId))];
    await this.realtime.publishBalances(players);
    for (const playerId of players) await this.realtime.publish(playerId, { type: "bets.changed" });
    const betIds = [...new Set(changes.flatMap((c) => (c.betId ? [c.betId] : [])))];
    const bets = new Map((betIds.length > 0 ? await this.prisma.bet.findMany({ where: { id: { in: betIds } }, select: NOTIFIED_BET }) : []).map((bet) => [bet.id, bet]));

    // Accumulators and bet builders get a message of their own, from where the whole bet now stands.
    for (const change of changes.filter((c) => c.accumulator)) {
      const { playerId, delta, status } = change;
      const back = delta.isNegative() ? ` ${money(delta.abs())} was taken back from your balance.` : "";
      const [title, message] = change.system
        ? status === BetStatus.WON
          ? ["Your system bet paid out", `${change.system.won} of its ${change.system.lines} bets won. ${delta.isPositive() ? `${money(delta)} was added to your balance.` : back.trim()}`.trim()]
          : status === BetStatus.LOST
            ? ["System bet lost", `None of your system bet's ${change.system.lines} bets won.${back}`]
            : status === BetStatus.VOID
              ? ["System bet refunded", `Every pick in your system bet was void, so your stake went back to your balance.${back}`]
              : ["Result corrected", `A result in your system bet was corrected, so it's open again.${back}`]
        : change.builder
        ? status === BetStatus.WON
          ? ["Your bet builder won", delta.isPositive() ? `${money(delta)} was added to your balance.` : back.trim() || "Your bet builder won."]
          : status === BetStatus.LOST
            ? ["Bet builder lost", `Your bet builder lost.${back}`]
            : status === BetStatus.VOID
              ? ["Bet builder refunded", `A pick in your bet builder was void, so your stake went back to your balance.${back}`]
              : ["Result corrected", `A result in your bet builder was corrected, so it's open again.${back}`]
        : status === BetStatus.WON
          ? ["Your accumulator won", delta.isPositive() ? `${money(delta)} was added to your balance.` : back.trim() || "Your accumulator won."]
          : status === BetStatus.LOST
            ? ["Accumulator lost", `Your accumulator lost.${back}`]
            : status === BetStatus.VOID
              ? ["Accumulator refunded", `Every pick in your accumulator was void, so your stake went back to your balance.${back}`]
              : ["Result corrected", `A result in your accumulator was corrected, so it's open again.${back}`];
      const bet = change.betId ? bets.get(change.betId) : undefined;
      await this.notifications.create({
        userId: playerId,
        type: NotificationType.BET_SETTLED,
        severity: status === BetStatus.WON ? NotificationSeverity.SUCCESS : NotificationSeverity.INFO,
        title,
        message,
        deepLink: status === BetStatus.OPEN ? "/dashboard/bet?tab=open" : "/dashboard/bet?tab=settled",
        metadata: {
          bet: change.system ? "system" : change.builder ? "builder" : "accumulator",
          outcome: status,
          amount: Number(delta),
          stake: bet ? Number(bet.stake) : null,
          odds: bet?.odds ? Number(bet.odds) : null,
          picks: bet ? bet._count.legs : null,
          betId: change.betId ?? null,
        },
      });
      if (delta.isNegative()) await this.afterTakingBack(playerId, delta);
    }

    const grouped = new Map<string, Change[]>();
    for (const change of changes.filter((c) => !c.accumulator)) {
      const key = `${change.playerId}\n${change.eventName}`;
      grouped.set(key, [...(grouped.get(key) ?? []), change]);
    }
    for (const group of grouped.values()) {
      const { playerId, eventName } = group[0];
      const delta = group.reduce((sum, c) => sum.add(c.delta), new Prisma.Decimal(0));
      const won = group.filter((c) => c.status === BetStatus.WON).length;
      let title = "Bet settled";
      let message: string;
      if (kind === "voided") {
        title = "Bet voided";
        message =
          group.length === 1
            ? delta.isNegative()
              ? `${eventName}: bet voided (${group[0].voidReason}). Your stake was returned and ${money(delta.abs())} of winnings was taken back.`
              : `${eventName}: bet voided (${group[0].voidReason}). Your stake of ${money(delta)} went back to your balance.`
            : `${eventName}: ${group.length} bets voided (${group[0].voidReason}). ${delta.isNegative() ? `${money(delta.abs())} of winnings was taken back` : `${money(delta)} went back to your balance`}.`;
      } else if (kind === "corrected") {
        title = "Result corrected";
        message = `${eventName}: the result was corrected. ${delta.isZero() ? "Your balance didn't change." : delta.isNegative() ? `${money(delta.abs())} was taken back from your balance.` : `${money(delta)} was added to your balance.`}`;
      } else if (won > 0) {
        title = "You won";
        message = `${eventName}: ${money(delta)} was added to your balance.`;
      } else if (group.every((c) => c.status === BetStatus.VOID)) {
        title = "Bet refunded";
        message = `${eventName} was called off. ${money(delta)} went back to your balance.`;
      } else {
        title = group.length === 1 ? "Bet lost" : "Bets lost";
        message = `${eventName}: ${group.length === 1 ? "your bet lost" : "your bets lost"}.`;
      }
      await this.notifications.create({
        userId: playerId,
        type: NotificationType.BET_SETTLED,
        severity: won > 0 && kind === "settled" ? NotificationSeverity.SUCCESS : NotificationSeverity.INFO,
        title,
        message,
        deepLink: "/dashboard/bet?tab=settled",
        metadata: singlesMetadata(group, kind, won, delta, bets),
      });
      if (delta.isNegative()) await this.afterTakingBack(playerId, delta);
    }
  }

  /** Money came back out of a Player's balance: warn if it's now low, or below zero. */
  private async afterTakingBack(playerId: string, delta: Prisma.Decimal) {
    await this.users.alertLowBalance(playerId, Number(delta.abs()));
    await this.users.alertNegativeBalance(playerId);
  }
}

const betSelectWithPlayer = { ...betSelect, player: { select: { id: true, username: true } } } satisfies Prisma.BetSelect;

/**
 * The details a match's settled singles notification carries, so the page can
 * say which pick won or lost, at what score, and for how much: the outcome
 * (WON when any of them won, VOID when all came back, CORRECTED or LOST), the
 * money that moved, the stake, and the first pick's name, market and odds.
 */
function singlesMetadata(group: Change[], kind: "settled" | "corrected" | "voided", won: number, delta: Prisma.Decimal, bets: Map<string, NotifiedBet>) {
  const found = group.flatMap((change) => (change.betId && bets.has(change.betId) ? [bets.get(change.betId)!] : []));
  const first = found[0];
  const event = first?.selection?.market.event;
  const scored = event && SCORED_SPORTS.has(event.sport) && event.resultHome !== null && event.resultAway !== null;
  return {
    bet: "single",
    outcome: kind === "voided" || group.every((c) => c.status === BetStatus.VOID) ? "VOID" : kind === "corrected" ? "CORRECTED" : won > 0 ? "WON" : "LOST",
    amount: Number(delta),
    stake: found.length > 0 ? found.reduce((sum, bet) => sum + Number(bet.stake), 0) : null,
    event: group[0].eventName,
    score: scored ? `${event.resultHome}–${event.resultAway}` : null,
    pick: first?.selection?.name ?? null,
    market: first?.selection?.market.name ?? null,
    odds: first?.odds && found.length === 1 ? Number(first.odds) : null,
    picks: group.length,
    betId: first?.id ?? null,
    /** Why it was voided, when it was. */
    ...(kind === "voided" ? { reason: group[0].voidReason ?? null } : {}),
  };
}

/** What a settlement move says in the Player's balance ledger. */
export function ledgerReason(from: BetStatus, to: BetStatus, delta: Prisma.Decimal, description: string | null, voidReason: string | null, reinstated = false): string {
  const what = description ?? "bet";
  if (reinstated) return `Bet reinstated: ${what} (the late check no longer voids it)`;
  if (to === BetStatus.VOID) {
    const why = `Bet voided: ${what}${voidReason ? ` (${voidReason})` : ""}`;
    // A won bet voided keeps its stake; what it won over it goes back.
    return delta.isNegative() ? `${why}. Stake returned and ${money(delta.abs())} winnings taken back` : `${why}. Stake returned`;
  }
  // A bet that had already paid out and now pays less: a corrected result.
  if (from !== BetStatus.OPEN && delta.isNegative()) return `Bet corrected, payout taken back: ${what}`;
  if (from !== BetStatus.OPEN) return `Bet corrected: ${what}`;
  if (to === BetStatus.WON) return `Bet won: ${what}`;
  return `Bet settled: ${what}`;
}

/** An Owner's or Manager's Players: ones they created, plus their Managers' Players. */
function teamPlayers(teamOf: string): Prisma.UserWhereInput {
  return { OR: [{ parentId: teamOf }, { parent: { parentId: teamOf } }] };
}

/** The goals a match settles its goal-event markets on, as saved by the feed sync (see bets/goals.ts). */
function goalsOf(value: Prisma.JsonValue | null): GoalRecord | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as unknown as GoalRecord;
  return Array.isArray(record.goals) ? { goals: record.goals, players: Array.isArray(record.players) ? record.players : null } : null;
}

/** The corners and cards a match settles on, once all four numbers are known. */
function statsOf(event: { resultCornersHome: number | null; resultCornersAway: number | null; resultCardsHome: number | null; resultCardsAway: number | null }) {
  const { resultCornersHome, resultCornersAway, resultCardsHome, resultCardsAway } = event;
  if (resultCornersHome === null || resultCornersAway === null || resultCardsHome === null || resultCardsAway === null) return null;
  return { cornersHome: resultCornersHome, cornersAway: resultCornersAway, cardsHome: resultCardsHome, cardsAway: resultCardsAway };
}

/** What a finished match's extra-time markets settle on. */
function extraTimeResultOf(event: { extraTime: boolean; resultEtHome: number | null; resultEtAway: number | null; resultPenHome: number | null; resultPenAway: number | null }): ExtraTimeResult {
  return {
    extraTime: event.extraTime,
    extraTimeScore: event.resultEtHome !== null && event.resultEtAway !== null ? { home: event.resultEtHome, away: event.resultEtAway } : null,
    penalties: event.resultPenHome !== null && event.resultPenAway !== null ? { home: event.resultPenHome, away: event.resultPenAway } : null,
  };
}
