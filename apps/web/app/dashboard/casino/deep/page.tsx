"use client";

import { DeepGame } from "../../../../components/casino-deep";
import { PlayersOnly } from "../../../../components/casino-players-only";

export default function Page() {
  return (
    <PlayersOnly>
      <DeepGame />
    </PlayersOnly>
  );
}
