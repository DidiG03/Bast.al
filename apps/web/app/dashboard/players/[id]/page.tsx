import { redirect } from "next/navigation";

/** A Player's page moved to People, with everything about them in one place. */
export default async function PlayerActivityPage(props: { params: Promise<{ id: string }> }) {
  const { id } = await props.params;
  redirect(`/dashboard/people/${id}`);
}
