/**
 * The sites a Clerk session token may have been issued for (its `azp` claim). A token made for any other site is
 * refused. CLERK_AUTHORIZED_PARTIES (comma-separated origins) replaces the list, for a preview host you sign in on.
 */
export const DEFAULT_AUTHORIZED_PARTIES = ["https://www.shtatat.al", "https://shtatat.al", "http://localhost:3000"];

export function authorizedParties(raw: string | undefined = process.env.CLERK_AUTHORIZED_PARTIES): string[] {
  const listed = (raw ?? "")
    .split(",")
    .map((origin) => origin.trim().replace(/\/+$/, ""))
    .filter(Boolean);
  return listed.length > 0 ? listed : DEFAULT_AUTHORIZED_PARTIES;
}
