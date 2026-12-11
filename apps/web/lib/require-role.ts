import { auth } from "@clerk/nextjs/server";
import { redirect } from "next/navigation";
import type { MeResponse } from "./api";
import { getMe } from "./api-server";

export type Role = MeResponse["role"];

/** Who runs a team: every role but Player. */
export const STAFF: Role[] = ["MANAGER", "OWNER", "SUPER_ADMIN"];

/**
 * For a section's server layout: lets only `roles` render it, and sends anyone else to /dashboard before any of the
 * page is drawn. The pages' own data is refused by the API all the same (403); this keeps a Player from even seeing an
 * admin page's frame. It runs on a direct visit and on every client-side move into the section.
 */
export async function requireRole(roles: Role[]): Promise<MeResponse> {
  const { userId, getToken } = await auth();
  if (!userId) redirect("/sign-in");
  const token = await getToken();
  if (!token) redirect("/sign-in");
  const me = await getMe(token);
  if (!roles.includes(me.role)) redirect("/dashboard");
  return me;
}
