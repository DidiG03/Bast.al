"use client";

import { ClerkDegraded, ClerkFailed, ClerkLoading, SignIn, useAuth, useClerk } from "@clerk/nextjs";
import { useEffect, useState } from "react";
import { useI18n } from "./i18n-provider";
import { useTheme } from "./theme-provider";

/** After this long with the form still not drawn, a line says what's going on. */
const SLOW_FORM_MS = 8_000;
/** Signed in already but still here after this long (Clerk's own move to the dashboard didn't happen): a button does it. */
const SIGNED_IN_STUCK_MS = 1_500;

/** Clerk can't read CSS variables, so these mirror the admin palette in admin.css. */
const PALETTE = {
  light: { text: "#18181b", muted: "#71717a", surface: "#ffffff", input: "#ffffff", onPrimary: "#ffffff", danger: "#c93b3b" },
  dark: { text: "#ededef", muted: "#8e8e96", surface: "#19191c", input: "#19191c", onPrimary: "#0b0b0c", danger: "#ef7373" },
};

/** Sent back here this many times within BOUNCE_WINDOW_MS with somewhere to go on to: a loop, not a sign-in. */
const BOUNCES_FOR_LOOP = 2;
const BOUNCE_WINDOW_MS = 60_000;
const BOUNCE_KEY = "sign-in-bounces";

/** Counts arrivals here that carry a page to go back to (`redirect_url`); true once they look like a loop. */
function bouncedBack(params: URLSearchParams): boolean {
  if (!params.has("redirect_url")) return false;
  try {
    const now = Date.now();
    const seen = (JSON.parse(window.sessionStorage.getItem(BOUNCE_KEY) ?? "[]") as number[]).filter((at) => now - at < BOUNCE_WINDOW_MS);
    seen.push(now);
    window.sessionStorage.setItem(BOUNCE_KEY, JSON.stringify(seen));
    if (seen.length < BOUNCES_FOR_LOOP) return false;
    window.sessionStorage.removeItem(BOUNCE_KEY);
    return true;
  } catch {
    return false;
  }
}

