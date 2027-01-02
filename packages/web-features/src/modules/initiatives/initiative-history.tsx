import { useEffect, useState } from "react";
import { Button, LoadingSkeleton } from "@corely/ui";
import {
  InitiativeStatusSchema,
  type InitiativeHistory as InitiativeHistoryData,
  type InitiativeTrackedField,
} from "@corely/contracts";
import type { InitiativesClient } from "./initiatives-client";
import {
  formatCivilDate,
  formatInstant,
  personName,
  type InitiativesCopy,
} from "./initiatives-copy";

/** Insert-only change history, newest first. Reloads whenever the record version changes. */
export function InitiativeHistory({
  t,
  client,
  initiativeId,
  version,
  locale,
  currentUserId,
}: {
  t: InitiativesCopy;
  client: InitiativesClient;
  initiativeId: string;
  version: number;
  locale: string;
  currentUserId?: string;
}) {
  const [data, setData] = useState<InitiativeHistoryData>();
  const [failed, setFailed] = useState(false);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setFailed(false);
    void client
      .history(initiativeId, controller.signal)
      .then((result) => !controller.signal.aborted && setData(result))
      .catch(() => !controller.signal.aborted && setFailed(true));
    return () => controller.abort();
  }, [client, initiativeId, version, revision]);

  const person = (staffId: string) =>
    personName(
      t,
      data?.people.find((entry) => entry.staffId === staffId)
    );
  const fieldLabels: Record<InitiativeTrackedField, string> = {
    name: t.name,
    description: t.description,
    ownerStaffId: t.owner,
    startDate: t.startDate,
    targetDate: t.targetDate,
    status: t.statusLabel,
  };
  const valueLabel = (field: InitiativeTrackedField, value: string | null) => {
    if (value === null) {
      return t.notSet;
    }
    if (field === "ownerStaffId") {
      return person(value);
    }
    if (field === "status") {
      const status = InitiativeStatusSchema.safeParse(value);
      return status.success ? t.status[status.data] : value;
    }
    return field === "startDate" || field === "targetDate" ? formatCivilDate(value, locale) : value;
  };

  return (
    <section aria-labelledby="initiative-history" className="space-y-3">
      <h2 id="initiative-history" className="text-lg font-semibold">
        {t.history}
      </h2>
      {failed ? (
        <div role="alert" className="space-y-2 text-sm">
          <p>{t.historyError}</p>
          <Button variant="outline" size="sm" onClick={() => setRevision((value) => value + 1)}>
            {t.retry}
          </Button>
        </div>
      ) : !data ? (
        <LoadingSkeleton variant="detail" label={t.loading} />
      ) : (
        <ol className="space-y-3">
          {data.items.map((entry) => (
            <li key={entry.version} className="rounded-lg border p-3 text-sm">
              <p className="font-medium">
                {t.historyKind[entry.kind]}
                <span className="font-normal text-muted-foreground">
                  {" · "}
                  {formatInstant(entry.at, locale)}
                  {" · "}
                  {entry.actorUserId === currentUserId ? t.you : t.anotherUser}
                </span>
              </p>
              {entry.milestone && (
                <p className="break-words">
                  {entry.milestone.name}
                  {entry.milestone.targetDate &&
                    ` · ${formatCivilDate(entry.milestone.targetDate, locale)}`}
                </p>
              )}
              {entry.kind === "UPDATED" && (
                <ul className="mt-1 space-y-1">
                  {entry.changes.map(({ field, from, to }) => (
                    <li key={field} className="break-words">
                      {fieldLabels[field]}: {valueLabel(field, from)} → {valueLabel(field, to)}
                    </li>
                  ))}
                  {entry.membersAdded.length > 0 && (
                    <li>
                      {t.membersAdded}: {entry.membersAdded.map(person).join(", ")}
                    </li>
                  )}
                  {entry.membersRemoved.length > 0 && (
                    <li>
                      {t.membersRemoved}: {entry.membersRemoved.map(person).join(", ")}
                    </li>
                  )}
                </ul>
              )}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
