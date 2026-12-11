import { HOUSE_GAMES, HOUSE_KINDS, type HouseGame } from "./house.service";
import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException } from "@nestjs/common";
import { randomInt } from "crypto";
import { CasinoPlayKind, Prisma, Role } from "@prisma/client";
import type { RandomNumberGenerating } from "pokie";
import { AuditService } from "../audit/audit.service";
import { Actor } from "../auth/permissions";
import { assertOnTeam } from "../bets/team";
import { BettingLimitsService } from "../commissions/betting-limits.service";
import { CommissionsService } from "../commissions/commissions.service";
import { PrismaService } from "../prisma.service";
import { RealtimeService } from "../realtime/realtime.service";
import { dayKey, startOfDay } from "../time";
import { UsersService } from "../users/users.service";
import { CASINO_GAMES, addToDailyLine, casinoClosedReason, isCasinoGame, maxStakeOf, playableGames, type CasinoGame } from "./access";
import { GAME_NAME as BOOK_NAME } from "./book";
import {
  BETS,
  GAME_NAME,
  GAMBLE_LIMIT,
  GAMBLE_STEPS,
  LINES,
  LINE_CHOICES,
  LINE_PAYS,
  LINE_SHAPES,
  PAYOUT_RATE,
  REELS,
  ROWS,
  SCATTER,
  SCATTER_PAYS,
  SUITS,
  SYMBOLS,
  colorOf,
  playRound,
  type CardColor,
  type LineCount,
  type Round,
} from "./game";
import { formatAll } from "../money";

const RECENT = 10;
const ledgerLog = new Logger("CasinoLedger");

const money = (value: Prisma.Decimal | number) => `${formatAll(Number(value))}`;

/** Line bets in ALL: a line bet is the bet split between the lines played. */
const inMoney = (bet: Prisma.Decimal, lines: LineCount, lineBets: number) => Number(bet.div(lines).mul(lineBets).toDecimalPlaces(2, Prisma.Decimal.ROUND_DOWN));

/** One line per Player per day in their balance ledger, updated with every spin. */
const ledgerLineId = (playerId: string, at: Date) => `casino_${playerId}_${dayKey(at)}`;

/** A spin as a Player sees it in their recent list. */
const spinSelect = { id: true, kind: true, bet: true, stake: true, win: true, free: true, freeSpinsWon: true, gamble: true, createdAt: true } satisfies Prisma.CasinoSpinSelect;

function spinView(spin: Prisma.CasinoSpinGetPayload<{ select: typeof spinSelect }>) {
  return {
    id: spin.id,
    kind: spin.kind,
    bet: Number(spin.bet),
    stake: Number(spin.stake),
    win: Number(spin.win),
    free: spin.free,
    freeSpinsWon: spin.freeSpinsWon,
    /** A guess at double or nothing: the colour picked, the card drawn, and the game whose win it was. */
    gamble: (spin.gamble as { pick: CardColor; suit: string; game?: string } | null) ?? null,
    createdAt: spin.createdAt,
  };
}

/** A past spin's grid to rest the reels on, unless it's from an older game with symbols this one doesn't have. */
function currentGrid(grid: Prisma.JsonValue | undefined): string[][] | null {
  if (!Array.isArray(grid) || grid.length !== REELS) return null;
  const known = new Set<string>(SYMBOLS);
  const ok = grid.every((column) => Array.isArray(column) && column.length === ROWS && column.every((symbol) => typeof symbol === "string" && known.has(symbol)));
  return ok ? (grid as string[][]) : null;
}

/** A win still open to double or nothing, as the Player sees it; null when there's none or it's reached the limit. */
export function gambleView(row: { amount: Prisma.Decimal; steps: number } | null) {
  if (!row) return null;
  return { amount: Number(row.amount), steps: row.steps, stepsLeft: GAMBLE_STEPS - row.steps };
}

/** Whether a win can be taken to double or nothing: not past the guess or money limit. */
export const canGamble = (amount: Prisma.Decimal, steps: number) => amount.greaterThan(0) && steps < GAMBLE_STEPS && amount.mul(2).lessThanOrEqualTo(GAMBLE_LIMIT);

/**
 * The Casino tab: one slot game (see game.ts), played with the Player's own
 * Shtatat.al balance. Each spin is decided here, never in the browser, and
 * moves money like a bet does:
 * - the stake and the win change the balance in one guarded update;
 * - the day's "Casino" line in the Player's ledger is updated with it;
 * - a settlement journal row carries the team and rates, so casino profit
 *   counts in Commissions like sports profit;
 * - the daily loss limit counts sports and casino together.
 * Super Admin opens the Casino for the site, and each Owner for their team.
 */
/** The Casino page of each kind of play. */
const GAME_OF_KIND: Record<CasinoPlayKind, LastGame["game"]> = {
  SPIN: "slot",
  GAMBLE: "slot",
  ROULETTE: "roulette",
  BLACKJACK: "blackjack",
  BOOK: "book",
  MINES: "mines",
  PENALTY: "penalty",
  PLINKO: "plinko",
  DICE: "dice",
  KENO: "keno",
  COIN_FLIP: "coinflip",
  SCRATCH: "scratch",
  WHEEL: "wheel",
  BACCARAT: "baccarat",
  HILO: "hilo",
  TOWER: "tower",
  CRASH: "crash",
  CANDY: "candy",
  REEF: "reef",
  ECLIPSE: "eclipse",
  QUARRY: "quarry",
  DEEP: "deep",
  CLOV: "clov",
  VAULT: "vault",
};

export type LastGame = {
  game: "slot" | "book" | "roulette" | "blackjack" | "mines" | "penalty" | "plinko" | "dice" | "keno" | "coinflip" | "scratch" | HouseGame;
  /** The game's own name for the slots ("Sizzling Hot", "Book of Ra"); null for the others. */
  name: string | null;
  /** Something left to finish: a round in play, free spins, or a win to double or collect. Null when the last game is done. */
  waiting: "round" | "freeSpins" | "gamble" | null;
  /** Dollars: the round's stake, the free spins' bet, the win at stake, or the last bet. */
  amount: number;
  freeSpins?: number;
  at: Date;
};

