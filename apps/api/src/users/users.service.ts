import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { BalanceTransactionStatus, BalanceTransactionType, BetStatus, NotificationSeverity, NotificationType, Prisma, Role, UserStatus } from "@prisma/client";
import { AuditService } from "../audit/audit.service";
import { ClerkService } from "../auth/clerk.service";
import { Actor, canCreateRole, canDelegateTo, roleRequiresMfa } from "../auth/permissions";
import { FieldEncryptionService } from "../crypto/field-encryption.service";
import { PrismaService } from "../prisma.service";
import { playableGames } from "../casino/access";
import { addDays, midnight, startOfDay } from "../time";
import { CreateUserDto } from "./dto/create-user.dto";
import { AdjustBalanceDto, DelegateCreditDto, ReclaimCreditDto } from "./dto/balance-transaction.dto";
import { UpdateUserDto } from "./dto/update-user.dto";
import { HierarchyService } from "./hierarchy.service";
import { NotificationsService } from "../notifications/notifications.service";
import { type ResultsScope, periodResults } from "../commissions/results";
import { RealtimeService } from "../realtime/realtime.service";
import { AuditQueryDto } from "./dto/audit-query.dto";
import { MoneyQueryDto, type MoneyKind } from "./dto/money-query.dto";
import { formatAll } from "../money";

/** Fields safe to return to clients — never includes email/password/ciphertext. */
const publicUserSelect = {
  id: true,
  username: true,
  role: true,
  parentId: true,
  status: true,
  balance: true,
  balanceLimit: true,
  managerCapacity: true,
  commissionRate: true,
  casinoCommissionRate: true,
  approvalLimit: true,
  createdAt: true,
} as const;

function privateEmailFor(username: string): string {
  return `${username.toLowerCase()}@users.bast.internal`;
}

/** Roles that hold direct Players/Managers and so need a delegation capacity. */
function holdsDirectReports(role: Role): boolean {
  return role === Role.OWNER || role === Role.MANAGER;
}

/**
 * Delegations above this amount need a second person's sign-off before any
 * balance moves. Super Admin is exempt: it is the top of the chain, so there
 * is nobody above it to approve.
 */
const APPROVAL_THRESHOLD = 10000;
/** An Owner's transfers wait for Super Admin's approval only above this. */
const OWNER_APPROVAL_THRESHOLD = 1_000_000;
/** The most a Manager can move in one transfer (an Owner's larger ones wait for Super Admin's approval instead). */
const MAX_TRANSFER = 1_000_000;
/** The most a balance can hold (numeric(12, 2)). */
const MAX_BALANCE = 9_999_999_999.99;

const HAS_HISTORY = "This account has bets or money history, so it can't be deleted without changing past reports. Suspend it instead.";

/** Most accounts a bulk action may touch at once. */
const BULK_LIMIT = 100;
/** How long a Player waits between two top-up requests. */
const TOP_UP_REQUEST_GAP_MS = 30 * 60_000;

const TRANSFER_TYPES = [BalanceTransactionType.DELEGATION, BalanceTransactionType.RECLAIM, BalanceTransactionType.ADJUSTMENT];

/** The ledger types behind each choice in the Money page's "What" filter; "all" has no filter. */
const MONEY_KIND_TYPES: Record<Exclude<MoneyKind, "all">, BalanceTransactionType[]> = {
  transfers: TRANSFER_TYPES,
  given: [BalanceTransactionType.DELEGATION],
  taken: [BalanceTransactionType.RECLAIM],
  corrections: [BalanceTransactionType.ADJUSTMENT],
  bets: [BalanceTransactionType.BET_STAKE, BalanceTransactionType.BET_SETTLEMENT, BalanceTransactionType.BET_REFUSED],
  casino: [BalanceTransactionType.CASINO],
};

/** A statement asked for without dates covers this many days back, not the account's whole history. */
const STATEMENT_DEFAULT_DAYS = 90;
/** The most lines one statement returns; past it the answer says `truncated` and a shorter period is needed. */
const STATEMENT_MAX_LINES = 10_000;

function dateRange(from?: string, to?: string) {
  const parse = (value: string) => {
    const date = new Date(value);
    // Some routes take the dates straight from the query string: a bad one is the caller's mistake, not a server error.
    if (Number.isNaN(date.getTime())) throw new BadRequestException("Invalid date");
    return date;
  };
  return from || to ? { createdAt: { ...(from ? { gte: parse(from) } : {}), ...(to ? { lte: parse(to) } : {}) } } : {};
}

/**
 * Extra work done inside a credit move's own database transaction, so it
 * commits or rolls back together with the money: `before` runs ahead of any
 * change (to lock and check), `after` once the ledger entry exists.
 */
export type LedgerHooks = {
  before?: (tx: Prisma.TransactionClient) => Promise<void>;
  after?: (tx: Prisma.TransactionClient, transactionId: string) => Promise<void>;
};

/** The ledger's filters (UsersService.ledgerFilter). */
export type LedgerFilter = { from?: string; to?: string; q?: string; kind?: string; direction?: string };

