import { Body, Controller, Get, Post, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiProperty, ApiTags } from "@nestjs/swagger";
import { Throttle } from "@nestjs/throttler";
import { Role } from "@prisma/client";
import { Type } from "class-transformer";
import { IsIn, IsInt, IsNumber, IsOptional, Max, Min } from "class-validator";
import { AuthGuard } from "../auth/auth.guard";
import { CurrentActor } from "../auth/current-actor.decorator";
import { MfaGuard } from "../auth/mfa.guard";
import type { Actor } from "../auth/permissions";
import { Roles } from "../auth/roles.decorator";
import { RolesGuard } from "../auth/roles.guard";
import { Idempotent } from "../idempotency/idempotency.interceptor";
import { SIDES as BACCARAT_SIDES } from "./baccarat";
import { MODES as CANDY_MODES } from "./candy";
import { MODES as ECLIPSE_MODES, PROFILES as ECLIPSE_PROFILES } from "./eclipse";
import { GUESSES } from "./hilo";
import { HouseGamesService } from "./house-games.service";
import { LEVELS } from "./tower";
import { BUYS as VAULT_BUYS, LEVELS as VAULT_LEVELS, VOLATILITIES as VAULT_VOLATILITIES } from "./vault";
import { RISKS } from "./wheel";

class StakeDto {
  @ApiProperty({ description: "The stake, in ALL" })
  @IsNumber()
  bet!: number;
}

class WheelDto extends StakeDto {
  @ApiProperty({ enum: RISKS })
  @IsIn([...RISKS])
  risk!: string;
}

class CandySpinDto extends StakeDto {
  @ApiProperty({ enum: CANDY_MODES, required: false, description: "A normal spin (default), the Special Bet, or free spins to buy" })
  @IsOptional()
  @IsIn([...CANDY_MODES])
  mode?: string;
}

class ReefSpinDto extends StakeDto {
  @ApiProperty({ required: false, minimum: 1, maximum: 25, description: "How many lines to play, from the first; all 25 when left out. `bet` is the bet on all 25 lines, and the spin costs lines/25 of it." })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(25)
  lines?: number;
}

class EclipseSpinDto extends StakeDto {
  @ApiProperty({ enum: ECLIPSE_PROFILES, required: false, description: "The side played: SUN (free spins more often, smaller) or MOON (rarer, bigger). SUN when left out." })
  @IsOptional()
  @IsIn([...ECLIPSE_PROFILES])
  profile?: string;

  @ApiProperty({ enum: ECLIPSE_MODES, required: false, description: "A normal spin (default), a super spin, or free spins to buy" })
  @IsOptional()
  @IsIn([...ECLIPSE_MODES])
  mode?: string;
}

class VaultSpinDto extends StakeDto {
  @ApiProperty({ enum: VAULT_LEVELS, required: false, description: "The chance level: the spin costs this many bets and starts both bonus games about this many times as often. 1 (off) when left out." })
  @IsOptional()
  @Type(() => Number)
  @IsIn([...VAULT_LEVELS])
  level?: number;

  @ApiProperty({ enum: VAULT_VOLATILITIES, required: false, description: "The volatility: low starts the bonus games more often and they pay less, high less often and they pay more. Standard when left out." })
  @IsOptional()
  @IsIn([...VAULT_VOLATILITIES])
  volatility?: string;
}

class VaultGambleDto {
  @ApiProperty({ required: false, description: "The win the page is showing, in ALL; refused if it's no longer the one open to double." })
  @IsOptional()
  @IsNumber()
  amount?: number;
}

class VaultBuyDto extends StakeDto {
  @ApiProperty({ enum: Object.keys(VAULT_BUYS), description: "Which of the shop's Coin Vault buys: low, standard, high, extreme or double (DOUBLE EXTREME)." })
  @IsIn(Object.keys(VAULT_BUYS))
  kind!: string;

  @ApiProperty({ enum: VAULT_VOLATILITIES, required: false, description: "The volatility it plays at, which sets its price. Standard when left out." })
  @IsOptional()
  @IsIn([...VAULT_VOLATILITIES])
  volatility?: string;

  @ApiProperty({ enum: VAULT_LEVELS, required: false, description: "The chance level in play, only to hand back its sticky symbols; it doesn't change the buy." })
  @IsOptional()
  @IsIn([...VAULT_LEVELS])
  level?: number;
}

class BaccaratDto extends StakeDto {
  @ApiProperty({ enum: BACCARAT_SIDES })
  @IsIn([...BACCARAT_SIDES])
  side!: string;
}

