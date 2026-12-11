import { BadRequestException, Injectable } from "@nestjs/common";
import { Actor } from "../auth/permissions";
import { formatAll } from "../money";
import * as Baccarat from "./baccarat";
import * as Candy from "./candy";
import * as Crash from "./crash";
import * as Deep from "./deep";
import * as Clov from "./clov";
import * as Vault from "./vault";
import * as Eclipse from "./eclipse";
import * as Hilo from "./hilo";
import * as Quarry from "./quarry";
import * as Reef from "./reef";
import { HouseService } from "./house.service";
import * as Tower from "./tower";
import * as Wheel from "./wheel";

/**
 * Money Wheel, Baccarat, Hi-Lo, Tower, Crash and Sweet Bonanza 2500: each game's rules (in its
 * own file) on the shared money side (HouseService). Every request returns the
 * new balance, so the page never has to guess it.
 */
@Injectable()
export class HouseGamesService {
  constructor(private readonly house: HouseService) {
    // A round nobody finished: Hi-Lo and Tower cash out what they've won (or give the stake back if
    // nothing was played); Crash plays itself out (an automatic cash-out, or the crash).
    house.onIdle<Hilo.Round>("hilo", (state) => (state.steps.some((step) => step.correct === true) ? { state: Hilo.cashOut(state), payoutCents: Hilo.cashOut(state).payout } : "refund"));
    house.onIdle<Tower.Round>("tower", (state) => (state.picks.length > 0 ? { state: Tower.cashOut(state), payoutCents: Tower.cashOut(state).payout } : "refund"));
    house.onIdle<Crash.Round>("crash", (state, now) => {
      const settled = Crash.advance(state, now);
      return { state: settled, payoutCents: settled.payout };
    });
  }

  // ——— Money Wheel ———

  async wheelState(actor: Actor) {
    return { ...(await this.house.basics(actor, "wheel", Wheel.BETS)), game: { name: Wheel.GAME_NAME, bets: Wheel.BETS, risks: Wheel.RISKS, wheels: Object.fromEntries(Wheel.RISKS.map((risk) => [risk, Wheel.WHEELS[risk].map((value) => value / 100)])) } };
  }

  async wheelSpin(actor: Actor, bet: number, risk: string) {
    if (!(Wheel.RISKS as readonly string[]).includes(risk)) throw new BadRequestException("Pick low, medium or high risk.");
    let spun: { segment: number; multiplier: number } = { segment: 0, multiplier: 0 };
    const result = await this.house.instant(actor, "wheel", bet, Wheel.BETS, (stakeCents, draw) => {
      spun = Wheel.spin(risk as Wheel.Risk, draw);
      return { payoutCents: Wheel.winCents(stakeCents, spun.multiplier), record: { risk, segment: spun.segment, multiplier: spun.multiplier / 100 } };
    });
    return { id: result.id, balance: result.balance, risk, segment: spun.segment, multiplier: spun.multiplier / 100, bet, win: Wheel.winCents(Math.round(bet * 100), spun.multiplier) / 100 };
  }

  // ——— Sweet Bonanza 2500 ———

  async candyState(actor: Actor) {
    const basics = await this.house.basics(actor, "candy", Candy.BETS);
    return {
      ...basics,
      // The history only needs each round's headline, not every board it went through.
      recent: basics.recent.map((row) => {
        const round = row.round as { win?: number; freeSpins?: number; capped?: boolean; mode?: string; bet?: number } | null;
        return {
          ...row,
          round: round ? { game: "candy" as const, win: round.win ?? 0, freeSpins: round.freeSpins ?? 0, capped: round.capped ?? false, mode: (round.mode ?? "NORMAL") as Candy.Mode, bet: round.bet ?? row.bet } : null,
        };
      }),
      game: {
        name: Candy.GAME_NAME,
        bets: Candy.BETS,
        columns: Candy.COLUMNS,
        rows: Candy.ROWS,
        paying: Candy.PAYING,
        scatter: Candy.SCATTER,
        minCount: Candy.MIN_COUNT,
        /** What 8–9, 10–11 and 12 or more of each candy pay, in times the stake. */
        pays: Object.fromEntries(Candy.PAYING.map((symbol) => [symbol, Candy.PAYS[symbol].map((pay) => pay / 100)])),
        /** Lollipops anywhere: 4, 5 and 6 or more, in times the stake. */
        scatterPays: { 4: Candy.SCATTER_PAYS[4] / 100, 5: Candy.SCATTER_PAYS[5] / 100, 6: Candy.SCATTER_PAYS[6] / 100 },
        freeSpins: Candy.FREE_SPINS,
        moreFreeSpins: Candy.MORE_FREE_SPINS,
        scattersForFree: Candy.SCATTERS_FOR_FREE,
        scattersForMore: Candy.SCATTERS_FOR_MORE,
        multipliers: Candy.MULTIPLIERS.map(([value]) => value),
        super1Multipliers: Candy.SUPER1_MULTIPLIERS.map(([value]) => value),
        super2Multipliers: Candy.SUPER2_MULTIPLIERS.map(([value]) => value),
        spins1Multipliers: Candy.SPINS1_MULTIPLIERS.map(([value]) => value),
        spins2Multipliers: Candy.SPINS2_MULTIPLIERS.map(([value]) => value),
        /** How many times as often the ante bets give free spins. */
        anteChance: Candy.ANTE_CHANCE,
        maxWin: Candy.MAX_WIN,
        /** What each way to play costs, in times the bet. */
        cost: Candy.COST,
        /** Free spins can be bought, and the special bets that cost 10 times the bet or more played, only at a bet up to this. */
        maxBuyBet: Candy.MAX_BUY_BET,
      },
    };
  }

