"use client";

import { ReefGame } from "../../../../components/casino-reef";
import { PlayersOnly } from "../../../../components/casino-players-only";

export default function Page() {
  return (
    <PlayersOnly>
      <ReefGame />
    </PlayersOnly>
  );
}
