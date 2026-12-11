import { requireRole } from "../../../lib/require-role";

/** Owners and Super Admin only. */
export default async function Layout({ children }: Readonly<{ children: React.ReactNode }>) {
  await requireRole(["OWNER", "SUPER_ADMIN"]);
  return children;
}