  /**
   * A paid spin with every free spin it gives, settled at once; the page plays them back from what this returns.
   * `mode`: a normal spin, a special bet (ANTE1, ANTE2, SPINS1, SPINS2), or free spins bought outright (BUY,
   * SUPER1, SUPER2). Purchases and the special bets that cost 10 times the bet or more take bets up to
   * Candy.MAX_BUY_BET only.
   */
  async candySpin(actor: Actor, bet: number, mode: string = "NORMAL") {
    if (!(Candy.MODES as readonly string[]).includes(mode)) throw new BadRequestException("Pick a normal spin, a special bet, or free spins to buy.");
    const how = mode as Candy.Mode;
    if (Candy.isLimitedMode(how) && bet > Candy.MAX_BUY_BET) {
      throw new BadRequestException(
        Candy.isBoughtMode(how)
          ? `Free spins can be bought at a bet of up to ${Candy.MAX_BUY_BET.toFixed(2)} ALL.`
          : `This special bet can be played at a bet of up to ${Candy.MAX_BUY_BET.toFixed(2)} ALL.`,
      );
    }
    let round: Candy.Round | null = null;
    const result = await this.house.instant(
      actor,
      "candy",
      bet,
      Candy.BETS,
      (betCents, draw) => {
        round = Candy.play(draw, how);
        return { payoutCents: Candy.winCents(betCents, round.win), record: { ...Candy.record(round), bet } };
      },
      how === "NORMAL" ? undefined : (betCents) => Candy.costCents(betCents, how),
    );
    const played = round as unknown as Candy.Round;
    return { id: result.id, balance: result.balance, bet, mode: how, cost: result.stake, win: Candy.winCents(Math.round(bet * 100), played.win) / 100, round: Candy.record(played) };
  }

  // ——— Great Blue TM ———

  async reefState(actor: Actor) {
    const basics = await this.house.basics(actor, "reef", Reef.BETS);
    return {
      ...basics,
      // The history only needs each round's headline: what it won and on how many lines (no free spins or bonus: every
      // spin pays from its lines alone). Rounds from before lines could be picked played all 25.
      recent: basics.recent.map((row) => {
        const round = row.round as { win?: number; capped?: boolean; lines?: number } | null;
        return { ...row, round: round ? { game: "reef" as const, win: round.win ?? 0, capped: round.capped ?? false, lines: round.lines ?? Reef.LINES } : null };
      }),
      game: {
        name: Reef.GAME_NAME,
        bets: Reef.BETS,
        reels: Reef.REELS,
        rows: Reef.ROWS,
        lines: Reef.LINES,
        symbols: Reef.SYMBOLS,
        lineShapes: Reef.LINE_SHAPES,
        /** In line bets (a 25th of the bet on all lines): [2, 3, 4, 5] of a kind; 0 doesn't pay. */
        linePays: Reef.LINE_PAYS,
        maxWin: Reef.MAX_WIN,
        payoutRate: Reef.PAYOUT_RATE,
      },
    };
  }

  /**
   * A paid spin on the first `lines` lines, settled at once; the page plays it back from what this returns. `bet` is
   * the bet on all 25 lines (one of Reef.BETS, so the limits read it as always); the spin costs `lines` 25ths of it.
   */
  async reefSpin(actor: Actor, bet: number, lines: number = Reef.LINES) {
    if (!Reef.isLines(lines)) throw new BadRequestException(`Play 1 to ${Reef.LINES} lines.`);
    let round: Reef.Round | null = null;
    const result = await this.house.instant(
      actor,
      "reef",
      bet,
      Reef.BETS,
      (betCents, draw) => {
        round = Reef.play(draw, lines);
        return { payoutCents: Reef.winCents(betCents, round.win), record: { ...Reef.record(round, lines), bet } };
      },
      lines === Reef.LINES ? undefined : (betCents) => Reef.costCents(betCents, lines),
    );
    const played = round as unknown as Reef.Round;
    return { id: result.id, balance: result.balance, bet, lines, cost: result.stake, win: Reef.winCents(Math.round(bet * 100), played.win) / 100, round: Reef.record(played, lines) };
  }

