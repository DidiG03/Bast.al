"use client";

import { ClovGame } from "../../../../components/casino-clov";
import { PlayersOnly } from "../../../../components/casino-players-only";

export default function Page() {
  return (
    <PlayersOnly>
      <ClovGame />
    </PlayersOnly>
  );
}
