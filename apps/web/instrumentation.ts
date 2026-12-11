/** Next.js runs this once when the server starts: turns on server-side error reporting. */
export async function register() {
  const { initSentry } = await import("./lib/sentry");
  initSentry("server");
  // The Worker's secret key must be for the same Clerk instance as the public key baked into the pages (live with
  // live): a test secret beside a live publishable key fails every sign-in check. Said loudly in the logs and Sentry.
  const live = process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY?.startsWith("pk_live_");
  const secret = process.env.CLERK_SECRET_KEY ?? "";
  if (live && !secret.startsWith("sk_live_")) {
    console.error(secret ? "CLERK_SECRET_KEY is not a live key (sk_live_), but the site uses Clerk's live instance." : "CLERK_SECRET_KEY is not set on this server.");
  }
}