  // ——— Crystal Quarry ———

  async quarryState(actor: Actor) {
    const basics = await this.house.basics(actor, "quarry", Quarry.BETS);
    return {
      ...basics,
      // The history only needs each round's headline, not its boards.
      recent: basics.recent.map((row) => {
        const round = row.round as { win?: number; capped?: boolean; freeSpins?: number; tremor?: boolean } | null;
        return {
          ...row,
          round: round ? { game: "quarry" as const, win: round.win ?? 0, capped: round.capped ?? false, freeSpins: round.freeSpins ?? 0, tremor: round.tremor ?? false } : null,
        };
      }),
      game: {
        name: Quarry.GAME_NAME,
        bets: Quarry.BETS,
        reels: Quarry.REELS,
        minRows: Quarry.MIN_ROWS,
        maxRows: Quarry.MAX_ROWS,
        maxWays: Quarry.MAX_WAYS,
        high: Quarry.HIGH,
        low: Quarry.LOW,
        /** What a symbol pays for every way on 3, 4, 5 and 6 reels, in times the bet. */
        pays: Object.fromEntries(Object.entries(Quarry.PAYS).map(([symbol, pays]) => [symbol, pays.map((pay) => pay / Quarry.UNIT)])),
        baseMultipliers: Quarry.BASE_MULTIPLIERS,
        freeMultipliers: Quarry.FREE_MULTIPLIERS,
        freeSpins: Quarry.FREE_SPINS,
        morePerReel: Quarry.MORE_PER_REEL,
        minReels: Quarry.MIN_REELS,
        maxWin: Quarry.MAX_WIN,
        payoutRate: Quarry.PAYOUT_RATE,
      },
    };
  }

  /** A paid spin with every free spin it gives, settled at once; the page plays it back from what this returns. */
  async quarrySpin(actor: Actor, bet: number) {
    let round: Quarry.Round | null = null;
    const result = await this.house.instant(actor, "quarry", bet, Quarry.BETS, (betCents, draw) => {
      round = Quarry.play(draw);
      return { payoutCents: Quarry.winCents(betCents, round.win), record: { ...Quarry.record(round), bet } };
    });
    const played = round as unknown as Quarry.Round;
    return { id: result.id, balance: result.balance, bet, cost: result.stake, win: Quarry.winCents(Math.round(bet * 100), played.win) / 100, round: Quarry.record(played) };
  }

  // ——— Fishin' Bonanza ———

  async deepState(actor: Actor) {
    const basics = await this.house.basics(actor, "deep", Deep.BETS);
    return {
      ...basics,
      // The history only needs each round's headline, not its grids.
      recent: basics.recent.map((row) => {
        const round = row.round as { win?: number; capped?: boolean; freeSpins?: number; jackpot?: Deep.JackpotName | null } | null;
        return {
          ...row,
          round: round ? { game: "deep" as const, win: round.win ?? 0, capped: round.capped ?? false, freeSpins: round.freeSpins ?? 0, jackpot: round.jackpot ?? null } : null,
        };
      }),
      game: {
        name: Deep.GAME_NAME,
        bets: Deep.BETS,
        reels: Deep.REELS,
        rows: Deep.ROWS,
        lines: Deep.LINES,
        lineShapes: Deep.LINE_SHAPES,
        high: Deep.HIGH,
        low: Deep.LOW,
        /** Line wins for 2, 3, 4 and 5 in a row, in times the bet (a line bet is a tenth of it). */
        linePays: Object.fromEntries(Object.entries(Deep.LINE_PAYS).map(([symbol, pays]) => [symbol, pays.map((pay) => (pay * Deep.LINE_BET) / Deep.UNIT)])),
        /** Free spins for 3, 4 and 5 clams. */
        scatterSpins: Deep.SCATTER_SPINS,
        fishValues: Deep.FISH_VALUES.map(([times]) => times),
        /** Each creature's cash value in times the bet, once the meter has lit it. */
        creatureValues: Deep.CREATURE_VALUES,
        clamsPerStage: Deep.CLAMS_PER_STAGE,
        stages: Deep.STAGES,
        jackpots: Deep.JACKPOTS.map(({ name, times }) => ({ name, times })),
        maxWin: Deep.MAX_WIN,
        payoutRate: Deep.PAYOUT_RATE,
      },
    };
  }

