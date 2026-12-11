import { requireRole } from "../../../lib/require-role";

/** A Player's own money; staff have Finance. */
export default async function Layout({ children }: Readonly<{ children: React.ReactNode }>) {
  await requireRole(["PLAYER"]);
  return children;
}