@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clerk: ClerkService,
    private readonly hierarchy: HierarchyService,
    private readonly audit: AuditService,
    private readonly crypto: FieldEncryptionService,
    private readonly notifications: NotificationsService,
    private readonly realtime: RealtimeService,
  ) {}

  /**
   * Largest delegation this actor can make without anyone's sign-off. A
   * Manager uses their own limit, else their Owner's team-wide default for
   * Managers, else the platform default. Everyone else uses the default.
   */
  private async approvalThreshold(actor: Pick<Actor, "role" | "approvalLimit" | "parentId">): Promise<number> {
    if (actor.role === Role.OWNER) return OWNER_APPROVAL_THRESHOLD;
    if (actor.role !== Role.MANAGER) return APPROVAL_THRESHOLD;
    if (actor.approvalLimit !== null) return Number(actor.approvalLimit);
    const owner = actor.parentId
      ? await this.prisma.user.findUnique({ where: { id: actor.parentId }, select: { role: true, managerApprovalLimit: true } })
      : null;
    if (owner?.role === Role.OWNER && owner.managerApprovalLimit !== null) return Number(owner.managerApprovalLimit);
    return APPROVAL_THRESHOLD;
  }

  async me(actor: Actor, mfaEnforcementEnabled: boolean) {
    let mfaEnabled = false;
    const mfaRequired = roleRequiresMfa(actor.role) && mfaEnforcementEnabled;
    if (mfaEnforcementEnabled) {
      try {
        mfaEnabled = await this.clerk.hasTotpEnabled(actor.clerkId);
      } catch {
        mfaEnabled = false;
      }

    }
    const parent = actor.parentId
      ? await this.prisma.user.findUnique({
          where: { id: actor.parentId },
          select: { id: true, username: true, role: true },
        })
      : null;
    return {
      id: actor.id,
      username: actor.username,
      role: actor.role,
      parentId: actor.parentId,
      parent,
      status: actor.status,
      balance: Number(actor.balance),
      balanceLimit: Number(actor.balanceLimit),
      managerCapacity: actor.managerCapacity,
      commissionRate: Number(actor.commissionRate),
      approvalLimit: await this.approvalThreshold(actor),
      mfaRequired,
      mfaEnabled,
      mfaSatisfied: !mfaRequired || mfaEnabled,
      /** Player only: the Casino tab is open to them, with at least one game on. */
      casinoOpen: actor.role === Role.PLAYER ? (await playableGames(this.prisma, actor)).length > 0 : false,
    };
  }

  async securityOverview(actor: Actor) {
    const [sessions, activity, loginHistory] = await Promise.all([
      this.clerk.api.sessions.getSessionList({ userId: actor.clerkId }),
      // Warnings only: refused sign-ins and requests the security check stopped. Every successful sign-in is in the history.
      this.prisma.auditLog.findMany({
        where: { OR: [{ actorId: actor.id }, { targetId: actor.id }], action: { in: ["auth.failure", "auth.refused", "security.integrity_failure"] } },
        orderBy: { createdAt: "desc" },
        take: 30,
        select: { id: true, action: true, ipAddress: true, metadata: true, createdAt: true },
      }),
      this.prisma.loginHistory.findMany({ where: { userId: actor.id }, orderBy: { lastSeenAt: "desc" }, take: 30, select: { id: true, sessionId: true, ipAddress: true, device: true, browser: true, location: true, lastSeenAt: true, createdAt: true } }),
    ]);

    // What each signed-in device is and where it was last seen, from its sign-in history.
    const seen = await this.prisma.loginHistory.findMany({
      where: { userId: actor.id, sessionId: { in: sessions.data.map((session) => session.id) } },
      select: { sessionId: true, ipAddress: true, device: true, browser: true, location: true },
    });
    const bySession = new Map(seen.map((row) => [row.sessionId, row]));
    return {
      sessions: sessions.data.map((session) => ({
        id: session.id,
        status: session.status,
        lastActiveAt: session.lastActiveAt,
        expireAt: session.expireAt,
        abandonAt: session.abandonAt,
        device: bySession.get(session.id)?.device ?? null,
        browser: bySession.get(session.id)?.browser ?? null,
        ipAddress: bySession.get(session.id)?.ipAddress ?? null,
        location: bySession.get(session.id)?.location ?? null,
      })),
      activity: [...activity, ...newPlaces(loginHistory)].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()).slice(0, 30),
      loginHistory,
    };
  }

  async revokeSession(actor: Actor, sessionId: string) {
    const sessions = await this.clerk.api.sessions.getSessionList({ userId: actor.clerkId });
    if (!sessions.data.some((session) => session.id === sessionId)) {
      throw new NotFoundException("Session not found");
    }
    await this.clerk.api.sessions.revokeSession(sessionId);
    await this.audit.log({ actorId: actor.id, action: "auth.session_revoke", metadata: { sessionId } });
    return { ok: true };
  }

  async revokeOtherSessions(actor: Actor, currentSessionId?: string) {
    // Without this device's session every session counts as "other", this one included.
    if (!currentSessionId) throw new BadRequestException("We couldn't tell which device this is, so nothing was signed out. Refresh the page and try again.");
    const sessions = await this.clerk.api.sessions.getSessionList({ userId: actor.clerkId });
    const otherSessions = sessions.data.filter((session) => session.id !== currentSessionId);
    await Promise.all(otherSessions.map((session) => this.clerk.api.sessions.revokeSession(session.id)));
    await this.audit.log({ actorId: actor.id, action: "auth.sessions_revoke_other", metadata: { count: otherSessions.length } });
    return { revoked: otherSessions.length };
  }

  async listVisible(actor: Actor) {
    if (actor.role === Role.SUPER_ADMIN) {
      return this.prisma.user.findMany({
        orderBy: { createdAt: "desc" },
        select: publicUserSelect,
      });
    }

    const descendantIds = await this.hierarchy.getDescendantIds(actor.id);
    return this.prisma.user.findMany({
      where: { id: { in: [actor.id, ...descendantIds] } },
      orderBy: { createdAt: "desc" },
      select: publicUserSelect,
    });
  }

  /** Ids an Owner (or Manager) may see in reports and audit logs: themselves and their whole downline. */
  private async scopeIds(actor: Actor): Promise<string[] | null> {
    if (actor.role === Role.SUPER_ADMIN) return null;
    return [actor.id, ...(await this.hierarchy.getDescendantIds(actor.id))];
  }

  /**
   * Super Admin: the whole platform, broken down by Owner.
   * Owner: their own business only, broken down by Manager.
   * Manager: their own Players only.
   */
  async report(actor: Actor) {
    if (actor.role === Role.PLAYER) {
      throw new ForbiddenException("Reports are restricted to Super Admins, Owners and Managers");
    }
    const scope = await this.scopeIds(actor);

    const [users, recentAudit] = await Promise.all([
      this.prisma.user.findMany({
        where: scope ? { id: { in: scope } } : {},
        orderBy: { createdAt: "asc" },
        select: publicUserSelect,
      }),
      this.prisma.auditLog.findMany({
        where: scope ? { OR: [{ actorId: { in: scope } }, { targetId: { in: scope } }] } : {},
        orderBy: { createdAt: "desc" },
        take: 25,
        select: {
          id: true,
          action: true,
          targetId: true,
          createdAt: true,
          actor: { select: { username: true, role: true } },
          target: { select: { username: true, role: true } },
        },
      }),
    ]);

    const roleBreakdown = {
      OWNER: users.filter((user) => user.role === Role.OWNER).length,
      MANAGER: users.filter((user) => user.role === Role.MANAGER).length,
      PLAYER: users.filter((user) => user.role === Role.PLAYER).length,
    };
    const statusBreakdown = {
      ACTIVE: users.filter((user) => user.status === UserStatus.ACTIVE).length,
      SUSPENDED: users.filter((user) => user.status === UserStatus.SUSPENDED).length,
    };
    // The accounts each role manages directly: Owners for Super Admin,
    // Managers for an Owner, Players for a Manager.
    const accountRole = actor.role === Role.SUPER_ADMIN ? Role.OWNER : actor.role === Role.OWNER ? Role.MANAGER : Role.PLAYER;
    const accounts = users.filter((user) => user.role === accountRole);
    const downline = users.filter((user) => user.id !== actor.id);

    return {
      generatedAt: new Date().toISOString(),
      totals: {
        users: users.length,
        owners: roleBreakdown.OWNER,
        managers: roleBreakdown.MANAGER,
        players: roleBreakdown.PLAYER,
        active: statusBreakdown.ACTIVE,
        suspended: statusBreakdown.SUSPENDED,
        totalBalance: downline.reduce((total, user) => total + Number(user.balance), 0),
      },
      roleBreakdown,
      statusBreakdown,
      accountRole,
      accounts: accounts.map((account) => ({
        id: account.id,
        username: account.username,
        status: account.status,
        balance: Number(account.balance),
        commissionRate: Number(account.commissionRate),
        directReports: users.filter((user) => user.parentId === account.id).length,
      })),
      recentAudit,
    };
  }

  /** An Owner's own commission rate (Super Admin's cut) or a Manager's (their Owner's cut to them). */
  async commissionRate(actor: Actor, id: string) {
    const target = await this.prisma.user.findUnique({ where: { id }, select: { id: true, role: true, parentId: true, commissionRate: true, casinoCommissionRate: true } });
    if (!target) throw new NotFoundException("User not found");
    if (target.role !== Role.OWNER && target.role !== Role.MANAGER) {
      throw new BadRequestException("Only Owners and Managers have a commission rate");
    }
    if (!(await this.canManageCommissionRate(actor, target))) {
      throw new ForbiddenException("You cannot view this commission rate");
    }
    // casinoRate: the Casino's own rate, or null when it's the same as on matches.
    return { rate: Number(target.commissionRate), casinoRate: target.casinoCommissionRate === null ? null : Number(target.casinoCommissionRate) };
  }

  /**
   * Sets the commission on matches (`rate`) and, when given, the one on the Casino (`casinoRate`; null makes it the same
   * as on matches again). Each applies to bets and rounds from now on: those already placed keep the rate they were made at.
   */
  async setCommissionRate(actor: Actor, id: string, rate: number, ipAddress?: string, casinoRate?: number | null) {
    const target = await this.prisma.user.findUnique({ where: { id }, select: { id: true, role: true, parentId: true } });
    if (!target) throw new NotFoundException("User not found");
    if (target.role !== Role.OWNER && target.role !== Role.MANAGER) {
      throw new BadRequestException("Only Owners and Managers have a commission rate");
    }
    if (!(await this.canManageCommissionRate(actor, target))) {
      throw new ForbiddenException("You cannot set this commission rate");
    }
    const updated = await this.prisma.user.update({
      where: { id },
      data: { commissionRate: rate, ...(casinoRate !== undefined ? { casinoCommissionRate: casinoRate } : {}) },
      select: publicUserSelect,
    });
    await this.audit.log({ actorId: actor.id, action: "user.commission_rate_update", targetId: id, ipAddress, metadata: { rate, ...(casinoRate !== undefined ? { casinoRate } : {}) } });
    await this.notifications.create({
      userId: id,
      type: NotificationType.COMMISSION_RATE_UPDATED,
      title: "Commission rate updated",
      message: casinoRate !== undefined && casinoRate !== null && casinoRate !== rate ? `Your commission rate was set to ${rate}% on matches and ${casinoRate}% on the Casino.` : `Your commission rate was set to ${rate}%.`,
      deepLink: "/dashboard",
      metadata: { actorId: actor.id, rate },
    });
    return updated;
  }

  /** Only the target's own direct parent (whoever set them up in the hierarchy) may manage their rate. */
  private async canManageCommissionRate(actor: Actor, target: { role: Role; parentId: string | null }): Promise<boolean> {
    if (actor.role === Role.SUPER_ADMIN) return true;
    return target.parentId === actor.id;
  }

  async auditLog(actor: Actor, query: AuditQueryDto) {
    if (actor.role === Role.PLAYER) {
      throw new ForbiddenException("Audit logs are restricted to Super Admins, Owners and Managers");
    }
    // Owners and Managers only ever see entries where they or someone in their downline is
    // the actor or the target.
    const scope = await this.scopeIds(actor);
    const limit = Math.min(query.limit ?? 50, 100);
    const page = query.page ?? 1;
    const searchUsers = async (value?: string, role?: Role) => value?.trim()
      ? this.prisma.user.findMany({
          where: {
            OR: [{ id: { equals: value.trim() } }, { username: { contains: value.trim(), mode: "insensitive" } }],
            ...(role ? { role } : {}),
          },
          select: { id: true },
        })
      : [];
    const [actorUsers, targetUsers, roleUsers] = await Promise.all([
      searchUsers(query.actor, query.actor ? query.role : undefined),
      searchUsers(query.target, query.target ? query.role : undefined),
      query.role ? this.prisma.user.findMany({ where: { role: query.role }, select: { id: true } }) : [],
    ]);
    const filters = {
      ...(query.actor ? { actorId: { in: actorUsers.map((user) => user.id) } } : {}),
      ...(query.target ? { targetId: { in: targetUsers.map((user) => user.id) } } : {}),
      ...(query.role && !query.actor && !query.target ? {
        OR: [
          { actorId: { in: roleUsers.map((user) => user.id) } },
          { targetId: { in: roleUsers.map((user) => user.id) } },
        ],
      } : {}),
      ...(query.action ? { action: { contains: query.action.trim(), mode: "insensitive" as const } } : {}),
      ...(query.from || query.to ? { createdAt: {
        ...(query.from ? { gte: new Date(query.from) } : {}),
        ...(query.to ? { lte: new Date(query.to) } : {}),
      } } : {}),
    };
    const where = scope
      ? { AND: [filters, { OR: [{ actorId: { in: scope } }, { targetId: { in: scope } }] }] }
      : filters;
    const [items, total] = await Promise.all([
      this.prisma.auditLog.findMany({
        where, orderBy: { createdAt: "desc" }, skip: (page - 1) * limit, take: limit,
        select: { id: true, action: true, ipAddress: true, metadata: true, createdAt: true,
          actor: { select: { id: true, username: true, role: true } },
          target: { select: { id: true, username: true, role: true } } },
      }),
      this.prisma.auditLog.count({ where }),
    ]);
    return { items, total, page, limit, pages: Math.ceil(total / limit) };
  }

  async createUser(actor: Actor, dto: CreateUserDto, ipAddress?: string) {
    if (!canCreateRole(actor.role, dto.role)) {
      await this.audit.log({
        actorId: actor.id,
        action: "authz.failure",
        ipAddress,
        metadata: { reason: "cannot_create_role", role: dto.role },
      });
      throw new ForbiddenException(`Role ${actor.role} cannot create ${dto.role}`);
    }

    let parentId = actor.id;
    if (dto.parentId) {
      if (dto.role !== Role.PLAYER) {
        throw new BadRequestException("Only Players can be assigned to a Manager");
      }
      if (!(await this.hierarchy.canActOn(actor, dto.parentId))) {
        throw new ForbiddenException("Assigned Manager is outside your hierarchy subtree");
      }
      const manager = await this.prisma.user.findUnique({
        where: { id: dto.parentId },
        select: { role: true, status: true },
      });
      if (!manager) throw new NotFoundException("Assigned Manager not found");
      if (manager.role !== Role.MANAGER) {
        throw new BadRequestException("Players can only be assigned to Managers");
      }
      if (manager.status !== UserStatus.ACTIVE) {
        throw new BadRequestException("Players cannot be assigned to a suspended Manager");
      }
      parentId = dto.parentId;
    }

    if (dto.role === Role.PLAYER) {
      const parent = await this.prisma.user.findUniqueOrThrow({ where: { id: parentId }, select: { managerCapacity: true } });
      const assigned = await this.prisma.user.count({ where: { parentId, role: Role.PLAYER } });
      if (assigned >= parent.managerCapacity) {
        throw new BadRequestException(`This account has reached its player capacity (${parent.managerCapacity})`);
      }
    }

    const username = dto.username.toLowerCase();
    const privateEmail = privateEmailFor(username);
    const emailHash = this.crypto.blindIndex(privateEmail);

    const existing = await this.prisma.user.findFirst({
      where: { OR: [{ username }, { emailHash }] },
    });
    if (existing) {
      throw new ConflictException("Username already registered");
    }

    let clerkUser: { id: string };
    try {
      clerkUser = await this.clerk.createUser({
        username,
        password: dto.password,
      });
    } catch (error) {
      await this.audit.log({
        actorId: actor.id,
        action: "user.create.failure",
        ipAddress,
        metadata: { reason: "clerk_create_failed", username },
      });
      throw new BadRequestException(clerkRefusal(error, "create"));
    }

    // Only a failed insert rolls the Clerk account back: once the row exists, the
    // sign-in it points at has to stay, whatever happens to the logging after.
    const user = await this.prisma.user
      .create({
        data: {
          clerkId: clerkUser.id,
          username,
          emailCipher: this.crypto.encrypt(privateEmail),
          emailHash,
          role: dto.role,
          parentId,
          status: UserStatus.ACTIVE,
        },
        select: publicUserSelect,
      })
      .catch(async () => {
        await this.clerk.deleteUser(clerkUser.id);
        await this.audit.log({
          actorId: actor.id,
          action: "user.create.failure",
          ipAddress,
          metadata: { reason: "db_create_failed", clerkId: clerkUser.id },
        });
        throw new ConflictException("Failed to persist user; Clerk account rolled back");
      });

    await this.audit.log({
      actorId: actor.id,
      action: "user.create",
      targetId: user.id,
      ipAddress,
      metadata: { role: user.role, username: user.username },
    });
    if (user.role === Role.PLAYER && parentId !== actor.id) {
      const manager = await this.prisma.user.findUnique({ where: { id: parentId }, select: { username: true } });
      if (manager) {
        await this.notifications.create({
          userId: parentId,
          type: NotificationType.ACCOUNT_REASSIGNED,
          title: "New player assigned",
          message: `${user.username} was assigned to your team.`,
          deepLink: `/dashboard/users?userId=${user.id}`,
          metadata: { userId: user.id },
        });
      }
      await this.notifications.create({
        userId: user.id,
        type: NotificationType.ACCOUNT_REASSIGNED,
        title: "Account assigned",
        message: `Your account was assigned to manager ${manager?.username ?? "your manager"}.`,
        deepLink: `/dashboard/users?userId=${parentId}`,
        metadata: { managerId: parentId },
      });
    }

    return user;
  }

  async getById(actor: Actor, id: string, ipAddress?: string) {
    const target = await this.prisma.user.findUnique({
      where: { id },
      select: publicUserSelect,
    });
    if (!target) throw new NotFoundException("User not found");

    const allowed = await this.hierarchy.canActOn(actor, id);
    if (!allowed) {
      await this.audit.log({
        actorId: actor.id,
        action: "authz.failure",
        targetId: id,
        ipAddress,
        metadata: { reason: "outside_subtree" },
      });
      throw new ForbiddenException("Target is outside your hierarchy subtree");
    }

    return target;
  }

  /** Every credit this account has received or given — the full history behind its current balance. */
  /** Newest first. Pass `limit` (and `before`, the last entry's createdAt) to read it a page at a time. */
  /**
   * The ledger's filters as a query: the days from and to (inclusive, on
   * Albanian time), the kind (top-ups, bets, casino), the direction (money in
   * or out) and a search. The search matches the line's text (a match, a
   * game), its bet's reference, who sent or received it, and, when it's a
   * number, the amount itself. Null when nothing is filtered.
   */
  private ledgerFilter(id: string, filter: LedgerFilter): Prisma.BalanceTransactionWhereInput | null {
    const parts: Prisma.BalanceTransactionWhereInput[] = [];
    const day = (value: string | undefined, name: string) => {
      if (!value) return null;
      const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
      if (!match) throw new BadRequestException(`${name} must be a date like 2026-10-31`);
      return { year: Number(match[1]), month: Number(match[2]), day: Number(match[3]) };
    };
    const from = day(filter.from, "From");
    const to = day(filter.to, "To");
    if (from) parts.push({ createdAt: { gte: midnight(from.year, from.month, from.day) } });
    if (to) parts.push({ createdAt: { lt: midnight(to.year, to.month, to.day + 1) } });
    if (filter.kind === "bets") parts.push({ type: { in: [BalanceTransactionType.BET_STAKE, BalanceTransactionType.BET_SETTLEMENT, BalanceTransactionType.BET_REFUSED] } });
    else if (filter.kind === "casino") parts.push({ type: BalanceTransactionType.CASINO });
    else if (filter.kind === "topups") parts.push({ type: { notIn: [BalanceTransactionType.BET_STAKE, BalanceTransactionType.BET_SETTLEMENT, BalanceTransactionType.BET_REFUSED, BalanceTransactionType.CASINO] } });
    else if (filter.kind && filter.kind !== "all") throw new BadRequestException("Kind must be all, topups, bets or casino");
    // Money in: received, or a line on this account that adds to it (a win, a top-up); out: given away, or one that takes from it (a stake, a loss).
    if (filter.direction === "in") parts.push({ OR: [{ toUserId: id, amount: { gt: 0 } }, { fromUserId: id, amount: { lt: 0 } }] });
    else if (filter.direction === "out") parts.push({ OR: [{ fromUserId: id, amount: { gt: 0 } }, { toUserId: id, amount: { lt: 0 } }] });
    else if (filter.direction && filter.direction !== "all") throw new BadRequestException("Direction must be all, in or out");
    const q = filter.q?.trim().slice(0, 100);
    if (q) {
      const words: Prisma.BalanceTransactionWhereInput[] = [
        { reason: { contains: q, mode: "insensitive" } },
        { betId: { contains: q.toLowerCase() } },
        { fromUser: { username: { contains: q, mode: "insensitive" } } },
        { toUser: { username: { contains: q, mode: "insensitive" } } },
      ];
      // "100" or "13,80": that amount either way (a stake is stored as a negative amount).
      const number = Number(q.replace(",", "."));
      if (/^\d+([.,]\d{1,2})?$/.test(q) && Number.isFinite(number)) {
        words.push({ amount: new Prisma.Decimal(number.toFixed(2)) }, { amount: new Prisma.Decimal((-number).toFixed(2)) });
      }
      parts.push({ OR: words });
    }
    return parts.length > 0 ? { AND: parts } : null;
  }

  /** Money in, money out and how many lines, over the ledger with these filters (approved moves only). */
  async balanceLedgerSummary(actor: Actor, id: string, filter: LedgerFilter = {}) {
    const target = await this.prisma.user.findUnique({ where: { id }, select: { id: true, role: true } });
    if (!target) throw new NotFoundException("User not found");
    if (target.role === Role.SUPER_ADMIN) throw new BadRequestException("Super Admin accounts do not hold a balance");
    if (!(await this.hierarchy.canActOn(actor, id))) throw new ForbiddenException("Target is outside your hierarchy subtree");
    const filtered = this.ledgerFilter(id, filter) ?? {};
    const approved = { status: BalanceTransactionStatus.APPROVED };
    // Summed by the database, not read row by row: an active player's ledger runs to thousands of lines.
    // Signed from this account's side, as in the ledger: received adds, given away takes. So money in is
    // what came in with a positive amount plus what went out with a negative one, and money out the reverse.
    const sum = (where: Prisma.BalanceTransactionWhereInput) =>
      this.prisma.balanceTransaction.aggregate({ where: { AND: [filtered, approved, where] }, _sum: { amount: true } }).then((row) => Number(row._sum.amount ?? 0));
    const [receivedUp, receivedDown, givenUp, givenDown, count] = await Promise.all([
      sum({ toUserId: id, amount: { gt: 0 } }),
      sum({ toUserId: id, amount: { lt: 0 } }),
      sum({ fromUserId: id, amount: { gt: 0 } }),
      sum({ fromUserId: id, amount: { lt: 0 } }),
      this.prisma.balanceTransaction.count({ where: { AND: [filtered, { OR: [{ toUserId: id }, { fromUserId: id }] }] } }),
    ]);
    const cents = (value: number) => Math.round(value * 100) / 100;
    const moneyIn = cents(receivedUp - givenDown);
    const moneyOut = cents(givenUp - receivedDown);
    return { count, in: moneyIn, out: moneyOut, net: cents(moneyIn - moneyOut) };
  }

  async balanceLedger(actor: Actor, id: string, page: { before?: string; limit?: number } & LedgerFilter = {}) {
    const target = await this.prisma.user.findUnique({ where: { id }, select: { id: true, role: true, balance: true } });
    if (!target) throw new NotFoundException("User not found");
    if (target.role === Role.SUPER_ADMIN) throw new BadRequestException("Super Admin accounts do not hold a balance");
    if (!(await this.hierarchy.canActOn(actor, id))) {
      throw new ForbiddenException("Target is outside your hierarchy subtree");
    }
    const filtered = this.ledgerFilter(id, page);
    const before = page.before ? new Date(page.before) : null;
    // What the approved moves newer than this page changed: the balance just after its newest entry is the current one less that.
    const newer = before && !Number.isNaN(before.getTime()) ? { createdAt: { gte: before } } : null;
    const [inNewer, outNewer] = newer
      ? await Promise.all([
          this.prisma.balanceTransaction.aggregate({ where: { toUserId: id, status: BalanceTransactionStatus.APPROVED, ...newer }, _sum: { amount: true } }),
          this.prisma.balanceTransaction.aggregate({ where: { fromUserId: id, status: BalanceTransactionStatus.APPROVED, ...newer }, _sum: { amount: true } }),
        ])
      : [null, null];
    let balanceAfter = Number(target.balance) - Number(inNewer?._sum.amount ?? 0) + Number(outNewer?._sum.amount ?? 0);
    const take = page.limit ? Math.min(Math.max(Math.floor(page.limit), 1), 100) : undefined;
    const entries = await this.prisma.balanceTransaction.findMany({
      where: {
        AND: [{ OR: [{ toUserId: id }, { fromUserId: id }] }, ...(before && !Number.isNaN(before.getTime()) ? [{ createdAt: { lt: before } }] : []), ...(filtered ? [filtered] : [])],
      },
      orderBy: { createdAt: "desc" },
      take,
      select: {
        id: true,
        type: true,
        amount: true,
        status: true,
        approvedAt: true,
        reason: true,
        createdAt: true,
        betId: true,
        fromUserId: true,
        toUserId: true,
        fromUser: { select: { username: true } },
        toUser: { select: { username: true } },
        actor: { select: { username: true } },
      },
    });
    return entries.map((entry) => {
      // Signed from this account's point of view: received = positive, given away = negative.
      const amount = entry.toUserId === id ? Number(entry.amount) : -Number(entry.amount);
      // A transfer rejected or still waiting moved no money: shown, but it changes nothing.
      const effect = entry.status === BalanceTransactionStatus.APPROVED ? amount : 0;
      // The balance after each line only adds up over the whole ledger: a filtered list leaves lines out, so it has none.
      const row = {
        ...entry,
        amount,
        effect,
        balanceAfter: filtered ? undefined : Math.round(balanceAfter * 100) / 100,
        counterparty: entry.toUserId === id ? entry.fromUser?.username ?? noCounterparty(entry.type) : entry.toUser.username,
      };
      balanceAfter -= effect;
      return row;
    });
  }

  /**
   * The rounds behind one casino day's line, so My money can show each stake and what it paid.
   * `lineId` is that line's id, `{game}_{playerId}_{day}`.
   */
  async casinoLineRounds(actor: Actor, id: string, lineId: string) {
    const match = /^(casino|book|blackjack|roulette|mines|penalty|plinko|dice|keno|coinflip|scratch|wheel|baccarat|hilo|tower|crash|candy|reef|eclipse|quarry|deep|clov|vault)_(.+)_(\d{4}-\d{2}-\d{2})$/.exec(lineId ?? "");
    if (!match || match[2] !== id) throw new NotFoundException("That line isn't on this account");
    const target = await this.prisma.user.findUnique({ where: { id }, select: { id: true, role: true } });
    if (!target) throw new NotFoundException("User not found");
    if (target.role === Role.SUPER_ADMIN) throw new BadRequestException("Super Admin accounts do not hold a balance");
    if (!(await this.hierarchy.canActOn(actor, id))) throw new ForbiddenException("Target is outside your hierarchy subtree");
    const entry = await this.prisma.balanceTransaction.findUnique({ where: { id: lineId }, select: { toUserId: true, type: true } });
    if (!entry || entry.toUserId !== id || entry.type !== BalanceTransactionType.CASINO) throw new NotFoundException("That line isn't on this account");

    const prefix = match[1];
    const start = startOfDay(new Date(`${match[3]}T12:00:00Z`));
    const end = addDays(start, 1);
    const bookGuess = { path: ["game"], equals: "book" } as const;
    const where: Prisma.CasinoSpinWhereInput = { playerId: id, createdAt: { gte: start, lt: end } };
    if (prefix === "casino") where.OR = [{ kind: "SPIN" }, { kind: "GAMBLE", NOT: { gamble: bookGuess } }];
    else if (prefix === "book") where.OR = [{ kind: "BOOK" }, { kind: "GAMBLE", gamble: bookGuess }];
    else {
      const kind = { blackjack: "BLACKJACK", roulette: "ROULETTE", mines: "MINES", penalty: "PENALTY", plinko: "PLINKO", dice: "DICE", keno: "KENO", coinflip: "COIN_FLIP", scratch: "SCRATCH", wheel: "WHEEL", baccarat: "BACCARAT", hilo: "HILO", tower: "TOWER", crash: "CRASH", candy: "CANDY", reef: "REEF", eclipse: "ECLIPSE", quarry: "QUARRY", deep: "DEEP", clov: "CLOV" } as const;
      const played = kind[prefix as keyof typeof kind];
      if (!played) throw new NotFoundException("That line isn't on this account");
      where.kind = played;
    }
    const take = 400;
    const rows = await this.prisma.casinoSpin.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take: take + 1,
      select: { id: true, kind: true, free: true, stake: true, win: true, createdAt: true },
    });
    const more = rows.length > take;
    return {
      more,
      rounds: rows.slice(0, take).map((row) => ({
        id: row.id,
        at: row.createdAt.toISOString(),
        stake: Number(row.stake),
        win: Number(row.win),
        label: row.kind === "GAMBLE" ? "Double or nothing" : row.free ? "Free spin" : "Round",
      })),
    };
  }

  /** Give credit to a direct child: Owner→Manager, Owner→Player, or Manager→Player. Super Admin→Owner prints (no source deduction). */
  async delegateCredit(actor: Actor, id: string, dto: DelegateCreditDto, ipAddress?: string, hooks?: LedgerHooks) {
    const target = await this.prisma.user.findUnique({ where: { id } });
    if (!target) throw new NotFoundException("User not found");
    if (!canDelegateTo(actor, target)) {
      throw new ForbiddenException("You may only delegate credit to a direct report");
    }
    if (target.status !== UserStatus.ACTIVE) {
      throw new BadRequestException("Cannot delegate credit to a suspended account");
    }

    const isPrint = actor.role === Role.SUPER_ADMIN;
    // Super Admin's credit is new money with no cap of its own. An Owner's transfer over OWNER_APPROVAL_THRESHOLD waits for
    // Super Admin's approval; a Manager moves at most MAX_TRANSFER at a time.
    if (actor.role === Role.MANAGER && dto.amount > MAX_TRANSFER) throw new BadRequestException(`You can send at most ${formatAll(MAX_TRANSFER)} at a time`);
    const requiresApproval = !isPrint && dto.amount > (await this.approvalThreshold(actor));

    if (requiresApproval) {
      const pending = await this.prisma.$transaction(async (tx) => {
        await hooks?.before?.(tx);
        const entry = await tx.balanceTransaction.create({
          data: {
            fromUserId: isPrint ? null : actor.id,
            toUserId: id,
            actorId: actor.id,
            type: BalanceTransactionType.DELEGATION,
            amount: dto.amount,
            reason: dto.reason,
            status: BalanceTransactionStatus.PENDING,
          },
          select: { id: true, status: true, amount: true, type: true, reason: true, createdAt: true },
        });
        await hooks?.after?.(tx, entry.id);
        return entry;
      });
      await this.audit.log({ actorId: actor.id, action: "user.delegation_pending", targetId: id, ipAddress, metadata: { transactionId: pending.id, amount: dto.amount } });
      // The initiator's own parent is the natural approver (Owner for a
      // Manager's transfer, Super Admin for an Owner's).
      if (actor.parentId) {
        await this.notifications.create({
          userId: actor.parentId,
          type: NotificationType.APPROVAL_REQUESTED,
          title: "Approval needed",
          message: `${actor.username} wants to delegate ${formatAll(dto.amount)} to ${target.username}.`,
          deepLink: "/dashboard/finance",
          metadata: { transactionId: pending.id, amount: dto.amount },
        });
      }
      return { ...pending, amount: Number(pending.amount), requiresApproval: true };
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      await hooks?.before?.(tx);
      await lockAccounts(tx, [isPrint ? null : actor.id, id]);
      if (!isPrint) {
        // Real transfer: the giver must currently hold at least this much.
        // Guarded atomic UPDATE — see delegateCreditGuardedUpdate note below.
        const giverRows = await tx.$queryRaw<{ id: string }[]>`
          UPDATE users
          SET balance = balance - ${dto.amount}::numeric
          WHERE id = ${actor.id} AND balance - ${dto.amount}::numeric >= 0
          RETURNING id
        `;
        if (giverRows.length === 0) {
          throw new BadRequestException("You do not have enough balance to delegate this amount");
        }
      }

      // Super Admin's credit isn't held to the recipient's balance limit (only to what a balance can hold at all).
      const receiverRows = isPrint
        ? await tx.$queryRaw<{ id: string }[]>`
            UPDATE users
            SET balance = balance + ${dto.amount}::numeric
            WHERE id = ${id} AND balance + ${dto.amount}::numeric <= ${MAX_BALANCE}::numeric
            RETURNING id
          `
        : await tx.$queryRaw<{ id: string }[]>`
            UPDATE users
            SET balance = balance + ${dto.amount}::numeric
            WHERE id = ${id} AND balance + ${dto.amount}::numeric <= balance_limit
            RETURNING id
          `;
      if (receiverRows.length === 0) {
        if (isPrint) throw new BadRequestException(`A balance can hold at most ${formatAll(MAX_BALANCE)}`);
        // Throwing here rolls back the giver's decrement above too — the whole
        // transfer is all-or-nothing.
        throw new BadRequestException("This would exceed the recipient's balance limit");
      }

      const entry = await tx.balanceTransaction.create({
        data: {
          fromUserId: isPrint ? null : actor.id,
          toUserId: id,
          actorId: actor.id,
          type: BalanceTransactionType.DELEGATION,
          amount: dto.amount,
          reason: dto.reason,
        },
        select: { id: true },
      });
      await hooks?.after?.(tx, entry.id);
      return tx.user.findUniqueOrThrow({ where: { id }, select: publicUserSelect });
    });

    await this.audit.log({
      actorId: actor.id,
      action: "user.delegate_credit",
      targetId: id,
      ipAddress,
      metadata: { amount: dto.amount, reason: dto.reason },
    });
    await this.realtime.publishBalances([id, isPrint ? null : actor.id]);
    // Their top-up request has its answer: its alert goes from the bell and the latest updates.
    await this.notifications.archiveTopUpRequests(id);
    if (!isPrint) await this.alertLowBalance(actor.id, dto.amount);
    await this.notifications.create({
      userId: id,
      type: NotificationType.FUNDS_RECEIVED,
      title: "Credit received",
      message: `You received ${formatAll(dto.amount)} from ${actor.username}.`,
      deepLink: "/dashboard/finance",
      metadata: { amount: dto.amount, actorId: actor.id },
    });
    return updated;
  }

  /** Super-Admin-only correction with no counterparty; amount may be negative. */
  async adjustBalance(actor: Actor, id: string, dto: AdjustBalanceDto, ipAddress?: string) {
    if (actor.role !== Role.SUPER_ADMIN) throw new ForbiddenException("Only Super Admin may adjust a balance directly");
    const target = await this.prisma.user.findUnique({ where: { id }, select: { role: true } });
    if (!target) throw new NotFoundException("User not found");
    if (target.role === Role.SUPER_ADMIN) throw new BadRequestException("Super Admin accounts do not hold a balance");

    const updated = await this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<{ id: string }[]>`
        UPDATE users
        SET balance = balance + ${dto.amount}::numeric
        WHERE id = ${id}
          -- Adding is always allowed, even when it leaves a balance that was
          -- below zero (after a corrected result) still below zero.
          AND (${dto.amount}::numeric >= 0 OR balance + ${dto.amount}::numeric >= 0)
          -- Super Admin only: not held to the balance limit, only to what a balance can hold.
          AND balance + ${dto.amount}::numeric <= ${MAX_BALANCE}::numeric
        RETURNING id
      `;
      if (rows.length === 0) {
        throw new BadRequestException("This adjustment would take the balance out of bounds");
      }
      await tx.balanceTransaction.create({
        data: {
          fromUserId: null,
          toUserId: id,
          actorId: actor.id,
          type: BalanceTransactionType.ADJUSTMENT,
          amount: dto.amount,
          reason: dto.reason,
        },
      });
      return tx.user.findUniqueOrThrow({ where: { id }, select: publicUserSelect });
    });

    await this.audit.log({ actorId: actor.id, action: "user.balance_adjustment", targetId: id, ipAddress, metadata: { amount: dto.amount, reason: dto.reason } });
    await this.realtime.publishBalances([id]);
    if (dto.amount < 0) await this.alertLowBalance(id, -dto.amount);
    await this.notifications.create({
      userId: id,
      type: NotificationType.FUNDS_RECEIVED,
      title: "Balance adjusted",
      message: `An administrative adjustment of ${formatAll(dto.amount)} was applied to your balance.`,
      deepLink: "/dashboard/finance",
      metadata: { amount: dto.amount, actorId: actor.id },
    });
    return updated;
  }

  async setBalanceLimit(actor: Actor, id: string, limit: number, ipAddress?: string) {
    const target = await this.prisma.user.findUnique({ where: { id }, select: { role: true, parentId: true } });
    if (!target) throw new NotFoundException("User not found");
    if (target.role === Role.SUPER_ADMIN) throw new BadRequestException("Super Admin accounts do not hold a balance");
    if (actor.role !== Role.SUPER_ADMIN && target.parentId !== actor.id) {
      throw new ForbiddenException("Only this account's direct parent or Super Admin can set its balance limit");
    }
    const updated = await this.prisma.user.update({ where: { id }, data: { balanceLimit: limit }, select: publicUserSelect });
    await this.audit.log({ actorId: actor.id, action: "user.balance_limit_update", targetId: id, ipAddress, metadata: { limit } });
    await this.realtime.publishBalances([id]);
    return updated;
  }

  async approveBalance(actor: Actor, transactionId: string, approve: boolean, ipAddress?: string) {
    const transaction = await this.prisma.balanceTransaction.findUnique({ where: { id: transactionId } });
    if (!transaction) throw new NotFoundException("Transaction not found");
    if (transaction.status !== BalanceTransactionStatus.PENDING) throw new BadRequestException("Transaction is no longer pending");
    if (!(await this.canApprove(actor, transaction))) {
      await this.audit.log({ actorId: actor.id, action: "authz.failure", targetId: transaction.toUserId, ipAddress, metadata: { reason: "cannot_approve", transactionId } });
      throw new ForbiddenException("Only someone above the person who started this transfer can approve it");
    }

    if (!approve) {
      // Guarded by status=PENDING so two concurrent approve/reject calls on the
      // same transaction can't both apply: only the first claims the row.
      const rejected = await this.prisma.$transaction(async (tx) => {
        const claimed = await tx.balanceTransaction.updateMany({
          where: { id: transactionId, status: BalanceTransactionStatus.PENDING },
          data: { status: BalanceTransactionStatus.REJECTED },
        });
        if (claimed.count === 0) throw new BadRequestException("Transaction is no longer pending");
        return tx.balanceTransaction.findUniqueOrThrow({ where: { id: transactionId }, select: { id: true, status: true } });
      });
      await this.audit.log({ actorId: actor.id, action: "user.balance_rejected", targetId: transaction.toUserId, ipAddress, metadata: { transactionId } });
      await this.notifications.archiveSettledApprovals(undefined, [transactionId]);
      return rejected;
    }

    const recipient = await this.prisma.user.findUnique({ where: { id: transaction.toUserId }, select: { status: true, parentId: true } });
    if (recipient?.status !== UserStatus.ACTIVE) throw new BadRequestException("The account this transfer is for is suspended. Reject it, or reactivate the account first.");
    // Still a transfer the giver could make now: the account is still theirs, and theirs is still active.
    if (transaction.fromUserId) {
      const giver = await this.prisma.user.findUnique({ where: { id: transaction.fromUserId }, select: { status: true } });
      if (recipient.parentId !== transaction.fromUserId) throw new BadRequestException("The account this transfer is for has moved to another team since it was asked for. Reject it.");
      if (giver?.status !== UserStatus.ACTIVE) throw new BadRequestException("The account giving this credit is suspended. Reject it, or reactivate the account first.");
    }

    const amount = Number(transaction.amount);
    const result = await this.prisma.$transaction(async (tx) => {
      // Claim the pending transaction first: if a concurrent request already
      // approved/rejected it, this affects zero rows and we bail before ever
      // touching a balance.
      const claimed = await tx.balanceTransaction.updateMany({
        where: { id: transactionId, status: BalanceTransactionStatus.PENDING },
        data: { status: BalanceTransactionStatus.APPROVED, approvedById: actor.id, approvedAt: new Date() },
      });
      if (claimed.count === 0) throw new BadRequestException("Transaction is no longer pending");
      await lockAccounts(tx, [transaction.fromUserId, transaction.toUserId]);

      if (transaction.fromUserId) {
        const giverRows = await tx.$queryRaw<{ id: string }[]>`
          UPDATE users
          SET balance = balance - ${amount}::numeric
          WHERE id = ${transaction.fromUserId} AND balance - ${amount}::numeric >= 0
          RETURNING id
        `;
        if (giverRows.length === 0) {
          throw new BadRequestException("The delegating account no longer has enough balance for this transfer");
        }
      }

      const receiverRows = await tx.$queryRaw<{ id: string }[]>`
        UPDATE users
        SET balance = balance + ${amount}::numeric
        WHERE id = ${transaction.toUserId} AND balance + ${amount}::numeric <= balance_limit
        RETURNING id
      `;
      if (receiverRows.length === 0) {
        throw new BadRequestException("Approved transaction would exceed the recipient's balance limit");
      }

      return tx.balanceTransaction.findUniqueOrThrow({ where: { id: transactionId }, select: { id: true, status: true, amount: true } });
    });
    await this.audit.log({ actorId: actor.id, action: "user.balance_approved", targetId: transaction.toUserId, ipAddress, metadata: { transactionId } });
    await this.notifications.archiveSettledApprovals(undefined, [transactionId]);
    await this.realtime.publishBalances([transaction.toUserId, transaction.fromUserId]);
    if (transaction.fromUserId) await this.alertLowBalance(transaction.fromUserId, amount);
    await this.notifications.create({ userId: transaction.toUserId, type: NotificationType.FUNDS_RECEIVED, title: "Transaction approved", message: `A ${formatAll(Number(transaction.amount))} transaction was approved.`, deepLink: `/dashboard/finance/transaction/${transactionId}`, metadata: { transactionId } });
    return { ...result, amount: Number(result.amount) };
  }

  /**
   * Four-eyes rule for large delegations: the approver must be a different
   * person from whoever started the transfer, must not be on either side of
   * it (so nobody approves money into their own account), and must sit above
   * the initiator in the hierarchy (or be Super Admin).
   */
  private async canApprove(actor: Actor, transaction: { actorId: string | null; fromUserId: string | null; toUserId: string }): Promise<boolean> {
    if (!transaction.actorId || transaction.actorId === actor.id) return false;
    if (transaction.toUserId === actor.id || transaction.fromUserId === actor.id) return false;
    if (actor.role === Role.SUPER_ADMIN) return true;
    return this.hierarchy.isInSubtree(actor.id, transaction.actorId);
  }

  /** Pending delegations this actor is allowed to approve or reject. */
  async pendingApprovals(actor: Actor) {
    const scope = await this.scopeIds(actor);
    const pending = await this.prisma.balanceTransaction.findMany({
      where: {
        status: BalanceTransactionStatus.PENDING,
        actorId: scope ? { in: scope.filter((id) => id !== actor.id) } : { not: actor.id },
        toUserId: { not: actor.id },
        OR: [{ fromUserId: null }, { fromUserId: { not: actor.id } }],
      },
      orderBy: { createdAt: "asc" },
      select: {
        id: true,
        type: true,
        amount: true,
        reason: true,
        status: true,
        createdAt: true,
        fromUser: { select: { id: true, username: true } },
        toUser: { select: { id: true, username: true, role: true } },
        actor: { select: { id: true, username: true, role: true } },
      },
    });
    return pending.map((entry) => ({ ...entry, amount: Number(entry.amount) }));
  }

  /**
   * Pull credit back from a direct child into the caller's own balance — the
   * reverse of delegateCredit (Owner←Manager, Owner←Player, Manager←Player).
   * Works on suspended accounts too, since winding one down is the main use.
   * Super Admin←Owner retires the credit, since Super Admin holds no balance.
   */
  async reclaimCredit(actor: Actor, id: string, dto: ReclaimCreditDto, ipAddress?: string, hooks?: LedgerHooks) {
    const target = await this.prisma.user.findUnique({ where: { id } });
    if (!target) throw new NotFoundException("User not found");
    if (!canDelegateTo(actor, target)) {
      throw new ForbiddenException("You may only reclaim credit from a direct report");
    }
    const isRetire = actor.role === Role.SUPER_ADMIN;

    const updated = await this.prisma.$transaction(async (tx) => {
      await hooks?.before?.(tx);
      await lockAccounts(tx, [id, isRetire ? null : actor.id]);
      const childRows = await tx.$queryRaw<{ id: string }[]>`
        UPDATE users
        SET balance = balance - ${dto.amount}::numeric
        WHERE id = ${id} AND balance - ${dto.amount}::numeric >= 0
        RETURNING id
      `;
      if (childRows.length === 0) {
        throw new BadRequestException("This account does not hold that much credit");
      }
      // No balance-limit check on the parent: the credit came from them in
      // the first place, and a limit should never trap funds in a child.
      if (!isRetire) {
        await tx.$executeRaw`UPDATE users SET balance = balance + ${dto.amount}::numeric WHERE id = ${actor.id}`;
      }
      const entry = await tx.balanceTransaction.create({
        data: {
          fromUserId: id,
          toUserId: actor.id,
          actorId: actor.id,
          type: BalanceTransactionType.RECLAIM,
          amount: dto.amount,
          reason: dto.reason,
        },
        select: { id: true },
      });
      await hooks?.after?.(tx, entry.id);
      return tx.user.findUniqueOrThrow({ where: { id }, select: publicUserSelect });
    });

    await this.audit.log({ actorId: actor.id, action: "user.reclaim_credit", targetId: id, ipAddress, metadata: { amount: dto.amount, reason: dto.reason } });
    await this.realtime.publishBalances([id, isRetire ? null : actor.id]);
    await this.alertLowBalance(id, dto.amount);
    await this.notifications.create({
      userId: id,
      type: NotificationType.FUNDS_RECLAIMED,
      title: "Credit reclaimed",
      message: `${actor.username} reclaimed ${formatAll(dto.amount)} from your balance.`,
      deepLink: "/dashboard",
      metadata: { amount: dto.amount, actorId: actor.id },
    });
    return updated;
  }

  async transactionDetails(actor: Actor, id: string) {
    const entry = await this.prisma.balanceTransaction.findUnique({
      where: { id },
      include: {
        toUser: { select: { id: true, username: true } },
        fromUser: { select: { id: true, username: true } },
        actor: { select: { id: true, username: true } },
        approvedBy: { select: { id: true, username: true } },
      },
    });
    if (!entry) throw new NotFoundException("Transaction not found");
    const allowed = (await this.hierarchy.canActOn(actor, entry.toUserId))
      || (entry.fromUserId ? await this.hierarchy.canActOn(actor, entry.fromUserId) : false);
    if (!allowed) throw new ForbiddenException("Transaction is outside your hierarchy subtree");
    return { ...entry, amount: Number(entry.amount) };
  }

  async balanceStatement(actor: Actor, id: string, from?: string, to?: string) {
    const target = await this.prisma.user.findUnique({ where: { id }, select: { role: true, username: true, balance: true } });
    if (!target || target.role === Role.SUPER_ADMIN) throw new NotFoundException("User not found");
    if (!(await this.hierarchy.canActOn(actor, id))) throw new ForbiddenException("Target is outside your hierarchy subtree");
    // No dates: the last 90 days, not every line since the account opened.
    const start = from || to ? from : new Date(Date.now() - STATEMENT_DEFAULT_DAYS * 86_400_000).toISOString();
    const rows = await this.prisma.balanceTransaction.findMany({
      where: {
        OR: [{ toUserId: id }, { fromUserId: id }],
        status: BalanceTransactionStatus.APPROVED,
        ...dateRange(start, to),
      },
      orderBy: { createdAt: "asc" },
      take: STATEMENT_MAX_LINES + 1,
      select: { id: true, type: true, amount: true, reason: true, createdAt: true, toUserId: true, fromUser: { select: { username: true } }, toUser: { select: { username: true } } },
    });
    const truncated = rows.length > STATEMENT_MAX_LINES;
    const entries = truncated ? rows.slice(0, STATEMENT_MAX_LINES) : rows;
    return {
      account: target,
      from: start ?? null,
      to: to ?? null,
      truncated,
      entries: entries.map(({ toUserId, fromUser, toUser, ...entry }) => {
        const incoming = toUserId === id;
        return {
          ...entry,
          // Signed from this account's point of view, like the ledger.
          amount: incoming ? Number(entry.amount) : -Number(entry.amount),
          actor: { username: incoming ? fromUser?.username ?? noCounterparty(entry.type) : toUser.username },
        };
      }),
    };
  }

  /**
   * The Money page: every money move in the actor's part of the tree, newest
   * first, filtered by period, kind, status, person and who made it. The
   * totals use the same filters except kind and status, so the page can show
   * the whole picture next to whatever list is picked.
   */
  async moneyMovements(actor: Actor, query: MoneyQueryDto) {
    if (actor.role === Role.PLAYER) throw new ForbiddenException("Financial reports are restricted");
    const scope = await this.scopeIds(actor);
    if (query.person && scope && !scope.includes(query.person)) {
      throw new ForbiddenException("Target is outside your hierarchy subtree");
    }
    const limit = Math.min(query.limit ?? 50, 100);
    const page = query.page ?? 1;
    const search = query.search?.trim();
    const searchIds = search
      ? (await this.prisma.user.findMany({
          where: { username: { contains: search, mode: "insensitive" }, ...(scope ? { id: { in: scope } } : {}) },
          select: { id: true },
          take: 500,
        })).map((user) => user.id)
      : null;

    const filters: Prisma.BalanceTransactionWhereInput[] = [];
    if (scope) filters.push({ OR: [{ toUserId: { in: scope } }, { fromUserId: { in: scope } }] });
    if (query.from || query.to) filters.push(dateRange(query.from, query.to));
    if (query.person) filters.push({ OR: [{ toUserId: query.person }, { fromUserId: query.person }] });
    if (searchIds) filters.push({ OR: [{ toUserId: { in: searchIds } }, { fromUserId: { in: searchIds } }, { actorId: { in: searchIds } }] });
    if (query.by === "me") filters.push({ actorId: actor.id });
    // Bets and casino lines are made by the Player (or by nobody): both count as "others".
    if (query.by === "others") filters.push({ OR: [{ actorId: null }, { actorId: { not: actor.id } }] });

    const kindTypes = query.kind && query.kind !== "all" ? MONEY_KIND_TYPES[query.kind] : query.kind === "all" ? null : MONEY_KIND_TYPES.transfers;
    const where: Prisma.BalanceTransactionWhereInput = {
      AND: [...filters, ...(kindTypes ? [{ type: { in: kindTypes } }] : []), ...(query.status ? [{ status: query.status }] : [])],
    };
    const sumOf = (extra: Prisma.BalanceTransactionWhereInput) =>
      this.prisma.balanceTransaction.aggregate({ where: { AND: [...filters, extra] }, _sum: { amount: true }, _count: { _all: true } });
    const approved = BalanceTransactionStatus.APPROVED;

    // With one person picked: what came to them and went out from them, kept apart.
    const personSums = query.person
      ? Promise.all([
          sumOf({ type: BalanceTransactionType.DELEGATION, status: approved, toUserId: query.person }),
          sumOf({ type: BalanceTransactionType.RECLAIM, status: approved, fromUserId: query.person }),
          sumOf({ type: BalanceTransactionType.DELEGATION, status: approved, fromUserId: query.person }),
          sumOf({ type: BalanceTransactionType.RECLAIM, status: approved, toUserId: query.person }),
        ])
      : Promise.resolve(null);

    // Credit counted once, where it leaves the viewer: Super Admin's own credit (printed, or from their balance), or what this
    // Owner or Manager sent from their balance. A transfer further down the team moves credit already counted, so it's kept apart.
    const fromViewer: Prisma.BalanceTransactionWhereInput = actor.role === Role.SUPER_ADMIN ? { OR: [{ fromUserId: null }, { fromUserId: actor.id }] } : { fromUserId: actor.id };
    const ownSums = Promise.all([
      sumOf({ type: BalanceTransactionType.DELEGATION, status: approved, ...fromViewer }),
      sumOf({ type: BalanceTransactionType.RECLAIM, status: approved, toUserId: actor.id }),
      sumOf({ type: BalanceTransactionType.DELEGATION, status: approved, fromUserId: { not: null }, NOT: { fromUserId: actor.id } }),
    ]);
    const results = periodResults(this.prisma, await this.resultsScope(actor, query.person), { from: query.from ? new Date(query.from) : null, to: query.to ? new Date(query.to) : null });

    const [items, total, groups, received, takenFromYou, holdings, personTotals, [givenByYou, takenBackByYou, withinTeam], periodTotals] = await Promise.all([
      this.prisma.balanceTransaction.findMany({
        where,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip: (page - 1) * limit,
        take: limit,
        select: {
          id: true,
          type: true,
          status: true,
          amount: true,
          reason: true,
          createdAt: true,
          approvedAt: true,
          betId: true,
          fromUser: { select: { id: true, username: true, role: true } },
          toUser: { select: { id: true, username: true, role: true } },
          actor: { select: { id: true, username: true, role: true } },
          approvedBy: { select: { id: true, username: true } },
        },
      }),
      this.prisma.balanceTransaction.count({ where }),
      this.prisma.balanceTransaction.groupBy({ by: ["type", "status"], where: { AND: filters }, _sum: { amount: true }, _count: { _all: true } }),
      // Money that came to you from above, and money your parent took back from you: kept apart from what you gave your team.
      actor.role === Role.SUPER_ADMIN ? null : sumOf({ type: BalanceTransactionType.DELEGATION, status: approved, toUserId: actor.id }),
      actor.role === Role.SUPER_ADMIN ? null : sumOf({ type: BalanceTransactionType.RECLAIM, status: approved, fromUserId: actor.id }),
      this.prisma.user.aggregate({
        where: query.person ? { id: query.person } : scope ? { id: { in: scope.filter((id) => id !== actor.id) } } : { role: { not: Role.SUPER_ADMIN } },
        _sum: { balance: true },
        _count: { _all: true },
      }),
      personSums,
      ownSums,
      results,
    ]);
    const requests = await this.openTopUpRequests(scope);

    const bucket = (type: BalanceTransactionType, status: BalanceTransactionStatus = approved) => {
      const row = groups.find((group) => group.type === type && group.status === status);
      return { amount: Number(row?._sum.amount ?? 0), count: row?._count._all ?? 0 };
    };
    const pendingRows = groups.filter((group) => group.status === BalanceTransactionStatus.PENDING);
    const receivedAmount = Number(received?._sum.amount ?? 0);
    const takenFromYouAmount = Number(takenFromYou?._sum.amount ?? 0);
    const given = Number(givenByYou._sum.amount ?? 0);
    const takenBack = Number(takenBackByYou._sum.amount ?? 0);
    const me = actor.role === Role.SUPER_ADMIN ? null : await this.prisma.user.findUnique({ where: { id: actor.id }, select: { balance: true } });

    return {
      page,
      limit,
      total,
      pages: Math.max(1, Math.ceil(total / limit)),
      summary: {
        given,
        givenCount: givenByYou._count._all,
        takenBack,
        takenBackCount: takenBackByYou._count._all,
        net: given - takenBack,
        /** Credit passed on further down the team (an Owner to a Manager, a Manager to a Player): already counted in `given`. */
        withinTeam: Number(withinTeam._sum.amount ?? 0),
        withinTeamCount: withinTeam._count._all,
        received: receivedAmount,
        takenFromYou: takenFromYouAmount,
        corrections: bucket(BalanceTransactionType.ADJUSTMENT).amount,
        pendingCount: pendingRows.reduce((sum, row) => sum + row._count._all, 0),
        pendingAmount: pendingRows.reduce((sum, row) => sum + Number(row._sum.amount ?? 0), 0),
        rejectedCount: groups.filter((group) => group.status === BalanceTransactionStatus.REJECTED).reduce((sum, row) => sum + row._count._all, 0),
        /** Settled sports and casino results in the period, counted the same way as on Overview and Commissions (results.ts). */
        results: periodTotals,
        yourBalance: me ? Number(me.balance) : null,
        teamBalance: Number(holdings._sum.balance ?? 0),
        teamAccounts: holdings._count._all,
        person: personTotals
          ? {
              given: Number(personTotals[0]._sum.amount ?? 0),
              givenCount: personTotals[0]._count._all,
              takenBack: Number(personTotals[1]._sum.amount ?? 0),
              takenBackCount: personTotals[1]._count._all,
              gaveTheirTeam: Number(personTotals[2]._sum.amount ?? 0),
              tookBackFromTheirTeam: Number(personTotals[3]._sum.amount ?? 0),
            }
          : null,
      },
      items: items.map((entry) => ({ ...entry, amount: Number(entry.amount) })),
      /** Players' top-up requests still waiting: no credit has reached them since they asked. */
      requests,
    };
  }

  /**
   * Top-up requests from the viewer's Players (everyone's, for Super Admin)
   * still waiting: the newest from each Player in the last 7 days, with no
   * credit sent to them since (a transfer waiting for approval counts as sent).
   */
  private async openTopUpRequests(scope: string[] | null) {
    const since = new Date(Date.now() - 7 * 86_400_000);
    const asked = await this.prisma.auditLog.findMany({
      where: { action: "balance.topup_request", createdAt: { gte: since }, ...(scope ? { actorId: { in: scope } } : {}) },
      orderBy: { createdAt: "desc" },
      take: 100,
      select: { id: true, actorId: true, createdAt: true, metadata: true, actor: { select: { username: true, balance: true } } },
    });
    const latest = new Map<string, (typeof asked)[number]>();
    for (const row of asked) if (row.actorId && !latest.has(row.actorId)) latest.set(row.actorId, row);
    if (latest.size === 0) return [];
    const credited = await this.prisma.balanceTransaction.findMany({
      where: { type: BalanceTransactionType.DELEGATION, toUserId: { in: [...latest.keys()] }, createdAt: { gte: since }, status: { not: BalanceTransactionStatus.REJECTED } },
      select: { toUserId: true, createdAt: true },
    });
    return [...latest.values()]
      .filter((row) => !credited.some((credit) => credit.toUserId === row.actorId && credit.createdAt >= row.createdAt))
      .map((row) => {
        const amount = (row.metadata as { amount?: unknown } | null)?.amount;
        return { id: row.id, playerId: row.actorId!, username: row.actor?.username ?? "", balance: Number(row.actor?.balance ?? 0), amount: typeof amount === "number" ? amount : null, createdAt: row.createdAt };
      });
  }

  /**
   * Whose settled results the Finance page counts: the viewer's team, or the
   * person picked (a Player's own, an Owner's or Manager's team).
   */
  private async resultsScope(actor: Actor, person?: string): Promise<ResultsScope> {
    const target = person ? await this.prisma.user.findUnique({ where: { id: person }, select: { id: true, role: true } }) : null;
    const who = target ?? { id: actor.id, role: actor.role };
    if (who.role === Role.PLAYER) return { playerId: who.id };
    if (who.role === Role.OWNER) return { ownerId: who.id };
    if (who.role === Role.MANAGER) return { managerId: who.id };
    return null;
  }

  /**
   * Delegation totals: how much this user has given to, and reclaimed from,
   * each of their direct children in the period. Net revenue / commission
   * reporting is deferred until settled bets exist to compute it from.
   */
  async financialReport(actor: Actor, from?: string, to?: string) {
    if (actor.role === Role.PLAYER) throw new ForbiddenException("Financial reports are restricted");
    const entries = await this.prisma.balanceTransaction.findMany({
      where: {
        actorId: actor.id,
        type: { in: [BalanceTransactionType.DELEGATION, BalanceTransactionType.RECLAIM] },
        status: BalanceTransactionStatus.APPROVED,
        ...dateRange(from, to),
      },
      select: {
        type: true,
        amount: true,
        toUserId: true,
        fromUserId: true,
        toUser: { select: { username: true, role: true } },
        fromUser: { select: { username: true, role: true } },
      },
    });
    type Row = { userId: string; username: string; role: Role; totalDelegated: number; totalReclaimed: number; net: number };
    const byRecipient = new Map<string, Row>();
    for (const entry of entries) {
      const isReclaim = entry.type === BalanceTransactionType.RECLAIM;
      const childId = isReclaim ? entry.fromUserId : entry.toUserId;
      const child = isReclaim ? entry.fromUser : entry.toUser;
      if (!childId || !child) continue;
      const row = byRecipient.get(childId) ?? { userId: childId, username: child.username, role: child.role, totalDelegated: 0, totalReclaimed: 0, net: 0 };
      if (isReclaim) row.totalReclaimed += Number(entry.amount);
      else row.totalDelegated += Number(entry.amount);
      row.net = row.totalDelegated - row.totalReclaimed;
      byRecipient.set(childId, row);
    }
    return { from: from ?? null, to: to ?? null, recipients: [...byRecipient.values()] };
  }

  async suspend(actor: Actor, id: string, ipAddress?: string) {
    if (actor.id === id) {
      throw new BadRequestException("Cannot suspend yourself");
    }
    const target = await this.prisma.user.findUnique({ where: { id } });
    if (!target) throw new NotFoundException("User not found");

    const allowed = await this.hierarchy.canActOn(actor, id);
    if (!allowed) {
      await this.audit.log({
        actorId: actor.id,
        action: "authz.failure",
        targetId: id,
        ipAddress,
        metadata: { reason: "outside_subtree", action: "suspend" },
      });
      throw new ForbiddenException("Target is outside your hierarchy subtree");
    }

    if (actor.role === Role.MANAGER && target.role !== Role.PLAYER) {
      throw new ForbiddenException("Managers may only suspend Players");
    }

    const updated = await this.prisma.user.update({
      where: { id },
      data: { status: UserStatus.SUSPENDED },
      select: publicUserSelect,
    });

    await this.audit.log({
      actorId: actor.id,
      action: "user.suspend",
      targetId: id,
      ipAddress,
    });
    await this.notifications.create({
      userId: id,
      type: NotificationType.ACCOUNT_SUSPENDED,
      title: "Account suspended",
      message: "Your account was suspended by an administrator.",
      deepLink: `/dashboard/users?userId=${id}`,
      metadata: { actorId: actor.id },
    });

    return updated;
  }

  async unsuspend(actor: Actor, id: string, ipAddress?: string) {
    const target = await this.prisma.user.findUnique({ where: { id } });
    if (!target) throw new NotFoundException("User not found");

    if (!(await this.hierarchy.canActOn(actor, id))) {
      await this.audit.log({
        actorId: actor.id,
        action: "authz.failure",
        targetId: id,
        ipAddress,
        metadata: { reason: "outside_subtree", action: "unsuspend" },
      });
      throw new ForbiddenException("Target is outside your hierarchy subtree");
    }
    if (actor.role === Role.MANAGER && target.role !== Role.PLAYER) {
      throw new ForbiddenException("Managers may only unsuspend Players");
    }

    const updated = await this.prisma.user.update({
      where: { id },
      data: { status: UserStatus.ACTIVE },
      select: publicUserSelect,
    });
    await this.audit.log({ actorId: actor.id, action: "user.unsuspend", targetId: id, ipAddress });
    await this.notifications.create({
      userId: id,
      type: NotificationType.ACCOUNT_UPDATED,
      title: "Account reactivated",
      message: "Your account was reactivated by an administrator.",
      deepLink: `/dashboard/users?userId=${id}`,
      metadata: { actorId: actor.id },
    });
    return updated;
  }

  /**
   * Moves a Player to another Manager or Owner. Their balance was given to
   * them by the one they leave, so it goes back there (a reclaim in both
   * ledgers) and the new one tops them up; otherwise the new team could take
   * back credit the old team paid for. A Player with bets still open, or
   * below zero, waits: those winnings and that debt belong to the old team.
   */
  async reassignPlayer(actor: Actor, id: string, managerId: string, ipAddress?: string) {
    const player = await this.prisma.user.findUnique({
      where: { id },
      select: { id: true, username: true, role: true, parentId: true },
    });
    if (!player) throw new NotFoundException("User not found");
    if (player.role !== Role.PLAYER) {
      throw new BadRequestException("Only Players can be reassigned");
    }
    if (player.parentId === managerId) {
      throw new BadRequestException("Player is already assigned to this Manager");
    }
    const manager = await this.prisma.user.findUnique({
      where: { id: managerId },
      select: { id: true, username: true, role: true, status: true, managerCapacity: true },
    });
    if (!manager) throw new NotFoundException("Manager not found");
    if (!holdsDirectReports(manager.role)) {
      throw new BadRequestException("Players can only be assigned to a Manager or an Owner");
    }
    if (manager.status !== UserStatus.ACTIVE) {
      throw new BadRequestException("Players cannot be assigned to a suspended account");
    }
    const playerDescendants = await this.hierarchy.getDescendantIds(id);
    if (playerDescendants.includes(managerId)) {
      throw new BadRequestException("Cannot assign a player to a manager in its own hierarchy");
    }
    if (!(await this.hierarchy.canActOn(actor, id)) || !(await this.hierarchy.canActOn(actor, managerId))) {
      await this.audit.log({
        actorId: actor.id,
        action: "authz.failure",
        targetId: id,
        ipAddress,
        metadata: { reason: "reassignment_outside_subtree", managerId },
      });
      throw new ForbiddenException("Player or Manager is outside your hierarchy subtree");
    }
    const assignedCount = await this.prisma.user.count({ where: { parentId: managerId, role: Role.PLAYER } });
    if (assignedCount >= manager.managerCapacity) {
      throw new BadRequestException("Destination has reached its player capacity");
    }

    const previousManager = player.parentId
      ? await this.prisma.user.findUnique({ where: { id: player.parentId }, select: { id: true, username: true } })
      : null;
    const { updated, returned } = await this.prisma.$transaction(async (tx) => {
      // Locks the Player (and the account their balance goes back to), so no bet or transfer changes either while it moves.
      await lockAccounts(tx, [id, previousManager?.id]);
      const [row] = await tx.$queryRaw<Array<{ balance: Prisma.Decimal; parent_id: string | null }>>`
        SELECT balance, parent_id FROM users WHERE id = ${id} FOR UPDATE
      `;
      if (!row || row.parent_id !== player.parentId) {
        throw new ConflictException("This Player changed while you were moving them. Refresh and try again.");
      }
      const blocked = moveBlocker(player.username, row.balance, await tx.bet.count({ where: { playerId: id, status: BetStatus.OPEN } }), await inPlay(tx, id));
      if (blocked) throw new BadRequestException(blocked);

      const balance = new Prisma.Decimal(row.balance);
      if (balance.isPositive() && previousManager) {
        await tx.user.update({ where: { id }, data: { balance: 0 } });
        await tx.user.update({ where: { id: previousManager.id }, data: { balance: { increment: balance } } });
        await tx.balanceTransaction.create({
          data: {
            fromUserId: id,
            toUserId: previousManager.id,
            actorId: actor.id,
            type: BalanceTransactionType.RECLAIM,
            amount: balance,
            reason: `Returned when moved to ${manager.username}`,
          },
        });
      }
      // Transfers to or from the Player still waiting for approval were asked for by the team they're leaving.
      await tx.balanceTransaction.updateMany({
        where: { status: BalanceTransactionStatus.PENDING, OR: [{ toUserId: id }, { fromUserId: id }] },
        data: { status: BalanceTransactionStatus.REJECTED },
      });
      const moved = await tx.user.update({ where: { id }, data: { parentId: managerId }, select: publicUserSelect });
      return { updated: moved, returned: balance.isPositive() && previousManager ? Number(balance) : 0 };
    });
    await this.audit.log({
      actorId: actor.id,
      action: "user.reassign",
      targetId: id,
      ipAddress,
      metadata: { fromManagerId: previousManager?.id ?? null, toManagerId: manager.id, returnedBalance: returned },
    });
    if (returned > 0) await this.realtime.publishBalances([id, previousManager?.id ?? null]);
    const back = returned > 0 && previousManager ? ` Your ${formatAll(returned)} balance went back to ${previousManager.username}.` : "";
    await this.notifications.create({
      userId: id,
      type: NotificationType.ACCOUNT_REASSIGNED,
      title: "Account reassigned",
      message: `Your account was reassigned to manager ${manager.username}.${back}`,
      deepLink: `/dashboard/users?userId=${manager.id}`,
      metadata: { managerId: manager.id },
    });
    if (previousManager) {
      await this.notifications.create({
        userId: previousManager.id,
        type: NotificationType.ACCOUNT_REASSIGNED,
        title: "Player reassigned",
        message: returned > 0 ? `${player.username} was moved to another manager. Their ${formatAll(returned)} balance came back to you.` : `${player.username} was moved to another manager.`,
        deepLink: `/dashboard/users?userId=${id}`,
        metadata: { userId: id, managerId: manager.id, returnedBalance: returned },
      });
    }
    await this.notifications.create({
      userId: manager.id,
      type: NotificationType.ACCOUNT_REASSIGNED,
      title: "Player assigned",
      message: `${player.username} was assigned to your team. Their balance starts at 0.00 ALL.`,
      deepLink: `/dashboard/users?userId=${id}`,
      metadata: { userId: id },
    });
    return updated;
  }

  async updateUser(actor: Actor, id: string, dto: UpdateUserDto, ipAddress?: string) {
    const target = await this.prisma.user.findUnique({ where: { id } });
    if (!target) throw new NotFoundException("User not found");
    if (!(await this.hierarchy.canActOn(actor, id))) {
      throw new ForbiddenException("Target is outside your hierarchy subtree");
    }
    if (actor.role === Role.MANAGER && target.role !== Role.PLAYER) {
      throw new ForbiddenException("Managers may only edit Players");
    }
    if (!dto.username && !dto.password) {
      throw new BadRequestException("Provide a username or password to update");
    }

    const username = dto.username?.toLowerCase();
    if (username && username !== target.username) {
      const duplicate = await this.prisma.user.findUnique({ where: { username } });
      if (duplicate) throw new ConflictException("Username already registered");
    }

    try {
      await this.clerk.updateUser(target.clerkId, {
        ...(username ? { username } : {}),
        ...(dto.password ? { password: dto.password } : {}),
      });
    } catch (error) {
      throw new BadRequestException(clerkRefusal(error, "update"));
    }

    const email = username ? privateEmailFor(username) : undefined;
    const updated = await this.prisma.user.update({
      where: { id },
      data: {
        ...(username
          ? {
              username,
              emailCipher: this.crypto.encrypt(email!),
              emailHash: this.crypto.blindIndex(email!),
            }
          : {}),
      },
      select: publicUserSelect,
    });
    await this.audit.log({
      actorId: actor.id,
      action: "user.update",
      targetId: id,
      ipAddress,
      metadata: { usernameChanged: Boolean(username), passwordChanged: Boolean(dto.password) },
    });
    await this.notifications.create({
      userId: id,
      type: NotificationType.ACCOUNT_UPDATED,
      title: "Account updated",
      message: "An administrator updated your account details.",
      metadata: { actorId: actor.id, usernameChanged: Boolean(username), passwordChanged: Boolean(dto.password) },
    });
    return updated;
  }

  /**
   * Deletes an account for good, for one made by mistake. An account that has
   * placed a bet, moved money or been paid a commission can't be deleted:
   * its bets and ledger entries are part of other people's history too (the
   * Owner's statement, the team's past profit and commission), so it's
   * suspended instead. The database enforces the same rule.
   */
  async deleteUser(actor: Actor, id: string, ipAddress?: string) {
    if (actor.id === id) throw new BadRequestException("Cannot delete yourself");
    const target = await this.prisma.user.findUnique({ where: { id } });
    if (!target) throw new NotFoundException("User not found");
    if (!(await this.hierarchy.canActOn(actor, id))) {
      throw new ForbiddenException("Target is outside your hierarchy subtree");
    }
    if (actor.role === Role.MANAGER && target.role !== Role.PLAYER) {
      throw new ForbiddenException("Managers may only delete Players");
    }
    const childCount = await this.prisma.user.count({ where: { parentId: id } });
    if (childCount > 0) {
      throw new ConflictException(`Manager must be reassigned before deletion; ${childCount} direct child account(s) still depend on this Manager`);
    }
    if (await this.hasMoneyHistory(id)) throw new ConflictException(HAS_HISTORY);
    if (!target.balance.isZero()) {
      throw new ConflictException("Account still holds a balance; reclaim it before deleting");
    }

    try {
      // The database row goes first, inside the transaction, and the sign-in
      // last: if Clerk fails the row comes back, so nobody is left able to
      // sign in to an account that no longer exists, or the other way round.
      await this.prisma.$transaction(async (tx) => {
        await tx.auditLog.updateMany({ where: { actorId: id }, data: { actorId: null } });
        await tx.auditLog.updateMany({ where: { targetId: id }, data: { targetId: null } });
        await tx.user.delete({ where: { id } });
        await this.clerk.deleteUserStrict(target.clerkId).catch((error: unknown) => {
          // Already gone from Clerk (deleted there by hand): nothing left to do.
          if ((error as { status?: number }).status !== 404) throw error;
        });
      }, { timeout: 15_000 });
    } catch (error) {
      // Something was added between the check and the delete (a bet, a transfer).
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2003") throw new ConflictException(HAS_HISTORY);
      throw new ConflictException(
        `Failed to delete user: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    // The row is gone, so the target can't be referenced by foreign key any
    // more; keep who it was in metadata instead.
    await this.audit.log({ actorId: actor.id, action: "user.delete", ipAddress, metadata: { deletedUserId: id, username: target.username, role: target.role } });
    return { id };
  }

  /**
   * Whether an account has any bet or casino spin (its own, or one its team
   * took), ledger entry (on either side, as initiator or approver) or
   * commission payout.
   */
  private async hasMoneyHistory(id: string): Promise<boolean> {
    const [bet, spin, entry, payout] = await Promise.all([
      this.prisma.bet.findFirst({ where: { OR: [{ playerId: id }, { ownerId: id }, { managerId: id }] }, select: { id: true } }),
      this.prisma.casinoSpin.findFirst({ where: { OR: [{ playerId: id }, { ownerId: id }, { managerId: id }] }, select: { id: true } }),
      this.prisma.balanceTransaction.findFirst({
        where: { OR: [{ toUserId: id }, { fromUserId: id }, { actorId: id }, { approvedById: id }] },
        select: { id: true },
      }),
      this.prisma.commissionPayout.findFirst({ where: { userId: id }, select: { id: true } }),
    ]);
    return Boolean(bet || spin || entry || payout);
  }

  async reassignmentPreview(actor: Actor, id: string, managerId: string) {
    if (!managerId) throw new BadRequestException("Choose where to move them");
    // Like the move itself: nothing about accounts outside the caller's part of the tree, not even their names.
    if (!(await this.hierarchy.canActOn(actor, id)) || !(await this.hierarchy.canActOn(actor, managerId))) {
      throw new ForbiddenException("Player or Manager is outside your hierarchy subtree");
    }
    const player = await this.prisma.user.findUnique({ where: { id }, select: { id: true, username: true, role: true, parentId: true, balance: true, parent: { select: { username: true } } } });
    const manager = await this.prisma.user.findUnique({ where: { id: managerId }, select: { id: true, username: true, role: true, status: true, managerCapacity: true } });
    if (!player || !manager) throw new NotFoundException("Player or Manager not found");
    const directChildren = await this.prisma.user.findMany({ where: { parentId: managerId, role: Role.PLAYER }, select: { id: true, username: true } });
    const playerDescendants = await this.hierarchy.getDescendantIds(id);
    const blocked = moveBlocker(player.username, player.balance, await this.prisma.bet.count({ where: { playerId: id, status: BetStatus.OPEN } }), await inPlay(this.prisma, id));
    const reason = player.role !== Role.PLAYER ? "Only Players can be reassigned" : !holdsDirectReports(manager.role) ? "Destination is not a Manager or Owner" : manager.status !== UserStatus.ACTIVE ? "Destination is suspended" : player.parentId === managerId ? "Player is already assigned here" : playerDescendants.includes(managerId) ? "Circular hierarchy detected" : directChildren.length >= manager.managerCapacity ? "Destination capacity reached" : blocked;
    return {
      valid: reason === null,
      reason,
      player: { id: player.id, username: player.username, currentManagerId: player.parentId },
      destination: { id: manager.id, username: manager.username, capacity: manager.managerCapacity, assigned: directChildren.length, remaining: Math.max(0, manager.managerCapacity - directChildren.length) },
      impact: {
        movedAccounts: 1,
        currentManagerId: player.parentId,
        /** What goes back to the Manager or Owner they leave, and who that is. */
        returnedBalance: player.balance.isPositive() && player.parent ? Number(player.balance) : 0,
        returnedTo: player.parent?.username ?? null,
      },
    };
  }

  async setManagerCapacity(actor: Actor, id: string, capacity: number, ipAddress?: string) {
    const target = await this.prisma.user.findUnique({ where: { id }, select: { role: true, parentId: true } });
    if (!target || !holdsDirectReports(target.role)) {
      throw new BadRequestException("Only Owners and Managers hold direct Players");
    }
    if (actor.role !== Role.SUPER_ADMIN && target.parentId !== actor.id) {
      throw new ForbiddenException("Only this account's direct parent or Super Admin can set its capacity");
    }
    const assigned = await this.prisma.user.count({ where: { parentId: id, role: Role.PLAYER } });
    if (capacity < assigned) throw new BadRequestException(`Capacity cannot be below current player count (${assigned})`);
    const updated = await this.prisma.user.update({ where: { id }, data: { managerCapacity: capacity }, select: publicUserSelect });
    await this.audit.log({ actorId: actor.id, action: "user.manager_capacity_update", targetId: id, ipAddress, metadata: { capacity } });
    return updated;
  }

  /**
   * An Owner lets a trusted Manager delegate larger amounts without waiting
   * for approval (or tightens it). Only the Manager's own Owner or Super Admin.
   */
  async setApprovalLimit(actor: Actor, id: string, limit: number | null, ipAddress?: string) {
    const target = await this.prisma.user.findUnique({ where: { id }, select: { role: true, parentId: true } });
    if (!target) throw new NotFoundException("User not found");
    if (target.role !== Role.MANAGER) throw new BadRequestException("Only Managers have a personal approval limit");
    if (actor.role !== Role.SUPER_ADMIN && target.parentId !== actor.id) {
      throw new ForbiddenException("Only this Manager's Owner or Super Admin can set their approval limit");
    }
    const updated = await this.prisma.user.update({ where: { id }, data: { approvalLimit: limit }, select: publicUserSelect });
    await this.audit.log({ actorId: actor.id, action: "user.approval_limit_update", targetId: id, ipAddress, metadata: { limit } });
    const effective = limit ?? APPROVAL_THRESHOLD;
    await this.notifications.create({
      userId: id,
      type: NotificationType.ACCOUNT_UPDATED,
      title: "Approval limit updated",
      message: `Transfers up to ${formatAll(effective)} now go through without approval.`,
      deepLink: "/dashboard/users",
      metadata: { actorId: actor.id, limit },
    });
    return updated;
  }

  /**
   * After an account's balance went down by `taken`: if that pushed it below
   * its Owner's low-balance alert, tell whoever can top it up (its direct
   * parent) and the Owner. Only fires on the drop across the line, not on
   * every later movement below it.
   */
  async alertLowBalance(userId: string, taken: number) {
    const account = await this.prisma.user.findUnique({ where: { id: userId }, select: { id: true, username: true, role: true, balance: true, parentId: true } });
    if (!account || (account.role !== Role.MANAGER && account.role !== Role.PLAYER)) return;

    const owner = await this.ownerAbove(account.parentId);
    if (!owner || owner.lowBalanceThreshold === null) return;

    const threshold = Number(owner.lowBalanceThreshold);
    const balance = Number(account.balance);
    if (!(balance < threshold && balance + taken >= threshold)) return;

    const recipients = new Set([account.parentId, owner.id].filter((id): id is string => Boolean(id)));
    for (const recipient of recipients) {
      await this.notifications.create({
        userId: recipient,
        type: NotificationType.LOW_BALANCE,
        title: "Low balance",
        message: `${account.username}'s balance dropped to ${formatAll(balance)}, below the ${formatAll(threshold)} alert.`,
        deepLink: "/dashboard/users",
        metadata: { accountId: account.id, balance, threshold },
      });
    }
  }

  /**
   * After a corrected result took winnings back: if that left the Player's
   * balance below zero, tell whoever looks after them and their Owner. The
   * debt stays on the balance, so the next top-up pays it off first, and the
   * Player can't bet until it's back above zero.
   */
  async alertNegativeBalance(userId: string) {
    const account = await this.prisma.user.findUnique({ where: { id: userId }, select: { id: true, username: true, balance: true, parentId: true } });
    if (!account || !account.balance.isNegative()) return;
    const owner = await this.ownerAbove(account.parentId);
    const balance = `-${formatAll(account.balance.abs())}`;
    const recipients = new Set([account.parentId, owner?.id].filter((id): id is string => Boolean(id)));
    for (const recipient of recipients) {
      await this.notifications.create({
        userId: recipient,
        type: NotificationType.LOW_BALANCE,
        severity: NotificationSeverity.WARNING,
        title: "Balance below zero",
        message: `${account.username}'s balance is ${balance} after a result was corrected. Their next top-up pays it off first.`,
        deepLink: `/dashboard/players/${account.id}`,
        metadata: { accountId: account.id, balance: Number(account.balance) },
      });
    }
  }

  /** The Owner at the top of an account's team, starting from its parent. */
  private async ownerAbove(parentId: string | null) {
    let cursor = parentId;
    for (let depth = 0; cursor && depth < 5; depth++) {
      const next: { id: string; role: Role; parentId: string | null; lowBalanceThreshold: Prisma.Decimal | null } | null = await this.prisma.user.findUnique({ where: { id: cursor }, select: { id: true, role: true, parentId: true, lowBalanceThreshold: true } });
      if (next?.role === Role.OWNER) return next;
      cursor = next?.parentId ?? null;
    }
    return null;
  }

  /**
   * A Player asks whoever looks after them (their Manager, or their Owner)
   * for more money. At most once every 30 minutes, so it can't be spammed.
   */
  async requestTopUp(actor: Actor, amount?: number) {
    if (actor.role !== Role.PLAYER) throw new ForbiddenException("Only Players can ask for a top-up");
    if (!actor.parentId) throw new BadRequestException("You don't have a Manager or Owner yet");
    const since = new Date(Date.now() - TOP_UP_REQUEST_GAP_MS);
    const recent = await this.prisma.auditLog.findFirst({ where: { actorId: actor.id, action: "balance.topup_request", createdAt: { gte: since } }, select: { createdAt: true } });
    if (recent) {
      const minutes = Math.max(1, Math.ceil((recent.createdAt.getTime() + TOP_UP_REQUEST_GAP_MS - Date.now()) / 60_000));
      throw new BadRequestException(`You already asked. You can ask again in ${minutes} min.`);
    }
    const balance = Number(actor.balance);
    const asked = amount !== undefined && amount > 0 ? Math.round(amount * 100) / 100 : null;
    await this.notifications.create({
      userId: actor.parentId,
      type: NotificationType.LOW_BALANCE,
      severity: NotificationSeverity.WARNING,
      title: "Top-up requested",
      message: asked
        ? `${actor.username} is asking for a top-up of ${formatAll(asked)}. Their balance is ${formatAll(balance)}.`
        : `${actor.username} is asking for a top-up. Their balance is ${formatAll(balance)}.`,
      // Opens their page with the Credit form, the amount they asked for filled in.
      deepLink: `/dashboard/people/${actor.id}?credit=1${asked ? `&amount=${asked}` : ""}`,
      metadata: { accountId: actor.id, balance, amount: asked, topUpRequest: true },
    });
    await this.audit.log({ actorId: actor.id, action: "balance.topup_request", targetId: actor.parentId, metadata: { balance, amount: asked } });
    return { ok: true };
  }

  /** An Owner's team-wide settings. */
  async teamSettings(actor: Actor) {
    if (actor.role !== Role.OWNER) throw new ForbiddenException("Only Owners have team settings");
    return {
      lowBalanceThreshold: actor.lowBalanceThreshold === null ? null : Number(actor.lowBalanceThreshold),
      managerApprovalLimit: actor.managerApprovalLimit === null ? null : Number(actor.managerApprovalLimit),
      defaultApprovalLimit: APPROVAL_THRESHOLD,
    };
  }

  async updateTeamSettings(actor: Actor, input: { lowBalanceThreshold?: number | null; managerApprovalLimit?: number | null }, ipAddress?: string) {
    if (actor.role !== Role.OWNER) throw new ForbiddenException("Only Owners have team settings");
    const data: Prisma.UserUpdateInput = {};
    if (input.lowBalanceThreshold !== undefined) data.lowBalanceThreshold = input.lowBalanceThreshold;
    if (input.managerApprovalLimit !== undefined) data.managerApprovalLimit = input.managerApprovalLimit;
    const updated = await this.prisma.user.update({ where: { id: actor.id }, data });
    await this.audit.log({ actorId: actor.id, action: "user.team_settings_update", targetId: actor.id, ipAddress, metadata: input });
    return this.teamSettings(updated);
  }

  /**
   * Apply one action to many accounts. Each account goes through the same
   * checks as doing it one at a time, and one failure doesn't stop the rest:
   * the result says what happened to each.
   */
  async bulk(actor: Actor, input: { action: "suspend" | "unsuspend" | "delegate" | "reassign"; ids: string[]; amount?: number; parentId?: string }, ipAddress?: string) {
    const ids = [...new Set(input.ids)];
    if (ids.length === 0) throw new BadRequestException("Choose at least one account");
    if (ids.length > BULK_LIMIT) throw new BadRequestException(`Choose at most ${BULK_LIMIT} accounts at a time`);
    if (input.action === "delegate" && !input.amount) throw new BadRequestException("Enter an amount");
    if (input.action === "reassign" && !input.parentId) throw new BadRequestException("Choose where to move them");
    if (input.action === "reassign" && actor.role !== Role.SUPER_ADMIN && actor.role !== Role.OWNER) {
      throw new ForbiddenException("Only Owners and Super Admins can reassign Players");
    }

    const results: Array<{ id: string; ok: boolean; error?: string; pending?: boolean }> = [];
    for (const id of ids) {
      try {
        if (input.action === "suspend") await this.suspend(actor, id, ipAddress);
        else if (input.action === "unsuspend") await this.unsuspend(actor, id, ipAddress);
        else if (input.action === "reassign") await this.reassignPlayer(actor, id, input.parentId!, ipAddress);
        else {
          // Re-read the actor each time: every transfer lowers their balance.
          const fresh = await this.prisma.user.findUniqueOrThrow({ where: { id: actor.id } });
          const result = await this.delegateCredit(fresh, id, { amount: input.amount!, reason: "Bulk top-up" }, ipAddress);
          if ("requiresApproval" in result && result.requiresApproval) {
            results.push({ id, ok: true, pending: true });
            continue;
          }
        }
        results.push({ id, ok: true });
      } catch (err) {
        results.push({ id, ok: false, error: err instanceof Error ? err.message : "Failed" });
      }
    }
    await this.audit.log({ actorId: actor.id, action: `user.bulk_${input.action}`, ipAddress, metadata: { count: ids.length, succeeded: results.filter((r) => r.ok).length } });
    return { results };
  }

  async bootstrapSuperAdmin(input: {
    clerkId: string;
    username: string;
    bootstrapSecret: string;
    expectedSecret: string;
    ipAddress?: string;
  }) {
    if (!input.expectedSecret || input.bootstrapSecret !== input.expectedSecret) {
      await this.audit.log({
        action: "authz.failure",
        ipAddress: input.ipAddress,
        metadata: { reason: "bootstrap_secret_invalid" },
      });
      throw new ForbiddenException("Invalid bootstrap secret");
    }

    const existingAdmin = await this.prisma.user.findFirst({
      where: { role: Role.SUPER_ADMIN },
    });
    if (existingAdmin) {
      throw new ConflictException("Super Admin already exists");
    }

    const username = input.username.toLowerCase();
    const privateEmail = privateEmailFor(username);
    const user = await this.prisma.user.create({
      data: {
        clerkId: input.clerkId,
        username,
        emailCipher: this.crypto.encrypt(privateEmail),
        emailHash: this.crypto.blindIndex(privateEmail),
        role: Role.SUPER_ADMIN,
        parentId: null,
        status: UserStatus.ACTIVE,
      },
      select: {
        id: true,
        username: true,
        role: true,
        clerkId: true,
        createdAt: true,
      },
    });

    await this.audit.log({
      actorId: user.id,
      action: "user.bootstrap_super_admin",
      targetId: user.id,
      ipAddress: input.ipAddress,
    });

    return user;
  }
}

