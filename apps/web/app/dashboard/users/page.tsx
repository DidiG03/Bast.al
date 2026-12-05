import { redirect } from "next/navigation";

/**
 * Everyone now looks after their people on the People pages. Old links and
 * notifications still point here: one about a person opens their page.
 */
export default async function UsersPage(props: { searchParams: Promise<{ userId?: string | string[] }> }) {
  const searchParams = await props.searchParams;
  const userId = Array.isArray(searchParams.userId) ? searchParams.userId[0] : searchParams.userId;
  redirect(userId ? `/dashboard/people/${encodeURIComponent(userId)}` : "/dashboard/people");
}