@Injectable()
export class CasinoService {
  /** Where the reels stop: crypto.randomInt unless a test sets its own. */
  rng: RandomNumberGenerating | undefined;
  /** Draws a card for double or nothing: an index into SUITS. crypto.randomInt unless a test sets its own. */
  drawSuit: () => number = () => randomInt(SUITS.length);

  constructor(
    private readonly prisma: PrismaService,
    private readonly limits: BettingLimitsService,
    private readonly commissions: CommissionsService,
    private readonly realtime: RealtimeService,
    private readonly users: UsersService,
    private readonly audit: AuditService,
  ) {}

  /** Why this Player can't play right now, or null if they can; with a game, that game too. */
  closedReason(player: Pick<Actor, "id" | "parentId">, game?: CasinoGame): Promise<string | null> {
    return casinoClosedReason(this.prisma, player, game);
  }

  /**
   * A Player's session at one game since `since` (when they opened it), for
   * the summary shown as they leave: rounds played (paid and free), double or
   * nothing guesses, what the paid rounds took, and what came back. `net` is
   * every round's win less what it took (a guess risks a win already paid,
   * so it counts as taken and won like a round); `won` is staked plus net.
   * `game` is a lobby game: slot, book, blackjack, roulette, mines, penalty,
   * plinko, dice, keno, coinflip or scratch.
   */
  async session(actor: Actor, game: string, since: string) {
    if (actor.role !== Role.PLAYER) throw new ForbiddenException("Only Players play the Casino");
    const from = new Date(since);
    if (!since || Number.isNaN(from.getTime())) throw new BadRequestException("Since must be a time");
    const bookGuess = { path: ["game"], equals: "book" } as const;
    const where: Prisma.CasinoSpinWhereInput = { playerId: actor.id, createdAt: { gte: from } };
    if (game === "slot") where.OR = [{ kind: "SPIN" }, { kind: "GAMBLE", NOT: { gamble: bookGuess } }];
    else if (game === "book") where.OR = [{ kind: "BOOK" }, { kind: "GAMBLE", gamble: bookGuess }];
    else {
      const kinds: Record<string, CasinoPlayKind> = { blackjack: "BLACKJACK", roulette: "ROULETTE", mines: "MINES", penalty: "PENALTY", plinko: "PLINKO", dice: "DICE", keno: "KENO", coinflip: "COIN_FLIP", scratch: "SCRATCH", ...HOUSE_KINDS };
      if (!kinds[game]) throw new BadRequestException("Unknown game");
      where.kind = kinds[game];
    }
    const rows = await this.prisma.casinoSpin.findMany({ where, select: { kind: true, free: true, stake: true, win: true } });
    const cents = (value: number) => Math.round(value * 100) / 100;
    let staked = 0;
    let net = 0;
    let rounds = 0;
    let gambles = 0;
    for (const row of rows) {
      const stake = row.free ? 0 : Number(row.stake);
      net += Number(row.win) - stake;
      if (row.kind === "GAMBLE") gambles++;
      else {
        rounds++;
        staked += stake;
      }
    }
    return { rounds, gambles, staked: cents(staked), won: cents(Math.max(0, staked + net)), net: cents(net) };
  }

  /**
   * The game for the home page's "Continue playing": a round still in play
   * first (a blackjack hand, Mines, Penalty, Book of Ra's free spins, or a win
   * waiting for double or nothing), then the game played last. Null when the
   * Player hasn't played yet.
   */
  async lastGame(actor: Actor): Promise<LastGame | null> {
    const playerId = actor.id;
    const [blackjack, mines, penalty, freeSpins, gamble, last, house] = await Promise.all([
      this.prisma.blackjackHand.findUnique({ where: { playerId }, select: { staked: true, updatedAt: true } }),
      this.prisma.minesRound.findUnique({ where: { playerId }, select: { staked: true, updatedAt: true } }),
      this.prisma.penaltyRound.findUnique({ where: { playerId }, select: { staked: true, updatedAt: true } }),
      this.prisma.casinoBookFeature.findUnique({ where: { playerId }, select: { remaining: true, bet: true, updatedAt: true } }),
      this.prisma.casinoGamble.findUnique({ where: { playerId }, select: { game: true, amount: true, updatedAt: true } }),
      this.prisma.casinoSpin.findFirst({ where: { playerId }, orderBy: { createdAt: "desc" }, select: { kind: true, bet: true, createdAt: true } }),
      this.prisma.casinoRound.findUnique({ where: { playerId }, select: { game: true, staked: true, updatedAt: true } }),
    ]);
    const nameOf = (game: LastGame["game"]) => (game === "slot" ? GAME_NAME : game === "book" ? BOOK_NAME : null);
    const open = (game: LastGame["game"], waiting: NonNullable<LastGame["waiting"]>, amount: Prisma.Decimal, at: Date): LastGame => ({ game, name: nameOf(game), waiting, amount: Number(amount), at });
    if (blackjack) return open("blackjack", "round", blackjack.staked, blackjack.updatedAt);
    if (mines) return open("mines", "round", mines.staked, mines.updatedAt);
    if (penalty) return open("penalty", "round", penalty.staked, penalty.updatedAt);
    if (house) return open(house.game as HouseGame, "round", house.staked, house.updatedAt);
    if (freeSpins && freeSpins.remaining > 0) return { ...open("book", "freeSpins", freeSpins.bet, freeSpins.updatedAt), freeSpins: freeSpins.remaining };
    if (gamble) return open(gamble.game === "book" ? "book" : "slot", "gamble", gamble.amount, gamble.updatedAt);
    if (!last) return null;
    const game = GAME_OF_KIND[last.kind];
    // A game since turned off isn't offered to continue.
    if (!(await playableGames(this.prisma, actor)).includes(game)) return null;
    return { game, name: nameOf(game), waiting: null, amount: Number(last.bet), at: last.createdAt };
  }