  /** A paid spin with every free spin it gives, settled at once; the page plays it back from what this returns. */
  async deepSpin(actor: Actor, bet: number) {
    let round: Deep.Round | null = null;
    const result = await this.house.instant(actor, "deep", bet, Deep.BETS, (betCents, draw) => {
      round = Deep.play(draw);
      return { payoutCents: Deep.winCents(betCents, round.win), record: { ...Deep.record(round), bet } };
    });
    const played = round as unknown as Deep.Round;
    return { id: result.id, balance: result.balance, bet, cost: result.stake, win: Deep.winCents(Math.round(bet * 100), played.win) / 100, round: Deep.record(played) };
  }

  // ——— Zeus Vs Hades Gods Of War 250 ———

  async eclipseState(actor: Actor) {
    const basics = await this.house.basics(actor, "eclipse", Eclipse.BETS);
    return {
      ...basics,
      // The history only needs each round's headline, not every spin it played.
      recent: basics.recent.map((row) => {
        const round = row.round as { win?: number; freeSpins?: number; capped?: boolean; mode?: string; profile?: string; bet?: number } | null;
        return {
          ...row,
          round: round
            ? {
                game: "eclipse" as const,
                win: round.win ?? 0,
                freeSpins: round.freeSpins ?? 0,
                capped: round.capped ?? false,
                mode: (round.mode ?? "NORMAL") as Eclipse.Mode,
                profile: (round.profile ?? "SUN") as Eclipse.Profile,
                bet: round.bet ?? row.bet,
              }
            : null,
        };
      }),
      game: {
        name: Eclipse.GAME_NAME,
        bets: Eclipse.BETS,
        reels: Eclipse.REELS,
        rows: Eclipse.ROWS,
        lines: Eclipse.LINES,
        lineShapes: Eclipse.LINE_SHAPES,
        paying: Eclipse.PAYING,
        profiles: Eclipse.PROFILES,
        /** What 3, 4 and 5 in a row pay, in times the bet (WILD: wilds alone, and the eclipse). */
        pays: Object.fromEntries(Object.entries(Eclipse.PAYS).map(([symbol, pays]) => [symbol, pays.map((pay) => pay / 100)])),
        multipliers: Eclipse.MULTIPLIER_VALUES,
        freeSpins: Eclipse.FREE_SPINS,
        scattersForFree: Eclipse.SCATTERS_FOR_FREE,
        scatterReels: Eclipse.SCATTER_REELS,
        spins2Multiplier: Eclipse.SPINS2_MULTIPLIER,
        super2Multiplier: Eclipse.SUPER2_MULTIPLIER,
        maxWin: Eclipse.MAX_WIN,
        /** What each way to play costs, in times the bet, by side. */
        cost: Eclipse.COST,
        /** A super spin or a purchase can't cost more than this, in ALL. */
        maxFeatureCost: Eclipse.MAX_FEATURE_COST,
        payoutRate: Eclipse.PAYOUT_RATE,
        spins2PayoutRate: Eclipse.SPINS2_PAYOUT_RATE,
        /** Coins per spin at a normal bet (the bet multiplier): a coin is a tenth of the bet. */
        coinsPerBet: 10,
      },
    };
  }

  /**
   * A paid spin with the free spins it gives, or free spins bought, settled at once; the page plays them back from
   * what this returns. `profile` is the side played (SUN or MOON); `mode` a normal spin, a super spin (SPINS1,
   * SPINS2) or a purchase (BUY, SUPER1, SUPER2). Anything but a normal spin can cost Eclipse.MAX_FEATURE_COST at most.
   */
  async eclipseSpin(actor: Actor, bet: number, profile: string = "SUN", mode: string = "NORMAL") {
    if (!Eclipse.isProfile(profile)) throw new BadRequestException("Pick the Sun or the Moon.");
    if (!Eclipse.isMode(mode)) throw new BadRequestException("Pick a normal spin, a super spin, or free spins to buy.");
    if (mode !== "NORMAL" && bet * Eclipse.COST[profile][mode] > Eclipse.MAX_FEATURE_COST) {
      throw new BadRequestException(`This costs more than ${formatAll(Eclipse.MAX_FEATURE_COST)}: pick a smaller bet.`);
    }
    let round: Eclipse.Round | null = null;
    const result = await this.house.instant(
      actor,
      "eclipse",
      bet,
      Eclipse.BETS,
      (betCents, draw) => {
        round = Eclipse.play(draw, profile, mode);
        return { payoutCents: Eclipse.winCents(betCents, round.win), record: { ...Eclipse.record(round), bet } };
      },
      mode === "NORMAL" ? undefined : (betCents) => Eclipse.costCents(betCents, profile, mode),
    );
    const played = round as unknown as Eclipse.Round;
    return { id: result.id, balance: result.balance, bet, profile, mode, cost: result.stake, win: Eclipse.winCents(Math.round(bet * 100), played.win) / 100, round: Eclipse.record(played) };
  }