/** Why a Player can't be moved yet, or null if they can. */
/**
 * Clerk's own error only says "Unprocessable Entity"; the reason is in its
 * error codes. The common ones get a plain sentence, the rest Clerk's text.
 */
function clerkRefusal(error: unknown, action: "create" | "update"): string {
  const first = (error as { errors?: { code?: string; longMessage?: string; message?: string }[] })?.errors?.[0];
  switch (first?.code) {
    case "form_identifier_exists":
    case "form_username_exists":
      return "That username is already taken in Clerk. Pick another one.";
    case "form_password_pwned":
      return "That password has appeared in a data leak. Pick a different one.";
    case "form_password_length_too_short":
    case "form_password_not_strong_enough":
    case "form_password_size_in_bytes_exceeded":
      return "That password is too weak. Use at least 8 characters with letters and numbers.";
  }
  const reason = first?.longMessage ?? first?.message ?? (error instanceof Error ? error.message : String(error));
  return action === "create" ? `Failed to create Clerk identity: ${reason}` : `Failed to update Clerk identity: ${reason}`;
}

/**
 * Locks these accounts' rows for the rest of the transaction, always in the
 * same order (by id), so two transfers between the same accounts in opposite
 * directions (a top-up and a reclaim, say) wait for each other instead of
 * deadlocking.
 */
