import { clerkMiddleware, createRouteMatcher } from "@clerk/nextjs/server";
import { NextResponse, type NextFetchEvent, type NextRequest } from "next/server";
import { authorizedParties } from "./lib/authorized-parties";

const isPublicRoute = createRouteMatcher(["/sign-in(.*)", "/"]);
const isSignUpRoute = createRouteMatcher(["/sign-up(.*)"]);
const isApiRoute = createRouteMatcher(["/api/(.*)"]);

/**
 * A request the page's own router or a script makes, not the browser loading a page. Clerk can only renew an expired
 * session cookie (its "handshake") on a page load, so for these a lapsed cookie reads as signed out.
 */
function isBackgroundRequest(request: NextRequest): boolean {
  const h = request.headers;
  if (h.get("rsc") === "1" || h.has("next-router-prefetch") || h.has("next-action")) return true;
  const dest = h.get("sec-fetch-dest");
  return dest !== null && dest !== "document" && dest !== "iframe";
}

/** Whether Clerk's own cookie says this browser has a signed-in session (`__client_uat` is a sign-in time, 0 when signed out). */
function clientSignedIn(request: NextRequest): boolean {
  return request.cookies.getAll().some((cookie) => cookie.name.startsWith("__client_uat") && Number(cookie.value) > 0);
}

const clerk = clerkMiddleware(
  async (auth, request) => {
    // No public self-serve registration — hierarchy users are admin-provisioned only.
    if (isSignUpRoute(request)) {
      return NextResponse.redirect(new URL("/sign-in", request.url));
    }

    // The home address has nothing of its own: answered here, without drawing a page (that took up to 1.7 s) and
    // without a second hop through /sign-in for someone already signed in.
    if (request.nextUrl.pathname === "/") {
      const { userId } = await auth();
      return NextResponse.redirect(new URL(userId ? "/dashboard" : "/sign-in", request.url));
    }
    if (isPublicRoute(request)) return;
    if (isApiRoute(request)) {
      // The page sent its own fresh token: the API checks it (with a little leeway for clocks), so it isn't checked here
      // too. Checked here as well, a token Workers couldn't verify at that moment (its key lookup, a clock a second out)
      // came back as "Your session needs refreshing" although Clerk had just renewed it.
      const bearer = /^Bearer\s+(\S+)$/.exec(request.headers.get("authorization") ?? "")?.[1];
      if (bearer && bearer !== "undefined" && bearer !== "null") return;
      const { userId } = await auth();
      if (!userId) return NextResponse.json({ message: "Your session needs refreshing. Try again." }, { status: 401, headers: { "cache-control": "no-store" } });
      return;
    }
    // Not auth.protect(): signed out, it redirects only requests it takes for a page (Accept: text/html,
    // Sec-Fetch-Dest: document, or Next's patched fetch holding a page in that isolate) and answers the rest
    // with notFound(). On Workers that guess differed between requests and isolates, so /dashboard was sometimes
    // our 404 page. Every signed-out request for a protected page goes to sign-in (redirectToSignIn throws; Clerk
    // answers it with a 307 to /sign-in?redirect_url=...).
    const { userId, sessionStatus, redirectToSignIn } = await auth();
    if (userId && sessionStatus !== "pending") return;
    // A router refresh (a bet settled, the balance moved) from a tab whose session cookie lapsed while it slept: the
    // browser is still signed in, but the cookie can only be renewed on a page load. Sent to /sign-in, the page swapped to
    // a sign-in form that drew nothing (Clerk, signed in, had nothing to ask). Any answer that isn't the page's data makes
    // Next load the address afresh instead, and that load renews the cookie and carries on where the Player was.
    if (isBackgroundRequest(request) && clientSignedIn(request)) {
      return new NextResponse(null, { status: 401, headers: { "cache-control": "no-store" } });
    }
    // A page load from a browser whose Clerk cookie says it's signed in, still without a session here after Clerk's own
    // renewal (its handshake runs before this): the session this browser holds is one the server can't accept. Plain
    // /sign-in made a loop — Clerk on that page saw its active session and sent the Player straight back here. Marked
    // `session=expired`, the sign-in page ends that session first and draws the form.
    if (clientSignedIn(request)) {
      const target = new URL("/sign-in", request.url);
      target.searchParams.set("session", "expired");
      target.searchParams.set("redirect_url", request.nextUrl.pathname + request.nextUrl.search);
      const response = NextResponse.redirect(target, 307);
      response.headers.set("cache-control", "no-store");
      return response;
    }
    return redirectToSignIn({ returnBackUrl: request.url });
  },
  {
    authorizedParties: authorizedParties(),
    // Session tokens live 60 s. Clerk's default leeway of 5 s refused tokens Clerk had just issued whenever the Worker's
    // clock and Clerk's were a few seconds apart, so a signed-in Player read as signed out (401s, then the sign-in loop).
    // The API allows 15 s for the same reason (apps/api/src/auth/clerk.service.ts).
    clockSkewInMs: 30_000,
  },
);

/**
 * Clerk itself throws when it can't verify a session (a handshake token that fails its check, a key it couldn't fetch),
 * and that reached the browser as a bare 500 "Internal Server Error". Such a visitor is sent to sign in again instead,
 * with a line saying why, and Clerk's session cookies here are dropped so the same failing check doesn't run again.
 */
export default async function middleware(request: NextRequest, event: NextFetchEvent) {
  try {
    return await clerk(request, event);
  } catch (error) {
    console.warn("Clerk could not verify the session", error);
    if (isApiRoute(request) || isBackgroundRequest(request)) {
      return NextResponse.json({ message: "Your session needs refreshing. Try again." }, { status: 401, headers: { "cache-control": "no-store" } });
    }
    const target = new URL("/sign-in", request.url);
    target.searchParams.set("session", "expired");
    const response = NextResponse.redirect(target, 307);
    response.headers.set("cache-control", "no-store");
    const host = request.nextUrl.hostname;
    const parent = host.split(".").slice(-2).join(".");
    for (const cookie of request.cookies.getAll()) {
      if (!cookie.name.startsWith("__session") && !cookie.name.startsWith("__client_uat") && !cookie.name.startsWith("__clerk_db_jwt")) continue;
      // Clerk sets __client_uat on the parent domain and __session on this host: both are cleared.
      response.headers.append("set-cookie", `${cookie.name}=; Path=/; Max-Age=0; SameSite=Lax; Secure`);
      if (parent.includes(".")) response.headers.append("set-cookie", `${cookie.name}=; Path=/; Domain=${parent}; Max-Age=0; SameSite=Lax; Secure`);
    }
    return response;
  }
}

export const config = {
  matcher: [
    // public/casino holds the games' art and its manifest.json; a fetch for it with an expired session
    // can't do Clerk's handshake and got a 404, which left Book of Ra's picture blank.
    "/((?!_next|casino/|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest)).*)",
    "/(api|trpc)(.*)",
  ],
};
