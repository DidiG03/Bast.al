"use client";

import { QuarryGame } from "../../../../components/casino-quarry";
import { PlayersOnly } from "../../../../components/casino-players-only";

export default function Page() {
  return (
    <PlayersOnly>
      <QuarryGame />
    </PlayersOnly>
  );
}