async function lockAccounts(tx: Prisma.TransactionClient, ids: Array<string | null | undefined>) {
  const unique = [...new Set(ids.filter((id): id is string => Boolean(id)))].sort();
  if (unique.length > 0) await tx.$queryRaw`SELECT id FROM users WHERE id = ANY(${unique}) ORDER BY id FOR UPDATE`;
}

/** Casino rounds a Player is in the middle of, whose winnings would otherwise land with a new team. */
async function inPlay(db: Pick<Prisma.TransactionClient, "blackjackHand" | "casinoBookFeature" | "casinoFreeSpins" | "minesRound" | "penaltyRound" | "casinoRound">, playerId: string) {
  const [hands, rounds, slotFreeSpins, mines, penalty, house] = await Promise.all([
    db.blackjackHand.count({ where: { playerId } }),
    db.casinoBookFeature.count({ where: { playerId } }),
    // Free spins the fruit slot still owes from its old rules: they'd pay out under the new team.
    db.casinoFreeSpins.count({ where: { playerId, remaining: { gt: 0 } } }),
    db.minesRound.count({ where: { playerId } }),
    db.penaltyRound.count({ where: { playerId } }),
    db.casinoRound.count({ where: { playerId } }),
  ]);
  return { blackjack: hands > 0, freeSpins: rounds > 0, slotFreeSpins: slotFreeSpins > 0, mines: mines > 0, penalty: penalty > 0, house: house > 0 };
}