class HiloGuessDto {
  @ApiProperty({ enum: GUESSES })
  @IsIn([...GUESSES])
  guess!: string;
}

class TowerStartDto extends StakeDto {
  @ApiProperty({ enum: LEVELS })
  @IsIn([...LEVELS])
  level!: string;
}

class TowerClimbDto {
  @ApiProperty({ description: "The door to open on the next floor, from 0 on the left" })
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(3)
  door!: number;
}

class CrashStartDto extends StakeDto {
  @ApiProperty({ required: false, description: "Cash out by itself at this multiplier (1.01 to 5000), or leave it out" })
  @IsOptional()
  @IsNumber()
  auto?: number | null;
}

/**
 * Money Wheel, Baccarat, Hi-Lo, Tower, Crash and Sweet Bonanza 2500. Every move that touches the
 * balance takes an Idempotency-Key, so a repeated request gets the first answer back.
 */
@ApiTags("casino")
@ApiBearerAuth()
@UseGuards(AuthGuard, MfaGuard, RolesGuard)
@Controller("casino")
export class HouseGamesController {
  constructor(private readonly games: HouseGamesService) {}

  @Get("wheel")
  @Roles(Role.PLAYER)
  wheelState(@CurrentActor() actor: Actor) {
    return this.games.wheelState(actor);
  }

  @Post("wheel/spin")
  @Roles(Role.PLAYER)
  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  @Idempotent()
  wheelSpin(@CurrentActor() actor: Actor, @Body() body: WheelDto) {
    return this.games.wheelSpin(actor, body.bet, body.risk);
  }

  @Get("candy")
  @Roles(Role.PLAYER)
  candyState(@CurrentActor() actor: Actor) {
    return this.games.candyState(actor);
  }

  @Post("candy/spin")
  @Roles(Role.PLAYER)
  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  @Idempotent()
  candySpin(@CurrentActor() actor: Actor, @Body() body: CandySpinDto) {
    return this.games.candySpin(actor, body.bet, body.mode ?? "NORMAL");
  }

  @Get("reef")
  @Roles(Role.PLAYER)
  reefState(@CurrentActor() actor: Actor) {
    return this.games.reefState(actor);
  }

  @Post("reef/spin")
  @Roles(Role.PLAYER)
  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  @Idempotent()
  reefSpin(@CurrentActor() actor: Actor, @Body() body: ReefSpinDto) {
    return this.games.reefSpin(actor, body.bet, body.lines ?? 25);
  }

  @Get("eclipse")
  @Roles(Role.PLAYER)
  eclipseState(@CurrentActor() actor: Actor) {
    return this.games.eclipseState(actor);
  }

  @Post("eclipse/spin")
  @Roles(Role.PLAYER)
  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  @Idempotent()
  eclipseSpin(@CurrentActor() actor: Actor, @Body() body: EclipseSpinDto) {
    return this.games.eclipseSpin(actor, body.bet, body.profile ?? "SUN", body.mode ?? "NORMAL");
  }

  @Get("quarry")
  @Roles(Role.PLAYER)
  quarryState(@CurrentActor() actor: Actor) {
    return this.games.quarryState(actor);
  }

  @Post("quarry/spin")
  @Roles(Role.PLAYER)
  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  @Idempotent()
  quarrySpin(@CurrentActor() actor: Actor, @Body() body: StakeDto) {
    return this.games.quarrySpin(actor, body.bet);
  }

  @Get("deep")
  @Roles(Role.PLAYER)
  deepState(@CurrentActor() actor: Actor) {
    return this.games.deepState(actor);
  }

  @Post("deep/spin")
  @Roles(Role.PLAYER)
  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  @Idempotent()
  deepSpin(@CurrentActor() actor: Actor, @Body() body: StakeDto) {
    return this.games.deepSpin(actor, body.bet);
  }

  @Get("clov")
  @Roles(Role.PLAYER)
  clovState(@CurrentActor() actor: Actor) {
    return this.games.clovState(actor);
  }

  @Post("clov/spin")
  @Roles(Role.PLAYER)
  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  @Idempotent()
  clovSpin(@CurrentActor() actor: Actor, @Body() body: StakeDto) {
    return this.games.clovSpin(actor, body.bet);
  }

  @Get("vault")
  @Roles(Role.PLAYER)
  vaultState(@CurrentActor() actor: Actor) {
    return this.games.vaultState(actor);
  }

