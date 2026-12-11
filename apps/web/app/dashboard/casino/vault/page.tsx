"use client";

import { VaultGame } from "../../../../components/casino-vault";
import { PlayersOnly } from "../../../../components/casino-players-only";

export default function Page() {
  return (
    <PlayersOnly>
      <VaultGame />
    </PlayersOnly>
  );
}