function moveBlocker(username: string, balance: Prisma.Decimal, openBets: number, playing: { blackjack: boolean; freeSpins: boolean; slotFreeSpins: boolean; mines: boolean; penalty: boolean; house?: boolean } = { blackjack: false, freeSpins: false, slotFreeSpins: false, mines: false, penalty: false }): string | null {
  if (playing.blackjack) return `${username} is in the middle of a blackjack hand. Move them once it's over.`;
  if (playing.freeSpins) return `${username} is in the middle of Book of Ra free spins. Move them once they're over.`;
  if (playing.slotFreeSpins) return `${username} still has free spins to play on the fruit slot. Move them once they're played.`;
  if (playing.mines) return `${username} is in the middle of a Mines round. Move them once it's over.`;
  if (playing.penalty) return `${username} is in the middle of a Penalty round. Move them once it's over.`;
  if (playing.house) return `${username} is in the middle of a Casino round. Move them once it's over.`;
  if (openBets === 1) return `${username} still has 1 open bet. Move them once it's settled.`;
  if (openBets > 1) return `${username} still has ${openBets} open bets. Move them once they're settled.`;
  if (balance.isNegative()) return `${username}'s balance is below zero (-${formatAll(balance.abs())}). Give them credit to clear it before moving them.`;
  return null;
}