export function SignInForm() {
  const { theme } = useTheme();
  const { t } = useI18n();
  const colors = PALETTE[theme];
  const { isLoaded, isSignedIn } = useAuth();
  const { signOut } = useClerk();
  const [slow, setSlow] = useState(false);
  const [stuck, setStuck] = useState(false);
  // Sent here after Clerk couldn't check the session (proxy.ts, `?session=expired`): a line says so above the form.
  const [expired] = useState(() => typeof window !== "undefined" && new URLSearchParams(window.location.search).get("session") === "expired");
  // Sent here by Sign out before Clerk had finished (UserMenu, `?signed-out=1`): the session is ended here, and the
  // form isn't drawn meanwhile, or Clerk would take the still-open session straight back to the dashboard.
  // Also when the server refused the session this browser holds (`?session=expired`), or when this page keeps being
  // sent back here while Clerk says signed in (a loop: Clerk sends the Player on, the server sends them back): the
  // session is ended here and the form drawn, never left on its placeholders.
  const [pending, setPending] = useState(() => {
    if (typeof window === "undefined") return false;
    const params = new URLSearchParams(window.location.search);
    return params.has("signed-out") || params.get("session") === "expired" || bouncedBack(params);
  });
  useEffect(() => {
    // Taken off the address, so a reload after signing in again doesn't end that new session.
    if (pending || expired) window.history.replaceState(null, "", window.location.pathname);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (!pending || !isLoaded) return;
    if (!isSignedIn) {
      setPending(false);
      return;
    }
    void signOut().catch(() => undefined).finally(() => setPending(false));
  }, [pending, isLoaded, isSignedIn, signOut]);
  useEffect(() => {
    if (isLoaded) return;
    const timer = window.setTimeout(() => setSlow(true), SLOW_FORM_MS);
    return () => window.clearTimeout(timer);
  }, [isLoaded]);

  useEffect(() => {
    if (!isLoaded || !isSignedIn || pending) return;
    const timer = window.setTimeout(() => setStuck(true), SIGNED_IN_STUCK_MS);
    return () => window.clearTimeout(timer);
  }, [isLoaded, isSignedIn, pending]);

  if (pending && isLoaded && isSignedIn) return <p className="muted sign-in-note">{expired ? t("Your session ended. Sign in again to carry on.") : t("Signing out…")}</p>;
  // Already signed in: Clerk's form has nothing to ask and draws nothing, which left this page empty when its move on
  // to the dashboard didn't go through. A full page load (not the router) renews the session cookie on the way.
  if (isLoaded && isSignedIn && stuck) {
    return (
      <div className="stack sign-in-note">
        <p className="muted">{t("You're already signed in.")}</p>
        <div className="row">
          {/* A full page load on purpose: only that renews the session cookie (Clerk's handshake); the router can't. */}
          {/* eslint-disable-next-line @next/next/no-location-assign-relative-destination */}
          <button type="button" onClick={() => window.location.assign("/dashboard")}>
            {t("Continue to the dashboard")}
          </button>
          <button type="button" className="secondary" onClick={() => void signOut().catch(() => undefined).finally(() => window.location.replace("/sign-in"))}>
            {t("Sign out")}
          </button>
        </div>
      </div>
    );
  }

  const failed = (
    <div className="stack sign-in-note" role="alert">
      <p>{t("The sign-in form couldn't load. Check your connection and try again.")}</p>
      <div className="row">
        <button type="button" onClick={() => window.location.reload()}>
          {t("Try again")}
        </button>
      </div>
    </div>
  );

  return (
    <>
      {expired ? <p className="muted sign-in-note">{t("Your session ended. Sign in again to carry on.")}</p> : null}
      {/* Clerk couldn't start (its script blocked or failed to load): no form will come, so say so and offer a retry. */}
      <ClerkFailed>{failed}</ClerkFailed>
      <ClerkDegraded>{failed}</ClerkDegraded>
      {/* Clerk draws the form a second or two after the page: its shape holds the space meanwhile. */}
      <ClerkLoading>
        {slow ? <p className="muted sign-in-note">{t("The sign-in form is taking a while to load. Check your connection, or reload the page.")}</p> : null}
        <div className="sign-in-skeleton" aria-hidden="true">
          <span className="skeleton-bar is-title" />
          <span className="skeleton-bar is-line" />
          <span className="skeleton-bar is-label" />
          <span className="skeleton-bar is-field" />
          <span className="skeleton-bar is-label" />
          <span className="skeleton-bar is-field" />
          <span className="skeleton-bar is-button" />
        </div>
      </ClerkLoading>
      <SignIn
      routing="path"
      path="/sign-in"
      signUpUrl="/sign-in"
      forceRedirectUrl="/dashboard"
      appearance={{
        variables: {
          colorPrimary: colors.text,
          colorTextOnPrimaryBackground: colors.onPrimary,
          colorBackground: colors.surface,
          colorText: colors.text,
          colorTextSecondary: colors.muted,
          colorInputBackground: colors.input,
          colorInputText: colors.text,
          colorNeutral: colors.text,
          colorDanger: colors.danger,
          fontFamily: '"IBM Plex Sans", "Segoe UI", sans-serif',
          borderRadius: "0.5rem",
          fontSize: "0.9375rem",
        },
        elements: {
          rootBox: { width: "100%" },
          cardBox: { width: "100%", maxWidth: "100%", boxShadow: "none", border: "none", background: "transparent" },
          card: { boxShadow: "none", border: "none", padding: "0", background: "transparent" },
          header: { alignItems: "flex-start", textAlign: "left" },
          logoBox: { display: "none" },
          headerTitle: { fontSize: "1.6rem", fontWeight: 600, letterSpacing: "-0.02em" },
          headerSubtitle: { fontSize: "0.9rem" },
          footer: { background: "transparent", marginTop: "0.5rem" },
          formFieldInput: { minHeight: "2.75rem", fontSize: "16px" },
          formButtonPrimary: { minHeight: "2.75rem", fontWeight: 500, boxShadow: "none", textTransform: "none" },
        },
      }}
      />
    </>
  );
}