  /** The Player's Casino: whether they can play, the game's rules, their free spins and recent spins. */
  async state(actor: Actor) {
    if (actor.role !== Role.PLAYER) throw new ForbiddenException("Only Players play in the Casino");
    const [closed, casinoClosed, games, player, freeSpins, recent, maxStake, gamble] = await Promise.all([
      this.closedReason(actor, "slot"),
      this.closedReason(actor),
      playableGames(this.prisma, actor),
      this.prisma.user.findUniqueOrThrow({ where: { id: actor.id }, select: { balance: true } }),
      this.prisma.casinoFreeSpins.findUnique({ where: { playerId: actor.id } }),
      this.prisma.casinoSpin.findMany({ where: { playerId: actor.id, kind: { in: ["SPIN", "GAMBLE"] } }, orderBy: { createdAt: "desc" }, take: RECENT * 2, select: { ...spinSelect, grid: true } }),
      maxStakeOf(this.prisma, actor.id),
      this.prisma.casinoGamble.findUnique({ where: { playerId: actor.id } }),
    ]);
    // Guesses on Book of Ra's wins belong to that game's list.
    const mine = recent.filter((spin) => spin.kind === "SPIN" || (spin.gamble as { game?: string } | null)?.game !== "book").slice(0, RECENT);
    const lastSpin = mine.find((spin) => spin.kind === "SPIN");
    return {
      /** Why the slot can't be played (the Casino's reason, or the slot being off), or null. */
      closed,
      /** Why the Casino as a whole can't be played, or null: what the lobby shows. */
      casinoClosed,
      /** The games this Player can play, for the lobby's tiles. */
      games,
      balance: Number(player.balance),
      maxStake,
      freeSpins: freeSpins && freeSpins.remaining > 0 ? { remaining: freeSpins.remaining, bet: Number(freeSpins.bet) } : null,
      /** Where the reels rest before the first spin: the last spin's grid. */
      grid: currentGrid(lastSpin?.grid),
      /** The last win, if the Player can still take it to double or nothing. */
      gamble: gamble?.game === "slot" ? gambleView(gamble) : null,
      recent: mine.map(spinView),
      game: {
        name: GAME_NAME,
        reels: REELS,
        rows: ROWS,
        /** The most lines, and the lines a spin plays unless it picks fewer. */
        lines: LINES,
        lineChoices: LINE_CHOICES,
        bets: BETS,
        symbols: SYMBOLS,
        scatter: SCATTER,
        /** All 10 lines; a 5-line spin plays the first 5. */
        lineShapes: LINE_SHAPES,
        /** In line bets (the bet split between the lines played): [2, 3, 4, 5] in a row; 0 doesn't pay. */
        linePays: LINE_PAYS,
        /** In times the whole bet, whatever the lines. */
        scatterPays: SCATTER_PAYS,
        payoutRate: PAYOUT_RATE,
        gambleSteps: GAMBLE_STEPS,
        gambleLimit: GAMBLE_LIMIT,
      },
    };
  }

  /**
   * One spin. A Player with free spins left from the old game plays one of
   * those, at the bet that won them, whatever `bet` says; otherwise `bet` is
   * one of BETS. `lines` (5 or 10) splits the bet between that many lines;
   * it doesn't change what the spin costs. A spin ends any double or nothing
   * still open: that win stays in the balance, where it already is.
   */
  async spin(actor: Actor, bet: number, lines: LineCount = LINES, ipAddress?: string) {
    if (actor.role !== Role.PLAYER) throw new ForbiddenException("Only Players play in the Casino");
    const closed = await this.closedReason(actor, "slot");
    // Free spins already won are still played if the Casino (or the slot) has closed since.
    if (closed && !(await this.prisma.casinoFreeSpins.findFirst({ where: { playerId: actor.id, remaining: { gt: 0 } }, select: { playerId: true } }))) throw new ForbiddenException(closed);
    if (!BETS.some((allowed) => allowed === bet)) throw new BadRequestException(`Choose a bet of ${BETS.map((b) => money(b)).join(", ")}`);
    if (!LINE_CHOICES.includes(lines)) throw new BadRequestException("Choose 5 or 10 lines");
    const team = await assertOnTeam(this.prisma, actor, "casino");

    const result = await this.prisma.$transaction(async (tx) => {
      // One spin at a time per Player, and none while a bet is being placed.
      await tx.$queryRaw`SELECT id FROM users WHERE id = ${actor.id} FOR UPDATE`;
      await tx.casinoGamble.deleteMany({ where: { playerId: actor.id } });
      const owed = await tx.casinoFreeSpins.findUnique({ where: { playerId: actor.id } });
      const free = Boolean(owed && owed.remaining > 0);
      if (closed && !free) throw new ForbiddenException(closed);
      const playedAt = free ? owed!.bet : new Prisma.Decimal(bet);
      const stake = free ? new Prisma.Decimal(0) : playedAt;
      if (!free) await this.limits.assertCanPlace(actor.id, Number(stake), 0, tx);

      const round: Round = playRound(this.rng, lines);
      // A line bet is the bet split between the lines; every bet is a whole number of cents per line, so this is exact.
      const win = playedAt.div(lines).mul(round.win).toDecimalPlaces(2, Prisma.Decimal.ROUND_DOWN);
      const net = win.sub(stake);
      // A paid spin needs the stake in the balance; a free spin costs nothing, so it plays even on an empty balance.
      const moved = await tx.user.updateMany({ where: { id: actor.id, ...(free ? {} : { balance: { gte: stake } }) }, data: { balance: { increment: net } } });
      if (moved.count === 0) throw new BadRequestException("Your balance is too low for this bet. Pick a smaller one, or ask your Manager for a top-up.");

      const left = free ? owed!.remaining - 1 : owed?.remaining ?? 0;
      if (left > 0) {
        await tx.casinoFreeSpins.upsert({
          where: { playerId: actor.id },
          create: { playerId: actor.id, remaining: left, bet: playedAt },
          // New free spins won on a paid spin play at that spin's bet.
          update: { remaining: left, ...(free ? {} : { bet: playedAt }) },
        });
      } else if (owed) {
        await tx.casinoFreeSpins.delete({ where: { playerId: actor.id } });
      }

      const now = new Date();
      const spin = await tx.casinoSpin.create({
        data: {
          playerId: actor.id,
          ownerId: team.ownerId,
          managerId: team.managerId,
          ownerRate: team.ownerRate,
          managerRate: team.managerRate,
          bet: playedAt,
          stake,
          win,
          free,
          freeSpinsWon: 0,
          grid: round.grid,
          stops: round.stops,
          lines: { lines: round.lines, scatter: round.scatter, played: lines },
          createdAt: now,
        },
        select: spinSelect,
      });
      // Counts in the team's results and commission like a settled bet (0 bets, the stake and the win).
      await tx.settlementEntry.create({
        data: { casinoSpinId: spin.id, playerId: actor.id, ownerId: team.ownerId, managerId: team.managerId, ownerRate: team.ownerRate, managerRate: team.managerRate, bets: 0, stake, payout: win, createdAt: now },
      });
      await this.addToLedger(tx, actor.id, net, now);
      // Double or nothing is a new bet, so it isn't offered once the Casino has closed.
      const gamble = !closed && canGamble(win, 0) ? await tx.casinoGamble.create({ data: { playerId: actor.id, amount: win, game: "slot" } }) : null;
      const balance = (await tx.user.findUniqueOrThrow({ where: { id: actor.id }, select: { balance: true } })).balance;
      return { spin, round, win, net, balance, freeSpinsLeft: left, free, gamble };
    });

    await this.realtime.publishBalances([actor.id]);
    if (result.net.isNegative()) await this.users.alertLowBalance(actor.id, Number(result.net.abs()));
    if (result.win.greaterThanOrEqualTo(result.spin.bet.mul(100))) {
      // Worth a line in the audit log: a win of 100 times the bet or more.
      await this.audit.log({ actorId: actor.id, action: "casino.big_win", targetId: actor.id, ipAddress, metadata: { spinId: result.spin.id, bet: Number(result.spin.bet), win: Number(result.win) } });
    }
    return {
      spin: spinView(result.spin),
      grid: result.round.grid,
      lines: result.round.lines.map((line) => ({ ...line, win: inMoney(result.spin.bet, lines, line.win) })),
      scatter: result.round.scatter ? { ...result.round.scatter, win: inMoney(result.spin.bet, lines, result.round.scatter.win) } : null,
      /** How many lines the spin played. */
      linesPlayed: lines,
      win: Number(result.win),
      free: result.free,
      freeSpinsWon: 0,
      freeSpins: result.freeSpinsLeft > 0 ? { remaining: result.freeSpinsLeft, bet: Number(result.spin.bet) } : null,
      gamble: gambleView(result.gamble),
      balance: Number(result.balance),
    };
  }