  // ——— 5 Clover Fire ———

  async clovState(actor: Actor) {
    const basics = await this.house.basics(actor, "clov", Clov.BETS);
    return {
      ...basics,
      // The history only needs each round's win; the last round's grid rests on the reels as the game opens.
      recent: basics.recent.map((row, index) => {
        const round = row.round as { win?: number; grid?: Clov.Grid } | null;
        return { ...row, round: round ? { game: "clov" as const, win: round.win ?? 0, ...(index === 0 && round.grid ? { grid: round.grid } : {}) } : null };
      }),
      game: {
        name: Clov.GAME_NAME,
        bets: Clov.BETS,
        reels: Clov.REELS,
        rows: Clov.ROWS,
        lines: Clov.LINES,
        lineShapes: Clov.LINE_SHAPES,
        paying: Clov.PAYING,
        /** Line wins for 2, 3, 4 and 5 in a row, in times the bet (a line bet is a fifth of it). */
        linePays: Object.fromEntries(Object.entries(Clov.LINE_PAYS).map(([symbol, pays]) => [symbol, pays.map((pay) => (pay * Clov.LINE_BET) / Clov.UNIT)])),
        /** The gold star's pays for 3, 4 and 5 anywhere, and the blue star's for all three, in times the bet. */
        starPays: Clov.STAR_PAYS,
        blueStarPay: Clov.BLUE_STAR_PAY,
        wildReels: Clov.WILD_REELS,
        blueStarReels: Clov.BLUE_STAR_REELS,
        payoutRate: Clov.PAYOUT_RATE,
      },
    };
  }

  /** One paid spin, settled at once; the page plays it back from what this returns. */
  async clovSpin(actor: Actor, bet: number) {
    let round: Clov.Round | null = null;
    const result = await this.house.instant(actor, "clov", bet, Clov.BETS, (betCents, draw) => {
      round = Clov.play(draw);
      return { payoutCents: Clov.winCents(betCents, round.win), record: { ...Clov.record(round), bet } };
    });
    const played = round as unknown as Clov.Round;
    return { id: result.id, balance: result.balance, bet, cost: result.stake, win: Clov.winCents(Math.round(bet * 100), played.win) / 100, round: Clov.record(played) };
  }

  // ——— Jungle Vault ———

  async vaultState(actor: Actor) {
    const basics = await this.house.basics(actor, "vault", Vault.BETS);
    // The sticky symbols on the cells come from the last round, for every bet and chance level.
    const carry = Vault.readCarry(basics.recent[0]?.round);
    return {
      ...basics,
      // The history only needs each round's win and which bonus games it started.
      recent: basics.recent.map((row) => {
        const round = row.round as { win?: number; level?: number; coin?: { win: number; grand: boolean } | null; cat?: { win: number; grand: boolean } | null; gamble?: { staked: number; won: boolean } } | null;
        return {
          ...row,
          round: round
            ? {
                game: "vault" as const,
                /** A double or nothing (x2), not a round of the game. */
                gamble: round.gamble ? { staked: round.gamble.staked, won: round.gamble.won } : null,
                win: round.win ?? 0,
                level: round.level ?? 1,
                coin: round.coin ? { win: round.coin.win, grand: round.coin.grand } : null,
                cat: round.cat ? { win: round.cat.win, grand: round.cat.grand } : null,
              }
            : null,
        };
      }),
      /** The sticky symbols waiting on the cells, by "{bet in cents}:{chance level}", with ":low" or ":high" after it away from standard volatility. */
      sticky: carry,
      game: {
        name: Vault.GAME_NAME,
        bets: Vault.BETS,
        levels: Vault.LEVELS,
        volatilities: Vault.VOLATILITIES,
        columns: Vault.COLUMNS,
        rows: Vault.ROWS,
        trigger: Vault.TRIGGER,
        respins: Vault.RESPINS,
        lineShapes: Vault.LINE_SHAPES,
        /** What 2, 3, 4 and 5 panthers in a row pay, in times the bet. */
        linePays: Vault.LINE_PAYS,
        jackpots: Vault.JACKPOTS,
        grand: Vault.GRAND,
        maxWin: Vault.MAX_WIN,
        coinValues: [Vault.COIN_VALUES[0][0], Vault.COIN_VALUES[Vault.COIN_VALUES.length - 1][0]],
        fireValues: [Vault.FIRE_VALUES[0][0], Vault.FIRE_VALUES[Vault.FIRE_VALUES.length - 1][0]],
        potMults: [Vault.POT_MULTS[0][0], Vault.POT_MULTS[Vault.POT_MULTS.length - 1][0]],
        catMults: [Vault.CAT_MULTS[0][0], Vault.CAT_MULTS[Vault.CAT_MULTS.length - 1][0]],
        stickySpins: [Vault.STICKY_SPINS[0], Vault.STICKY_SPINS[Vault.STICKY_SPINS.length - 1]],
        payoutRate: Vault.PAYOUT_RATE,
        /** What each shop buy costs, in bets, at each volatility. */
        buyPrices: Vault.BUY_PRICES,
      },
    };
  }

