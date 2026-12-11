import { requireRole } from "../../../../lib/require-role";

/** Super Admin only. */
export default async function Layout({ children }: Readonly<{ children: React.ReactNode }>) {
  await requireRole(["SUPER_ADMIN"]);
  return children;
}
