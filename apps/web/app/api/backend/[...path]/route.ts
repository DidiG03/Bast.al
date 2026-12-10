import { createHmac, randomBytes } from "crypto";
import { auth } from "@clerk/nextjs/server";
import { NextRequest, NextResponse } from "next/server";
import { signedClientHeaders } from "../../../../lib/client-signature";

const UPSTREAM = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";
/** The longest the API gets to answer. A live bet takes under 40 seconds at most; past this something is stuck. */
const UPSTREAM_TIMEOUT_MS = 55_000;
/**
 * Vercel reads this (a live bet and the live stream, which the API ends after 50 s, both fit).
 * Cloudflare Workers ignores it: a streaming response is limited by CPU time, not this number.
 */
export const maxDuration = 60;

/**
 * Server-side BFF proxy: attaches anti-replay HMAC so the browser never sees
 * REQUEST_INTEGRITY_SECRET, while Nest can require signed mutations.
 */
export async function GET(
  request: NextRequest,
  context: { params: Promise<{ path: string[] }> },
) {
  return proxy(request, (await context.params).path);
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ path: string[] }> },
) {
  return proxy(request, (await context.params).path);
}

export async function PUT(
  request: NextRequest,
  context: { params: Promise<{ path: string[] }> },
) {
  return proxy(request, (await context.params).path);
}

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ path: string[] }> },
) {
  return proxy(request, (await context.params).path);
}

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ path: string[] }> },
) {
  return proxy(request, (await context.params).path);
}

async function proxy(request: NextRequest, parts: string[]) {
  const path = parts.join("/");
  const targetPath = `/api/${path}`;
  const url = new URL(targetPath, UPSTREAM);
  request.nextUrl.searchParams.forEach((value, key) => {
    url.searchParams.set(key, value);
  });

  // The page's own sign-in token first: it's the one apiFetch just asked Clerk for (fresh after a 401), while the
  // session cookie can be a minute old in a tab that slept. The API checks either the same way.
  const sent = /^Bearer\s+(\S+)$/.exec(request.headers.get("authorization") ?? "")?.[1];
  const token = sent && sent !== "undefined" && sent !== "null" ? sent : await (await auth()).getToken();
  const method = request.method.toUpperCase();
  const bodyText =
    method === "GET" || method === "HEAD" ? undefined : await request.text();

  const headers: Record<string, string> = {
    "content-type": "application/json",
    "x-request-id": request.headers.get("x-request-id") ?? cryptoRandom(),
  };
  if (token) headers.authorization = `Bearer ${token}`;

  // Forward whatever X-Forwarded-For this server itself received (set by a
  // real reverse proxy/CDN in front of Next, if any) so Nest's rate limiting
  // and lockouts key on the actual visitor rather than always seeing this BFF's
  // own address. Nest only trusts this header when it comes from a private/
  // loopback peer (see main.ts `trust proxy`), so a client can't spoof it by
  // sending its own X-Forwarded-For straight to this route.
  const idempotencyKey = request.headers.get("idempotency-key");
  if (idempotencyKey) headers["idempotency-key"] = idempotencyKey;

  // "Send it only if it changed": the API answers 304 with no body when the
  // browser already has this exact answer (see apiFetch's `revalidate`).
  const ifNoneMatch = request.headers.get("if-none-match");
  if (ifNoneMatch && method === "GET") headers["if-none-match"] = ifNoneMatch;

  // Cloudflare sets cf-connecting-ip and a client cannot spoof it. The leftmost
  // x-forwarded-for value can be. Nest only trusts this header from a private
  // peer; the signed client header below is what it believes in production.
  const forwardedFor = request.headers.get("cf-connecting-ip") ?? request.headers.get("x-forwarded-for");
  if (forwardedFor) headers["x-forwarded-for"] = forwardedFor;

  const userAgent = request.headers.get("user-agent");
  if (userAgent) headers["user-agent"] = userAgent;

  const secret = process.env.REQUEST_INTEGRITY_SECRET;
  Object.assign(headers, signedClientHeaders(request.headers));
  if (secret && bodyText !== undefined) {
    Object.assign(headers, sign({ secret, method, path: targetPath, body: bodyText }));
  }

  // The live stream. The API closes it on its own (REALTIME_STREAM_MS, 50s by
  // default, a ping every 15s). Workers' fetch streams that body straight
  // through. node:http / node:https are not a usable outbound client under
  // workerd, which is why this no longer bypasses fetch. On Node, undici's
  // body timeout resets when a ping arrives, so the 50s stream is inside it.
  if (path === "realtime/stream") {
    return proxyStream(url, headers);
  }

  const send = () => fetch(url, { method, headers, body: bodyText, cache: "no-store", signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS) });
  let upstream: Response;
  try {
    upstream = await send();
  } catch (error) {
    // Waited too long: say so rather than hang. A bet may still have gone in, so the Player looks before trying again
    // (the same slip sent again is answered with the first result, never placed twice).
    if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")) {
      console.warn("API too slow", targetPath);
      return NextResponse.json({ message: "The server took too long to answer. Check your open bets before trying again." }, { status: 504, headers: { "cache-control": "no-store" } });
    }
    // A connection to an API copy that just went away (a deploy swaps them over)
    // fails before anything is answered: a read is asked once more. A change
    // isn't, since its signature can only be used once.
    if (method !== "GET" && method !== "HEAD") return unreachable();
    await new Promise((resolve) => setTimeout(resolve, 250));
    try {
      upstream = await send();
    } catch {
      console.warn("API unreachable", targetPath, error);
      return unreachable();
    }
  }

  // Passed on as it arrives rather than read in full first.
  const etag = upstream.headers.get("etag");
  return new NextResponse(upstream.status === 304 ? null : upstream.body, {
    status: upstream.status,
    headers: {
      "content-type": upstream.headers.get("content-type") ?? "application/json",
      "x-request-id": upstream.headers.get("x-request-id") ?? headers["x-request-id"],
      "cache-control": "no-store",
      ...(etag ? { etag } : {}),
    },
  });
}

async function proxyStream(url: URL, headers: Record<string, string>): Promise<Response> {
  let upstream: Response;
  try {
    upstream = await fetch(url, { method: "GET", headers, cache: "no-store" });
  } catch (error) {
    console.warn("API stream unreachable", url.pathname, error);
    return unreachable();
  }
  return new Response(upstream.body, {
    status: upstream.status,
    headers: {
      "content-type": upstream.headers.get("content-type") ?? "text/event-stream",
      "cache-control": "no-cache, no-store",
    },
  });
}

/** The API couldn't be reached: a 502 the page shows as a message, not a server error. */
function unreachable() {
  return NextResponse.json({ message: "Couldn't reach the server. Try again in a moment." }, { status: 502, headers: { "cache-control": "no-store" } });
}

function sign(input: { secret: string; method: string; path: string; body: string }) {
  const timestamp = String(Date.now());
  const nonce = randomBytes(16).toString("base64url");
  const payload = `${input.method}\n${input.path}\n${timestamp}\n${nonce}\n${input.body}`;
  const signature = createHmac("sha256", Buffer.from(input.secret, "hex"))
    .update(payload)
    .digest("hex");
  return {
    "x-bastal-timestamp": timestamp,
    "x-bastal-nonce": nonce,
    "x-bastal-signature": signature,
  };
}

function cryptoRandom() {
  return randomBytes(12).toString("hex");
}
