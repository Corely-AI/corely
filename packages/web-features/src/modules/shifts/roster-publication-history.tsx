import type { RosterPublicationList } from "@corely/contracts";
import { formatInstant, type ShiftsCopy } from "./shifts-copy";

/** Immutable publication history of a roster period (newest first, as returned by the API). */
export function RosterPublicationHistory({
  publications,
  timezone,
  locale,
  t,
}: {
  publications: RosterPublicationList;
  timezone: string;
  locale: string;
  t: ShiftsCopy;
}) {
  return (
    <section aria-labelledby="publication-history" className="space-y-2">
      <h2 id="publication-history" className="text-lg font-semibold">
        {t.history}
      </h2>
      {publications.items.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t.noHistory}</p>
      ) : (
        <ul className="divide-y rounded-md border">
          {publications.items.map((publication) => (
            <li
              key={publication.version}
              className="flex flex-wrap justify-between gap-2 p-3 text-sm"
            >
              <span className="font-medium">
                {t.versionLabel} {publication.version}
              </span>
              <span>
                {t.publishedAt} {formatInstant(publication.publishedAt, locale, timezone)} ·{" "}
                {publication.shiftCount} {t.shifts}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
