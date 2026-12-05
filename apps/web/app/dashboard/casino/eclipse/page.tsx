"use client";

import { EclipseGame } from "../../../../components/casino-eclipse";
import { PlayersOnly } from "../../../../components/casino-players-only";

export default function Page() {
  return (
    <PlayersOnly>
      <EclipseGame />
    </PlayersOnly>
  );
}