  /**
   * One paid spin at a chance level, settled at once with any bonus game it starts; the page plays it back from what
   * this returns. The sticky symbols come from the Player's last round, read under their lock.
   */
  async vaultSpin(actor: Actor, bet: number, level: Vault.Level, volatility: Vault.Volatility = "standard") {
    if (!Vault.isLevel(level)) throw new BadRequestException("Pick a chance level of x2, x5 or x10, or none");
    if (!Vault.isVolatility(volatility)) throw new BadRequestException("Pick a low, standard or high volatility");
    let played: (ReturnType<typeof Vault.record> & { open: Vault.Open | null }) | null = null;
    const result = await this.house.instant(
      actor,
      "vault",
      bet,
      Vault.BETS,
      (betCents, draw, previous) => {
        const carry = Vault.readCarry(previous);
        const key = Vault.stickyKey(betCents, level, volatility);
        const round = Vault.play(level, carry[key] ?? Vault.emptyBoard(), draw, volatility);
        played = { ...Vault.record(round, carry, key), open: Vault.openAfter(Vault.winCents(betCents, round.win), 0) };
        return { payoutCents: Vault.winCents(betCents, round.win), record: { ...played, bet } };
      },
      (betCents) => Vault.costCents(betCents, level),
      true,
    );
    const round = played as unknown as ReturnType<typeof Vault.record>;
    return { id: result.id, balance: result.balance, bet, level, volatility, cost: result.stake, win: Vault.winCents(Math.round(bet * 100), round.win) / 100, round };
  }

  /**
   * A bought Coin Vault at the Player's volatility, settled at once; the page plays it back from what this returns.
   * The base game's sticky symbols are kept as they were.
   */
  async vaultBuy(actor: Actor, bet: number, kind: Vault.Buy, volatility: Vault.Volatility = "standard", level: Vault.Level = 1) {
    if (!Vault.isBuy(kind)) throw new BadRequestException("Pick one of the shop's five buys");
    if (!Vault.isLevel(level)) throw new BadRequestException("Pick a chance level of x2, x5 or x10, or none");
    if (!Vault.isVolatility(volatility)) throw new BadRequestException("Pick a low, standard or high volatility");
    let played: (ReturnType<typeof Vault.record> & { open: Vault.Open | null }) | null = null;
    const result = await this.house.instant(
      actor,
      "vault",
      bet,
      Vault.BETS,
      (betCents, draw, previous) => {
        const carry = Vault.readCarry(previous);
        // The sticky symbols waiting at this bet, chance level and volatility, handed back untouched so the board shows them again.
        const round = Vault.buy(kind, carry[Vault.stickyKey(betCents, level, volatility)] ?? Vault.emptyBoard(), draw, volatility);
        // The carry goes on as it was: a bought game touches no sticky symbols.
        played = { ...Vault.record(round, carry, "bought"), carry, open: Vault.openAfter(Vault.winCents(betCents, round.win), 0) };
        return { payoutCents: Vault.winCents(betCents, round.win), record: { ...played, bet, bought: kind } };
      },
      (betCents) => Vault.buyCents(betCents, kind, volatility),
      true,
    );
    const round = played as unknown as ReturnType<typeof Vault.record>;
    return { id: result.id, balance: result.balance, bet, level: 1, volatility, bought: kind, cost: result.stake, win: Vault.winCents(Math.round(bet * 100), round.win) / 100, round };
  }