  @Post("vault/spin")
  @Roles(Role.PLAYER)
  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  @Idempotent()
  vaultSpin(@CurrentActor() actor: Actor, @Body() body: VaultSpinDto) {
    return this.games.vaultSpin(actor, body.bet, (body.level ?? 1) as 1 | 2 | 5 | 10, (body.volatility ?? "standard") as "low" | "standard" | "high");
  }

  /** Double or nothing on the last Jungle Vault win. Like a spin, a repeated request gets the first answer back. */
  @Post("vault/gamble")
  @Roles(Role.PLAYER)
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Idempotent()
  vaultGamble(@CurrentActor() actor: Actor, @Body() body: VaultGambleDto) {
    return this.games.vaultGamble(actor, body.amount);
  }

  @Post("vault/buy")
  @Roles(Role.PLAYER)
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Idempotent()
  vaultBuy(@CurrentActor() actor: Actor, @Body() body: VaultBuyDto) {
    return this.games.vaultBuy(actor, body.bet, body.kind as "low" | "standard" | "high" | "extreme" | "double", (body.volatility ?? "standard") as "low" | "standard" | "high", (body.level ?? 1) as 1 | 2 | 5 | 10);
  }

  @Get("baccarat")
  @Roles(Role.PLAYER)
  baccaratState(@CurrentActor() actor: Actor) {
    return this.games.baccaratState(actor);
  }

  @Post("baccarat/deal")
  @Roles(Role.PLAYER)
  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  @Idempotent()
  baccaratDeal(@CurrentActor() actor: Actor, @Body() body: BaccaratDto) {
    return this.games.baccaratDeal(actor, body.bet, body.side);
  }

  @Get("hilo")
  @Roles(Role.PLAYER)
  hiloState(@CurrentActor() actor: Actor) {
    return this.games.hiloState(actor);
  }

  @Post("hilo/start")
  @Roles(Role.PLAYER)
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Idempotent()
  hiloStart(@CurrentActor() actor: Actor, @Body() body: StakeDto) {
    return this.games.hiloStart(actor, body.bet);
  }

  @Post("hilo/guess")
  @Roles(Role.PLAYER)
  @Throttle({ default: { limit: 180, ttl: 60_000 } })
  @Idempotent()
  hiloGuess(@CurrentActor() actor: Actor, @Body() body: HiloGuessDto) {
    return this.games.hiloGuess(actor, body.guess);
  }

  @Post("hilo/cashout")
  @Roles(Role.PLAYER)
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Idempotent()
  hiloCashOut(@CurrentActor() actor: Actor) {
    return this.games.hiloCashOut(actor);
  }

  @Get("tower")
  @Roles(Role.PLAYER)
  towerState(@CurrentActor() actor: Actor) {
    return this.games.towerState(actor);
  }

  @Post("tower/start")
  @Roles(Role.PLAYER)
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Idempotent()
  towerStart(@CurrentActor() actor: Actor, @Body() body: TowerStartDto) {
    return this.games.towerStart(actor, body.bet, body.level);
  }

  @Post("tower/climb")
  @Roles(Role.PLAYER)
  @Throttle({ default: { limit: 180, ttl: 60_000 } })
  @Idempotent()
  towerClimb(@CurrentActor() actor: Actor, @Body() body: TowerClimbDto) {
    return this.games.towerClimb(actor, body.door);
  }

  @Post("tower/cashout")
  @Roles(Role.PLAYER)
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Idempotent()
  towerCashOut(@CurrentActor() actor: Actor) {
    return this.games.towerCashOut(actor);
  }

  @Get("crash")
  @Roles(Role.PLAYER)
  crashState(@CurrentActor() actor: Actor) {
    return this.games.crashState(actor);
  }

  @Post("crash/start")
  @Roles(Role.PLAYER)
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Idempotent()
  crashStart(@CurrentActor() actor: Actor, @Body() body: CrashStartDto) {
    return this.games.crashStart(actor, body.bet, body.auto ?? null);
  }

  /** Where the round stands: asked about twice a second while it climbs, so a crash shows straight away. */
  @Post("crash/check")
  @Roles(Role.PLAYER)
  @Throttle({ default: { limit: 600, ttl: 60_000 } })
  crashCheck(@CurrentActor() actor: Actor) {
    return this.games.crashCheck(actor);
  }

  @Post("crash/cashout")
  @Roles(Role.PLAYER)
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Idempotent()
  crashCashOut(@CurrentActor() actor: Actor) {
    return this.games.crashCashOut(actor);
  }
}