  /**
   * Double or nothing on the last win: the Player picks red or black and a
   * card is drawn here. Right, and the win doubles; wrong, and it's lost.
   * The win is already in the balance, so a guess moves the amount at risk
   * either way. Each guess is recorded like a spin (bet and stake are the
   * amount at risk), so it counts in the ledger, Commissions and the daily
   * loss limit, and the max stake applies to it.
   */
  async gamble(actor: Actor, pick: CardColor, ipAddress?: string) {
    if (actor.role !== Role.PLAYER) throw new ForbiddenException("Only Players play in the Casino");
    const closed = await this.closedReason(actor);
    if (closed) throw new ForbiddenException(closed);
    const team = await assertOnTeam(this.prisma, actor, "casino");

    const result = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM users WHERE id = ${actor.id} FOR UPDATE`;
      const open = await tx.casinoGamble.findUnique({ where: { playerId: actor.id } });
      if (!open) throw new BadRequestException("There's no win to double. Spin first.");
      // A guess is a new bet on that game's win, so it isn't taken once the game has been switched off.
      const gameClosed = await casinoClosedReason(tx, actor, open.game === "book" ? "book" : "slot");
      if (gameClosed) throw new ForbiddenException(gameClosed);
      const stake = open.amount;
      await this.limits.assertCanPlace(actor.id, Number(stake), 0, tx);

      const suit = SUITS[this.drawSuit()];
      const won = colorOf(suit) === pick;
      const win = won ? stake.mul(2) : new Prisma.Decimal(0);
      const net = win.sub(stake);
      const moved = await tx.user.updateMany({ where: { id: actor.id, balance: { gte: stake } }, data: { balance: { increment: net } } });
      if (moved.count === 0) throw new BadRequestException("Your balance no longer covers this win, so it can't be doubled.");

      const steps = open.steps + 1;
      const next = won && canGamble(win, steps) ? await tx.casinoGamble.update({ where: { playerId: actor.id }, data: { amount: win, steps } }) : null;
      if (!next) await tx.casinoGamble.delete({ where: { playerId: actor.id } });

      const now = new Date();
      const spin = await tx.casinoSpin.create({
        data: {
          kind: "GAMBLE",
          playerId: actor.id,
          ownerId: team.ownerId,
          managerId: team.managerId,
          ownerRate: team.ownerRate,
          managerRate: team.managerRate,
          bet: stake,
          stake,
          win,
          grid: [],
          stops: [],
          lines: {},
          gamble: { pick, suit, game: open.game },
          createdAt: now,
        },
        select: spinSelect,
      });
      await tx.settlementEntry.create({
        data: { casinoSpinId: spin.id, playerId: actor.id, ownerId: team.ownerId, managerId: team.managerId, ownerRate: team.ownerRate, managerRate: team.managerRate, bets: 0, stake, payout: win, createdAt: now },
      });
      await this.addToLedger(tx, actor.id, net, now, open.game === "book" ? "book" : "slot");
      const balance = (await tx.user.findUniqueOrThrow({ where: { id: actor.id }, select: { balance: true } })).balance;
      return { spin, suit, won, win, net, balance, next };
    });

    await this.realtime.publishBalances([actor.id]);
    if (result.net.isNegative()) await this.users.alertLowBalance(actor.id, Number(result.net.abs()));
    if (result.won && result.win.greaterThanOrEqualTo(GAMBLE_LIMIT / 2)) {
      await this.audit.log({ actorId: actor.id, action: "casino.big_win", targetId: actor.id, ipAddress, metadata: { spinId: result.spin.id, gamble: true, win: Number(result.win) } });
    }
    return {
      spin: spinView(result.spin),
      suit: result.suit,
      color: colorOf(result.suit),
      won: result.won,
      /** What the Player now has from this win: double, or nothing. */
      win: Number(result.win),
      gamble: gambleView(result.next),
      balance: Number(result.balance),
    };
  }

  /** Takes the win: ends double or nothing. The win is already in the balance. */
  async collect(actor: Actor) {
    if (actor.role !== Role.PLAYER) throw new ForbiddenException("Only Players play in the Casino");
    await this.prisma.casinoGamble.deleteMany({ where: { playerId: actor.id } });
    return { gamble: null };
  }

  /** Adds a spin or guess to that game's line for the day. A Book of Ra gamble is not a Sizzling Hot one. */
  private async addToLedger(tx: Prisma.TransactionClient, playerId: string, net: Prisma.Decimal, now: Date, game: "slot" | "book" = "slot") {
    const since = startOfDay(now);
    const bookGuess = { path: ["game"], equals: "book" } as const;
    if (game === "book") {
      const [paid, free, guesses] = await Promise.all([
        tx.casinoSpin.count({ where: { playerId, kind: "BOOK", free: false, createdAt: { gte: since } } }),
        tx.casinoSpin.count({ where: { playerId, kind: "BOOK", free: true, createdAt: { gte: since } } }),
        tx.casinoSpin.count({ where: { playerId, kind: "GAMBLE", createdAt: { gte: since }, gamble: bookGuess } }),
      ]);
      if (paid + free + guesses === 0 && !net.isZero()) ledgerLog.error(`Book of Ra moved ${net.toFixed(2)} for player ${playerId} with no spin or gamble recorded`);
      const parts = [`Book of Ra: ${paid === 1 ? "1 spin" : `${paid} spins`}`];
      if (free) parts.push(free === 1 ? "1 free spin" : `${free} free spins`);
      if (guesses) parts.push(guesses === 1 ? "1 double or nothing" : `${guesses} double or nothing`);
      await addToDailyLine(tx, `book_${playerId}_${dayKey(now)}`, playerId, net, parts.join(", "), now);
      return;
    }
    const [spins, guesses] = await Promise.all([
      tx.casinoSpin.count({ where: { playerId, kind: "SPIN", createdAt: { gte: since } } }),
      tx.casinoSpin.count({ where: { playerId, kind: "GAMBLE", createdAt: { gte: since }, NOT: { gamble: bookGuess } } }),
    ]);
    if (spins + guesses === 0 && !net.isZero()) {
      ledgerLog.error(`Sizzling Hot moved ${net.toFixed(2)} for player ${playerId} with no spin or gamble recorded`);
    }
    const reason = [spins === 1 ? "Sizzling Hot: 1 spin" : `Sizzling Hot: ${spins} spins`, ...(guesses ? [guesses === 1 ? "1 double or nothing" : `${guesses} double or nothing`] : [])].join(", ");
    await addToDailyLine(tx, ledgerLineId(playerId, now), playerId, net, reason, now);
  }

  /**
   * Super Admin, Owners and Managers: whether the Casino is open, and how it
   * did in a period, per Player. Super Admin sees every team, an Owner
   * their own, a Manager their own Players.
   */
  async admin(actor: Actor, fromInput?: string, toInput?: string) {
    if (actor.role === Role.PLAYER) throw new ForbiddenException("Players can't see this");
    const period = this.commissions.period(fromInput, toInput);
    const scope = actor.role === Role.OWNER ? Prisma.sql`s.owner_id = ${actor.id}` : actor.role === Role.MANAGER ? Prisma.sql`s.manager_id = ${actor.id}` : Prisma.sql`TRUE`;
    const rows = await this.prisma.$queryRaw<
      Array<{ player_id: string; username: string; spins: bigint; free_spins: bigint; roulette_spins: bigint; staked: Prisma.Decimal; won: Prisma.Decimal; roulette_staked: Prisma.Decimal | null; roulette_won: Prisma.Decimal | null; blackjack_spins: bigint; blackjack_staked: Prisma.Decimal | null; blackjack_won: Prisma.Decimal | null; book_spins: bigint; book_free_spins: bigint; book_staked: Prisma.Decimal | null; book_won: Prisma.Decimal | null; mines_spins: bigint; mines_staked: Prisma.Decimal | null; mines_won: Prisma.Decimal | null; penalty_spins: bigint; penalty_staked: Prisma.Decimal | null; penalty_won: Prisma.Decimal | null; plinko_spins: bigint; plinko_staked: Prisma.Decimal | null; plinko_won: Prisma.Decimal | null; dice_spins: bigint; dice_staked: Prisma.Decimal | null; dice_won: Prisma.Decimal | null; keno_spins: bigint; keno_staked: Prisma.Decimal | null; keno_won: Prisma.Decimal | null; coin_spins: bigint; coin_staked: Prisma.Decimal | null; coin_won: Prisma.Decimal | null; scratch_spins: bigint; scratch_staked: Prisma.Decimal | null; scratch_won: Prisma.Decimal | null }>
    >`
      SELECT s.player_id, u.username,
        COUNT(*) FILTER (WHERE s.kind = 'SPIN' AND NOT s.free) AS spins,
        COUNT(*) FILTER (WHERE s.kind = 'SPIN' AND s.free) AS free_spins,
        COUNT(*) FILTER (WHERE s.kind = 'ROULETTE') AS roulette_spins,
        SUM(s.stake) AS staked, SUM(s.win) AS won,
        SUM(s.stake) FILTER (WHERE s.kind = 'ROULETTE') AS roulette_staked,
        SUM(s.win) FILTER (WHERE s.kind = 'ROULETTE') AS roulette_won,
        COUNT(*) FILTER (WHERE s.kind = 'BLACKJACK') AS blackjack_spins,
        SUM(s.stake) FILTER (WHERE s.kind = 'BLACKJACK') AS blackjack_staked,
        SUM(s.win) FILTER (WHERE s.kind = 'BLACKJACK') AS blackjack_won,
        COUNT(*) FILTER (WHERE s.kind = 'BOOK' AND NOT s.free) AS book_spins,
        COUNT(*) FILTER (WHERE s.kind = 'BOOK' AND s.free) AS book_free_spins,
        -- Book of Ra's own spins, and double or nothing on its wins.
        SUM(s.stake) FILTER (WHERE s.kind = 'BOOK' OR (s.kind = 'GAMBLE' AND s.gamble->>'game' = 'book')) AS book_staked,
        SUM(s.win) FILTER (WHERE s.kind = 'BOOK' OR (s.kind = 'GAMBLE' AND s.gamble->>'game' = 'book')) AS book_won,
        COUNT(*) FILTER (WHERE s.kind = 'MINES') AS mines_spins,
        SUM(s.stake) FILTER (WHERE s.kind = 'MINES') AS mines_staked,
        SUM(s.win) FILTER (WHERE s.kind = 'MINES') AS mines_won,
        COUNT(*) FILTER (WHERE s.kind = 'PENALTY') AS penalty_spins,
        SUM(s.stake) FILTER (WHERE s.kind = 'PENALTY') AS penalty_staked,
        SUM(s.win) FILTER (WHERE s.kind = 'PENALTY') AS penalty_won,
        COUNT(*) FILTER (WHERE s.kind = 'PLINKO') AS plinko_spins,
        SUM(s.stake) FILTER (WHERE s.kind = 'PLINKO') AS plinko_staked,
        SUM(s.win) FILTER (WHERE s.kind = 'PLINKO') AS plinko_won,
        COUNT(*) FILTER (WHERE s.kind = 'DICE') AS dice_spins,
        SUM(s.stake) FILTER (WHERE s.kind = 'DICE') AS dice_staked,
        SUM(s.win) FILTER (WHERE s.kind = 'DICE') AS dice_won,
        COUNT(*) FILTER (WHERE s.kind = 'KENO') AS keno_spins,
        SUM(s.stake) FILTER (WHERE s.kind = 'KENO') AS keno_staked,
        SUM(s.win) FILTER (WHERE s.kind = 'KENO') AS keno_won,
        COUNT(*) FILTER (WHERE s.kind = 'COIN_FLIP') AS coin_spins,
        SUM(s.stake) FILTER (WHERE s.kind = 'COIN_FLIP') AS coin_staked,
        SUM(s.win) FILTER (WHERE s.kind = 'COIN_FLIP') AS coin_won,
        COUNT(*) FILTER (WHERE s.kind = 'SCRATCH') AS scratch_spins,
        SUM(s.stake) FILTER (WHERE s.kind = 'SCRATCH') AS scratch_staked,
        SUM(s.win) FILTER (WHERE s.kind = 'SCRATCH') AS scratch_won
      FROM casino_spins s JOIN users u ON u.id = s.player_id
      WHERE ${scope} AND s.created_at >= ${period.from} AND s.created_at < ${period.to}
      GROUP BY s.player_id, u.username
    `;
    // Money Wheel, Baccarat, Hi-Lo, Tower, Crash and Sweet Bonanza 2500, per Player and game.
    const houseRows = await this.prisma.$queryRaw<Array<{ player_id: string; kind: string; rounds: bigint; staked: Prisma.Decimal | null; won: Prisma.Decimal | null }>>`
      SELECT s.player_id, s.kind::text AS kind, COUNT(*) AS rounds, SUM(s.stake) AS staked, SUM(s.win) AS won
      FROM casino_spins s
      WHERE ${scope} AND s.created_at >= ${period.from} AND s.created_at < ${period.to} AND s.kind::text IN ('WHEEL', 'BACCARAT', 'HILO', 'TOWER', 'CRASH', 'CANDY', 'REEF', 'ECLIPSE', 'QUARRY', 'DEEP', 'CLOV', 'VAULT')
      GROUP BY s.player_id, s.kind
    `;
    const gameOfKind = Object.fromEntries(Object.entries(HOUSE_KINDS).map(([game, kind]) => [kind, game as HouseGame]));
    const houseOf = new Map<string, Record<HouseGame, { rounds: number; staked: number; won: number }>>();
    for (const row of houseRows) {
      const entry = houseOf.get(row.player_id) ?? (Object.fromEntries(HOUSE_GAMES.map((game) => [game, { rounds: 0, staked: 0, won: 0 }])) as Record<HouseGame, { rounds: number; staked: number; won: number }>);
      entry[gameOfKind[row.kind]] = { rounds: Number(row.rounds), staked: Number(row.staked ?? 0), won: Number(row.won ?? 0) };
      houseOf.set(row.player_id, entry);
    }
    const emptyHouse = () => Object.fromEntries(HOUSE_GAMES.map((game) => [game, { rounds: 0, staked: 0, won: 0 }])) as Record<HouseGame, { rounds: number; staked: number; won: number }>;
    const players = rows
      .map((row) => {
        const staked = Number(row.staked);
        const won = Number(row.won);
        const roulette = { spins: Number(row.roulette_spins), staked: Number(row.roulette_staked ?? 0), won: Number(row.roulette_won ?? 0) };
        const blackjack = { hands: Number(row.blackjack_spins), staked: Number(row.blackjack_staked ?? 0), won: Number(row.blackjack_won ?? 0) };
        const book = { spins: Number(row.book_spins), freeSpins: Number(row.book_free_spins), staked: Number(row.book_staked ?? 0), won: Number(row.book_won ?? 0) };
        const mines = { rounds: Number(row.mines_spins), staked: Number(row.mines_staked ?? 0), won: Number(row.mines_won ?? 0) };
        const penalty = { rounds: Number(row.penalty_spins), staked: Number(row.penalty_staked ?? 0), won: Number(row.penalty_won ?? 0) };
        const plinko = { balls: Number(row.plinko_spins), staked: Number(row.plinko_staked ?? 0), won: Number(row.plinko_won ?? 0) };
        const dice = { rolls: Number(row.dice_spins), staked: Number(row.dice_staked ?? 0), won: Number(row.dice_won ?? 0) };
        const keno = { rounds: Number(row.keno_spins), staked: Number(row.keno_staked ?? 0), won: Number(row.keno_won ?? 0) };
        const coinFlip = { flips: Number(row.coin_spins), staked: Number(row.coin_staked ?? 0), won: Number(row.coin_won ?? 0) };
        const scratch = { cards: Number(row.scratch_spins), staked: Number(row.scratch_staked ?? 0), won: Number(row.scratch_won ?? 0) };
        const house = houseOf.get(row.player_id) ?? emptyHouse();
        return { id: row.player_id, username: row.username, spins: Number(row.spins), freeSpins: Number(row.free_spins), roulette, blackjack, book, mines, penalty, plinko, dice, keno, coinFlip, scratch, house, staked, won, net: Math.round((staked - won) * 100) / 100 };
      })
      .sort((a, b) => b.staked - a.staked || a.username.localeCompare(b.username));
    const totals = players.reduce((sum, player) => ({ spins: sum.spins + player.spins, freeSpins: sum.freeSpins + player.freeSpins, staked: sum.staked + player.staked, won: sum.won + player.won }), { spins: 0, freeSpins: 0, staked: 0, won: 0 });
    const round = (value: number) => Math.round(value * 100) / 100;
    const rate = (staked: number, won: number) => (staked > 0 ? Math.round((won / staked) * 1000) / 10 : null);
    /** Each game on its own: the slot (spins and double or nothing), roulette, blackjack, Book of Ra (with its double or nothing), Mines, Penalty, Plinko, Dice, Keno, Coin Flip and Scratch Cards. */
    const rouletteTotals = players.reduce((sum, player) => ({ spins: sum.spins + player.roulette.spins, staked: sum.staked + player.roulette.staked, won: sum.won + player.roulette.won }), { spins: 0, staked: 0, won: 0 });
    const blackjackTotals = players.reduce((sum, player) => ({ spins: sum.spins + player.blackjack.hands, staked: sum.staked + player.blackjack.staked, won: sum.won + player.blackjack.won }), { spins: 0, staked: 0, won: 0 });
    const bookTotals = players.reduce((sum, player) => ({ spins: sum.spins + player.book.spins, freeSpins: sum.freeSpins + player.book.freeSpins, staked: sum.staked + player.book.staked, won: sum.won + player.book.won }), { spins: 0, freeSpins: 0, staked: 0, won: 0 });
    const minesTotals = players.reduce((sum, player) => ({ spins: sum.spins + player.mines.rounds, staked: sum.staked + player.mines.staked, won: sum.won + player.mines.won }), { spins: 0, staked: 0, won: 0 });
    const penaltyTotals = players.reduce((sum, player) => ({ spins: sum.spins + player.penalty.rounds, staked: sum.staked + player.penalty.staked, won: sum.won + player.penalty.won }), { spins: 0, staked: 0, won: 0 });
    const plinkoTotals = players.reduce((sum, player) => ({ spins: sum.spins + player.plinko.balls, staked: sum.staked + player.plinko.staked, won: sum.won + player.plinko.won }), { spins: 0, staked: 0, won: 0 });
    const diceTotals = players.reduce((sum, player) => ({ spins: sum.spins + player.dice.rolls, staked: sum.staked + player.dice.staked, won: sum.won + player.dice.won }), { spins: 0, staked: 0, won: 0 });
    const kenoTotals = players.reduce((sum, player) => ({ spins: sum.spins + player.keno.rounds, staked: sum.staked + player.keno.staked, won: sum.won + player.keno.won }), { spins: 0, staked: 0, won: 0 });
    const coinTotals = players.reduce((sum, player) => ({ spins: sum.spins + player.coinFlip.flips, staked: sum.staked + player.coinFlip.staked, won: sum.won + player.coinFlip.won }), { spins: 0, staked: 0, won: 0 });
    const scratchTotals = players.reduce((sum, player) => ({ spins: sum.spins + player.scratch.cards, staked: sum.staked + player.scratch.staked, won: sum.won + player.scratch.won }), { spins: 0, staked: 0, won: 0 });
    const houseTotals = Object.fromEntries(
      HOUSE_GAMES.map((game) => [game, players.reduce((sum, player) => ({ spins: sum.spins + player.house[game].rounds, staked: sum.staked + player.house[game].staked, won: sum.won + player.house[game].won }), { spins: 0, staked: 0, won: 0 })]),
    ) as Record<HouseGame, { spins: number; staked: number; won: number }>;
    const houseStaked = HOUSE_GAMES.reduce((sum, game) => sum + houseTotals[game].staked, 0);
    const houseWon = HOUSE_GAMES.reduce((sum, game) => sum + houseTotals[game].won, 0);
    const slotStaked = -houseStaked + totals.staked - rouletteTotals.staked - blackjackTotals.staked - bookTotals.staked - minesTotals.staked - penaltyTotals.staked - plinkoTotals.staked - diceTotals.staked - kenoTotals.staked - coinTotals.staked - scratchTotals.staked;
    const slotWon = -houseWon + totals.won - rouletteTotals.won - blackjackTotals.won - bookTotals.won - minesTotals.won - penaltyTotals.won - plinkoTotals.won - diceTotals.won - kenoTotals.won - coinTotals.won - scratchTotals.won;
    const games = {
      slot: { spins: totals.spins, freeSpins: totals.freeSpins, staked: round(slotStaked), won: round(slotWon), payoutRate: rate(slotStaked, slotWon) },
      roulette: { spins: rouletteTotals.spins, staked: round(rouletteTotals.staked), won: round(rouletteTotals.won), payoutRate: rate(rouletteTotals.staked, rouletteTotals.won) },
      blackjack: { spins: blackjackTotals.spins, staked: round(blackjackTotals.staked), won: round(blackjackTotals.won), payoutRate: rate(blackjackTotals.staked, blackjackTotals.won) },
      book: { spins: bookTotals.spins, freeSpins: bookTotals.freeSpins, staked: round(bookTotals.staked), won: round(bookTotals.won), payoutRate: rate(bookTotals.staked, bookTotals.won) },
      mines: { spins: minesTotals.spins, staked: round(minesTotals.staked), won: round(minesTotals.won), payoutRate: rate(minesTotals.staked, minesTotals.won) },
      penalty: { spins: penaltyTotals.spins, staked: round(penaltyTotals.staked), won: round(penaltyTotals.won), payoutRate: rate(penaltyTotals.staked, penaltyTotals.won) },
      plinko: { spins: plinkoTotals.spins, staked: round(plinkoTotals.staked), won: round(plinkoTotals.won), payoutRate: rate(plinkoTotals.staked, plinkoTotals.won) },
      dice: { spins: diceTotals.spins, staked: round(diceTotals.staked), won: round(diceTotals.won), payoutRate: rate(diceTotals.staked, diceTotals.won) },
      keno: { spins: kenoTotals.spins, staked: round(kenoTotals.staked), won: round(kenoTotals.won), payoutRate: rate(kenoTotals.staked, kenoTotals.won) },
      coinflip: { spins: coinTotals.spins, staked: round(coinTotals.staked), won: round(coinTotals.won), payoutRate: rate(coinTotals.staked, coinTotals.won) },
      scratch: { spins: scratchTotals.spins, staked: round(scratchTotals.staked), won: round(scratchTotals.won), payoutRate: rate(scratchTotals.staked, scratchTotals.won) },
      ...(Object.fromEntries(HOUSE_GAMES.map((game) => [game, { spins: houseTotals[game].spins, staked: round(houseTotals[game].staked), won: round(houseTotals[game].won), payoutRate: rate(houseTotals[game].staked, houseTotals[game].won) }])) as Record<HouseGame, { spins: number; staked: number; won: number; payoutRate: number | null }>),
    };

    const platform = await this.prisma.platformSettings.findUnique({ where: { id: "default" }, select: { casinoEnabled: true, casinoGamesOff: true } });
    const owners =
      actor.role === Role.SUPER_ADMIN || actor.role === Role.OWNER
        ? await this.prisma.user.findMany({
            where: actor.role === Role.OWNER ? { id: actor.id } : { role: Role.OWNER },
            orderBy: { username: "asc" },
            select: { id: true, username: true, casinoEnabled: true, casinoGamesOff: true },
          })
        : [];
    const myOwner = actor.role === Role.MANAGER && actor.parentId ? await this.prisma.user.findUnique({ where: { id: actor.parentId }, select: { casinoEnabled: true, casinoGamesOff: true } }) : null;
    const siteOff = (platform?.casinoGamesOff ?? []).filter(isCasinoGame);
    return {
      from: period.from.toISOString(),
      to: period.to.toISOString(),
      siteOpen: Boolean(platform?.casinoEnabled),
      /** Which switches this viewer can change: Super Admin both, an Owner their team's, a Manager none. */
      canSwitchSite: actor.role === Role.SUPER_ADMIN,
      teams: owners.map((owner) => ({ ownerId: owner.id, username: owner.username, open: owner.casinoEnabled, gamesOff: owner.casinoGamesOff.filter(isCasinoGame) })),
      /** A Manager's team: whether their Owner has it open. */
      teamOpen: actor.role === Role.MANAGER ? Boolean(myOwner?.casinoEnabled) : null,
      /**
       * The games this viewer can switch or see: every game for Super Admin,
       * and for Owners and Managers only those Super Admin left on.
       */
      gameList: actor.role === Role.SUPER_ADMIN ? [...CASINO_GAMES] : CASINO_GAMES.filter((game) => !siteOff.includes(game)),
      /** Super Admin only: the games turned off for the whole site. */
      siteGamesOff: actor.role === Role.SUPER_ADMIN ? siteOff : [],
      /** A Manager's team: the games their Owner turned off. */
      teamGamesOff: actor.role === Role.MANAGER ? (myOwner?.casinoGamesOff ?? []).filter(isCasinoGame) : null,
      totals: {
        ...totals,
        staked: Math.round(totals.staked * 100) / 100,
        won: Math.round(totals.won * 100) / 100,
        net: Math.round((totals.staked - totals.won) * 100) / 100,
        /** What spins paid back, in percent of what they cost; null before any spin. */
        payoutRate: totals.staked > 0 ? Math.round((totals.won / totals.staked) * 1000) / 10 : null,
      },
      games,
      players,
    };
  }

  /**
   * Turns one game on or off: for the whole site (Super Admin, no ownerId),
   * or for one Owner's team (that Owner, or Super Admin). A game Super Admin
   * turned off is hidden from Owners, so they can't switch it.
   */
  async setGame(actor: Actor, game: CasinoGame, open: boolean, ownerId?: string, ipAddress?: string) {
    const toggle = (list: string[]) => (open ? list.filter((g) => g !== game) : [...new Set([...list, game])]);
    if (actor.role === Role.SUPER_ADMIN && !ownerId) {
      const platform = await this.prisma.platformSettings.findUnique({ where: { id: "default" }, select: { casinoGamesOff: true } });
      const off = toggle(platform?.casinoGamesOff ?? []);
      await this.prisma.platformSettings.upsert({ where: { id: "default" }, create: { id: "default", casinoGamesOff: off }, update: { casinoGamesOff: off } });
      await this.audit.log({ actorId: actor.id, action: open ? "casino.game_on_site" : "casino.game_off_site", ipAddress, metadata: { game } });
      return { game, open };
    }
    const target = ownerId ?? actor.id;
    if (actor.role === Role.OWNER && target !== actor.id) throw new ForbiddenException("Owners can only switch games for their own team");
    if (actor.role !== Role.SUPER_ADMIN && actor.role !== Role.OWNER) throw new ForbiddenException("Only Super Admin and Owners can switch games");
    const owner = await this.prisma.user.findUnique({ where: { id: target }, select: { role: true, casinoGamesOff: true } });
    if (owner?.role !== Role.OWNER) throw new NotFoundException("Owner not found");
    if (actor.role === Role.OWNER) {
      const platform = await this.prisma.platformSettings.findUnique({ where: { id: "default" }, select: { casinoGamesOff: true } });
      if (platform?.casinoGamesOff.includes(game)) throw new NotFoundException("That game isn't available");
    }
    await this.prisma.user.update({ where: { id: target }, data: { casinoGamesOff: toggle(owner.casinoGamesOff) } });
    await this.audit.log({ actorId: actor.id, action: open ? "casino.game_on_team" : "casino.game_off_team", targetId: target, ipAddress, metadata: { game } });
    return { game, open, ownerId: target };
  }

  /** Opens or closes the Casino: for the site (Super Admin, no ownerId) or for one Owner's team. */
  async setOpen(actor: Actor, open: boolean, ownerId?: string, ipAddress?: string) {
    if (actor.role === Role.SUPER_ADMIN && !ownerId) {
      await this.prisma.platformSettings.upsert({ where: { id: "default" }, create: { id: "default", casinoEnabled: open }, update: { casinoEnabled: open } });
      await this.audit.log({ actorId: actor.id, action: open ? "casino.open_site" : "casino.close_site", ipAddress });
      return { open };
    }
    const target = ownerId ?? actor.id;
    if (actor.role === Role.OWNER && target !== actor.id) throw new ForbiddenException("Owners can only open or close the Casino for their own team");
    if (actor.role !== Role.SUPER_ADMIN && actor.role !== Role.OWNER) throw new ForbiddenException("Only Super Admin and Owners can open or close the Casino");
    const owner = await this.prisma.user.findUnique({ where: { id: target }, select: { role: true } });
    if (owner?.role !== Role.OWNER) throw new NotFoundException("Owner not found");
    await this.prisma.user.update({ where: { id: target }, data: { casinoEnabled: open } });
    await this.audit.log({ actorId: actor.id, action: open ? "casino.open_team" : "casino.close_team", targetId: target, ipAddress });
    return { open, ownerId: target };
  }
}
