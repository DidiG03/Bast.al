import { createClerkClient, verifyToken } from "@clerk/backend";
import { Injectable, Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";

export type VerifiedSession = { userId: string; sessionId?: string };

/**
 * How far apart this server's clock and Clerk's may be. Session tokens live 60 s; Clerk's default of 5 s refused
 * tokens Clerk had just issued whenever Railway's clock ran a few seconds behind ("Your session needs refreshing").
 */
export const CLOCK_SKEW_MS = 15_000;

/** The sites a session token may have been issued for (its `azp`); CLERK_AUTHORIZED_PARTIES replaces the list. */
export const DEFAULT_AUTHORIZED_PARTIES = ["https://www.shtatat.al", "https://shtatat.al", "http://localhost:3000"];

export function authorizedParties(raw: string | undefined): string[] {
  const listed = (raw ?? "")
    .split(",")
    .map((origin) => origin.trim().replace(/\/+$/, ""))
    .filter(Boolean);
  return listed.length > 0 ? listed : DEFAULT_AUTHORIZED_PARTIES;
}

/** The token from an `Authorization: Bearer …` header, or null. */
export function bearerToken(request: { headers: Record<string, unknown> }): string | null {
  const header = request.headers.authorization;
  if (typeof header !== "string" || !header.startsWith("Bearer ")) return null;
  return header.slice("Bearer ".length).trim() || null;
}

@Injectable()
export class ClerkService {
  private readonly logger = new Logger(ClerkService.name);
  private readonly secretKey: string;
  /** Clerk's public key (CLERK_JWT_KEY): with it tokens are checked without asking Clerk for its keys. */
  private readonly jwtKey: string | undefined;
  private readonly parties: string[];
  private readonly client: ReturnType<typeof createClerkClient>;
  /** One check per request: the rate limiter and AuthGuard both need to know who's calling. */
  private readonly checked = new WeakMap<object, Promise<VerifiedSession | null>>();
  /** hasTotpEnabled's answers, per Clerk user, until when they're kept. */
  private readonly totpKept = new Map<string, { value: boolean; until: number }>();

  constructor(private readonly config: ConfigService) {
    this.secretKey = this.config.getOrThrow<string>("CLERK_SECRET_KEY");
    this.jwtKey = this.config.get<string>("CLERK_JWT_KEY")?.replace(/\\n/g, "\n") || undefined;
    this.parties = authorizedParties(this.config.get<string>("CLERK_AUTHORIZED_PARTIES"));
    this.client = createClerkClient({ secretKey: this.secretKey, jwtKey: this.jwtKey });
  }

  get api() {
    return this.client;
  }

  async verifySessionToken(token: string): Promise<VerifiedSession> {
    const payload = await verifyToken(token, {
      secretKey: this.secretKey,
      jwtKey: this.jwtKey,
      clockSkewInMs: CLOCK_SKEW_MS,
      authorizedParties: this.parties,
    });
    if (!payload.sub) {
      throw new Error("Clerk token missing subject");
    }
    return { userId: payload.sub, sessionId: typeof payload.sid === "string" ? payload.sid : undefined };
  }

  /**
   * Who a request is from, if its bearer token verifies; null when it has no
   * token or the token is invalid or expired. Checked once per request.
   */
  sessionFor(request: { headers: Record<string, unknown> }): Promise<VerifiedSession | null> {
    let result = this.checked.get(request);
    if (!result) {
      const token = bearerToken(request);
      result = token
        ? this.verifySessionToken(token).catch((error: unknown) => {
            // Kept in the debug log, so a key lookup that failed or a clock out of step can be found.
            this.logger.debug(`Session token refused: ${error instanceof Error ? error.message : String(error)}`);
            return null;
          })
        : Promise.resolve(null);
      this.checked.set(request, result);
    }
    return result;
  }

  /** Creates a Clerk user identified by username; email is intentionally not required. */
  async createUser(input: { username: string; password: string }) {
    return this.client.users.createUser({
      username: input.username,
      password: input.password,
      skipPasswordChecks: false,
    });
  }

  async deleteUser(clerkId: string) {
    try {
      await this.client.users.deleteUser(clerkId);
    } catch (error) {
      this.logger.warn(`Failed to delete Clerk user ${clerkId}: ${String(error)}`);
    }
  }

  async updateUser(clerkId: string, input: { username?: string; password?: string }) {
    return this.client.users.updateUser(clerkId, input);
  }

  async deleteUserStrict(clerkId: string) {
    await this.client.users.deleteUser(clerkId);
  }

  async getUser(clerkId: string) {
    return this.client.users.getUser(clerkId);
  }

  /**
   * True when the Clerk user has at least one second factor enrolled. Asked
   * of Clerk at most once a minute per user (15 s while it's not enrolled,
   * so enrolling lets them in quickly): /users/me and the MFA guard asked on
   * every request, and each answer took a round trip to Clerk.
   */
  async hasTotpEnabled(clerkId: string): Promise<boolean> {
    const kept = this.totpKept.get(clerkId);
    if (kept && kept.until > Date.now()) return kept.value;
    const user = await this.getUser(clerkId);
    const value = Boolean(user.totpEnabled || user.twoFactorEnabled);
    if (this.totpKept.size > 5_000) this.totpKept.clear();
    this.totpKept.set(clerkId, { value, until: Date.now() + (value ? 60_000 : 15_000) });
    return value;
  }
}