  /**
   * Double or nothing (x2) on the last Jungle Vault win, which is already in the balance: half the time it doubles,
   * otherwise it's lost. Recorded like a round, with the win at risk as its stake. The sticky symbols carry on.
   */
  async vaultGamble(actor: Actor, amount?: number) {
    const last = (await this.house.basics(actor, "vault", Vault.BETS, 1)).recent[0];
    const open = Vault.readOpen(last?.round);
    if (!last || !open) throw new BadRequestException("There's no win to double. Spin first.");
    // The page says which win it's showing: another tab may have doubled or lost it since.
    if (amount !== undefined && Math.round(amount * 100) !== open.cents) throw new BadRequestException("That win has changed. Spin again.");
    // The chip the round was played at (its row's bet is what it cost), only to pass the stake checks.
    const stored = Number((last.round as { bet?: unknown } | null)?.bet);
    const bet = (Vault.BETS as readonly number[]).includes(stored) ? stored : Vault.BETS[0];
    let outcome: { won: boolean; cents: number; open: Vault.Open | null } | null = null;
    const result = await this.house.instant(
      actor,
      "vault",
      bet,
      Vault.BETS,
      (betCents, draw, previous) => {
        // Another spin or guess got in first: this one is off.
        const now = Vault.readOpen(previous);
        if (!now || now.cents !== open.cents || now.steps !== open.steps) throw new BadRequestException("That win has already been taken. Spin again.");
        const won = draw(2) === 0;
        const cents = won ? open.cents * 2 : 0;
        outcome = { won, cents, open: won ? Vault.openAfter(cents, open.steps + 1) : null };
        const carry = Vault.readCarry(previous);
        return { payoutCents: cents, record: { gamble: { staked: open.cents / 100, won, step: open.steps + 1 }, win: cents / betCents, carry, open: outcome.open, bet } };
      },
      () => open.cents,
      true,
    );
    const done = outcome as unknown as { won: boolean; cents: number; open: Vault.Open | null };
    return { id: result.id, balance: result.balance, won: done.won, win: done.cents / 100, open: done.open ? { amount: done.open.cents / 100, steps: done.open.steps, stepsLeft: Vault.GAMBLE_STEPS - done.open.steps } : null };
  }

  // ——— Baccarat ———

  async baccaratState(actor: Actor) {
    return { ...(await this.house.basics(actor, "baccarat", Baccarat.BETS)), game: { name: Baccarat.GAME_NAME, bets: Baccarat.BETS, sides: Baccarat.SIDES } };
  }

  async baccaratDeal(actor: Actor, bet: number, side: string) {
    if (!(Baccarat.SIDES as readonly string[]).includes(side)) throw new BadRequestException("Bet on Player, Banker or Tie.");
    let hand: Baccarat.Hand | null = null;
    let payout = 0;
    const result = await this.house.instant(actor, "baccarat", bet, Baccarat.BETS, (stakeCents, draw) => {
      hand = Baccarat.deal(draw);
      payout = Baccarat.payoutCents(stakeCents, side as Baccarat.Side, hand.winner);
      return { payoutCents: payout, record: { side, ...hand } };
    });
    return { id: result.id, balance: result.balance, side, hand: hand!, bet, win: payout / 100 };
  }

  // ——— Hi-Lo ———

  async hiloState(actor: Actor) {
    const [basics, open] = await Promise.all([this.house.basics(actor, "hilo", Hilo.BETS), this.house.openRound(actor.id, "hilo")]);
    return { ...basics, round: open ? Hilo.publicView(open.state as unknown as Hilo.Round) : null, game: { name: Hilo.GAME_NAME, bets: Hilo.BETS, maxWin: Hilo.MAX_WIN } };
  }

  async hiloStart(actor: Actor, bet: number) {
    const result = await this.house.start(actor, "hilo", bet, Hilo.BETS, (cents, draw) => Hilo.startRound(cents, draw));
    return { round: Hilo.publicView(result.state), balance: result.balance };
  }

  async hiloGuess(actor: Actor, guess: string) {
    if (!(Hilo.GUESSES as readonly string[]).includes(guess)) throw new BadRequestException("Guess higher, lower, or skip the card.");
    const result = await this.house.step<Hilo.Round>(actor, "hilo", (state, draw) => {
      const next = Hilo.guess(state, guess as Hilo.Guess, draw);
      return { state: next, over: next.phase !== "PLAY", payoutCents: next.payout };
    }, Hilo.HiloError);
    return { round: Hilo.publicView(result.state), balance: result.balance };
  }

  async hiloCashOut(actor: Actor) {
    const result = await this.house.step<Hilo.Round>(actor, "hilo", (state) => {
      const next = Hilo.cashOut(state);
      return { state: next, over: true, payoutCents: next.payout };
    }, Hilo.HiloError);
    return { round: Hilo.publicView(result.state), balance: result.balance };
  }

  // ——— Tower ———

