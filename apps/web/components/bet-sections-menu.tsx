"use client";

/**
 * Phones: the bet page's sections (matches, open bets, settled) behind a ⋮ button at the end of the header. The button
 * is a real <select> laid invisibly over the dots, so tapping it opens the phone's own menu (the system list on iPhone
 * and Android) with a tick on the section showing.
 */
export function BetSectionsMenu<T extends string>({ sections, current, onChoose, label }: { sections: Array<[T, string]>; current: T; onChoose: (key: T) => void; label: string }) {
  return (
    <div className="bet-sections-menu">
      <span className="bet-sections-trigger" aria-hidden="true">
        <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor">
          <circle cx="12" cy="5" r="1.9" />
          <circle cx="12" cy="12" r="1.9" />
          <circle cx="12" cy="19" r="1.9" />
        </svg>
      </span>
      <select className="bet-sections-select" value={current} onChange={(event) => onChoose(event.target.value as T)} aria-label={label}>
        {sections.map(([key, text]) => (
          <option key={key} value={key}>
            {text}
          </option>
        ))}
      </select>
    </div>
  );
}
