import { useEffect, useState } from "react";
import { Button, LoadingSkeleton } from "@corely/ui";
import type { RosterPeriodView, RosterPublicationList } from "@corely/contracts";
import type { ShiftsClient } from "./shifts-client";
import { formatInstant, shiftsCopy } from "./shifts-copy";

/** Load history independently so a refresh failure cannot mask a successful publication. */
export function RosterPublicationHistory({
  client,
  period,
  locale,
}: {
  client: ShiftsClient;
  period: Pick<RosterPeriodView, "id" | "publishedVersion" | "timezone">;
  locale: string;
}) {
  const t = shiftsCopy(locale);
  const { id, publishedVersion, timezone } = period;
  const [publications, setPublications] = useState<RosterPublicationList>();
  const [historyFailed, setHistoryFailed] = useState(false);
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setHistoryFailed(false);
    void client
      .publications(id, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) {
          setPublications(result);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setHistoryFailed(true);
        }
      });
    return () => controller.abort();
  }, [client, id, publishedVersion, revision]);

  return (
    <section aria-labelledby="publication-history" className="space-y-2">
      <h2 id="publication-history" className="text-lg font-semibold">
        {t.history}
      </h2>
      {historyFailed && (
        <div role="alert" className="flex flex-wrap items-center gap-3 text-sm">
          <span>{t.error}</span>
          <Button size="sm" variant="outline" onClick={() => setRevision((value) => value + 1)}>
            {t.retry}
          </Button>
        </div>
      )}
      {!publications && !historyFailed && <LoadingSkeleton variant="list" label={t.loading} />}
      {publications &&
        (publications.items.length === 0 ? (
          !historyFailed && <p className="text-sm text-muted-foreground">{t.noHistory}</p>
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
        ))}
    </section>
  );
}
