import { STAFF, requireRole } from "../../../lib/require-role";

/** Staff only: a Player is sent to their Overview. */
export default async function Layout({ children }: Readonly<{ children: React.ReactNode }>) {
  await requireRole(STAFF);
  return children;
}
