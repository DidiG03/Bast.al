import type { Lang } from "./core";

/**
 * Competition names, as shown. They come from the feed in English, and are shown exactly as the feed (the
 * competition itself) names them, in every language. They used to be translated word by word in Albanian, which made
 * up names no one uses ("Major Liga Soccer", "Premier Liga 2 Divizioni One", "Premier Kupa Liga", "CAF Kupa
 * Confederation"): a competition's official name is a proper name, like a team's, and stays as it is.
 *
 * Kept as a function (every list calls `tl`), so a competition that does have an official Albanian name can be given
 * it here, by its exact feed name, without touching the pages.
 */
const OFFICIAL_SQ: Record<string, string> = {};

export function translateLeague(lang: Lang, name: string | null | undefined): string {
  if (!name) return "";
  if (lang !== "sq") return name;
  return OFFICIAL_SQ[name] ?? name;
}