/** Who a ledger entry with no other account came from: a bet, the Casino, or a Super Admin adjustment. */
function noCounterparty(type: BalanceTransactionType): string {
  if (type === BalanceTransactionType.CASINO) return "Casino";
  return type === BalanceTransactionType.BET_STAKE || type === BalanceTransactionType.BET_SETTLEMENT || type === BalanceTransactionType.BET_REFUSED ? "Betting" : "Platform";
}

/**
 * Sign-ins from a device or place this account hadn't used before (in the
 * history kept), as alerts, newest first; the account's very first sign-in
 * isn't one.
 */
function newPlaces(history: Array<{ id: string; device: string | null; browser: string | null; location: string | null; ipAddress: string | null; createdAt: Date }>) {
  const seen = new Set<string>();
  const alerts: Array<{ id: string; action: string; ipAddress: string | null; metadata: Prisma.JsonValue; createdAt: Date }> = [];
  const oldestFirst = [...history].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  oldestFirst.forEach((entry, index) => {
    const key = `${entry.device ?? ""}|${entry.browser ?? ""}|${entry.location ?? ""}`;
    if (index > 0 && !seen.has(key)) alerts.push({ id: `new-${entry.id}`, action: "auth.new_device", ipAddress: entry.ipAddress, metadata: { device: entry.device, browser: entry.browser, location: entry.location }, createdAt: entry.createdAt });
    seen.add(key);
  });
  return alerts;
}