  async towerState(actor: Actor) {
    const [basics, open] = await Promise.all([this.house.basics(actor, "tower", Tower.BETS), this.house.openRound(actor.id, "tower")]);
    return {
      ...basics,
      recent: basics.recent.map((row) => ({ ...row, round: row.round ? publicRecord(row.round as unknown as Tower.Round & { game: string }) : null })),
      round: open ? Tower.publicView(open.state as unknown as Tower.Round) : null,
      game: { name: Tower.GAME_NAME, bets: Tower.BETS, floors: Tower.FLOORS, levels: Tower.LEVELS, shapes: Tower.LEVEL_SHAPE, ladders: Object.fromEntries(Tower.LEVELS.map((level) => [level, Tower.ladder(level)])), maxWin: Tower.MAX_WIN },
    };
  }

  async towerStart(actor: Actor, bet: number, level: string) {
    if (!(Tower.LEVELS as readonly string[]).includes(level)) throw new BadRequestException("Pick easy, medium, hard or expert.");
    const result = await this.house.start(actor, "tower", bet, Tower.BETS, (cents, draw) => Tower.startRound(cents, level as Tower.Level, draw));
    return { round: Tower.publicView(result.state), balance: result.balance };
  }

  async towerClimb(actor: Actor, door: number) {
    const result = await this.house.step<Tower.Round>(actor, "tower", (state) => {
      const next = Tower.climb(state, door);
      return { state: next, over: next.phase !== "PLAY", payoutCents: next.payout };
    }, Tower.TowerError);
    return { round: Tower.publicView(result.state), balance: result.balance };
  }

  async towerCashOut(actor: Actor) {
    const result = await this.house.step<Tower.Round>(actor, "tower", (state) => {
      const next = Tower.cashOut(state);
      return { state: next, over: true, payoutCents: next.payout };
    }, Tower.TowerError);
    return { round: Tower.publicView(result.state), balance: result.balance };
  }

  // ——— Crash ———

  async crashState(actor: Actor) {
    // A round that has crashed (or cashed out by itself) since the last look is settled first.
    if (await this.house.openRound(actor.id, "crash")) await this.crashCheck(actor).catch(() => undefined);
    const [basics, open] = await Promise.all([this.house.basics(actor, "crash", Crash.BETS, 30), this.house.openRound(actor.id, "crash")]);
    const now = this.house.now();
    return {
      ...basics,
      round: open ? Crash.publicView(open.state as unknown as Crash.Round, now) : null,
      game: { name: Crash.GAME_NAME, bets: Crash.BETS, growth: Crash.GROWTH, minAuto: Crash.MIN_AUTO, maxMultiplier: Crash.MAX_MULTIPLIER },
    };
  }

  async crashStart(actor: Actor, bet: number, auto: number | null) {
    let autoHundredths: number | null = null;
    if (auto !== null && auto !== undefined) {
      autoHundredths = Math.round(Number(auto) * 100);
      if (!Number.isFinite(autoHundredths) || autoHundredths < Crash.MIN_AUTO * 100 || autoHundredths > Crash.MAX_MULTIPLIER * 100) {
        throw new BadRequestException(`An automatic cash-out is from ${Crash.MIN_AUTO.toFixed(2)}× to ${Crash.MAX_MULTIPLIER}×.`);
      }
    }
    const result = await this.house.start(actor, "crash", bet, Crash.BETS, (cents, draw, now) => Crash.startRound(cents, autoHundredths, draw, now));
    // It may have crashed at 1.00× straight away: settled at once.
    const settled = Crash.advance(result.state, this.house.now());
    if (settled.phase !== "PLAY") return this.crashCheck(actor);
    return { round: Crash.publicView(result.state, this.house.now()), balance: result.balance };
  }

  /** Where the round stands now; one that has crashed, or reached its automatic cash-out, is settled. */
  async crashCheck(actor: Actor) {
    const result = await this.house.step<Crash.Round>(actor, "crash", (state, _draw, now) => {
      const next = Crash.advance(state, now);
      return { state: next, over: next.phase !== "PLAY", payoutCents: next.payout };
    }, Crash.CrashError, "There's no Crash round in play.");
    return { round: Crash.publicView(result.state, this.house.now()), balance: result.balance };
  }

  async crashCashOut(actor: Actor) {
    const result = await this.house.step<Crash.Round>(actor, "crash", (state, _draw, now) => {
      const next = Crash.cashOut(state, now);
      return { state: next, over: true, payoutCents: next.payout };
    }, Crash.CrashError, "There's no Crash round in play.");
    return { round: Crash.publicView(result.state, this.house.now()), balance: result.balance };
  }
}

/** A finished climb as shown in the history: everything, the traps included. */
function publicRecord(round: Tower.Round & { game: string }) {
  return Tower.publicView(round);
}
