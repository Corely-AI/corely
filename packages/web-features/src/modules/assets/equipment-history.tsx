import { useEffect, useState } from "react";
import { Button, LoadingSkeleton } from "@corely/ui";
import type { EquipmentHistoryEntry, EquipmentTrackedField } from "@corely/contracts";
import type { AssetsClient } from "./assets-client";
import { formatCivilDate, formatInstant, type AssetsCopy } from "./assets-copy";

const fieldLabel = (t: AssetsCopy, field: EquipmentTrackedField) =>
  ({
    assetTag: t.assetTag,
    serialNumber: t.serialNumber,
    name: t.name,
    category: t.category,
    description: t.description,
    location: t.location,
    condition: t.condition,
    status: t.status,
    warrantyStartDate: t.warrantyStart,
    warrantyEndDate: t.warrantyEnd,
    warrantyNote: t.warrantyNote,
  })[field].replace(/ \([^)]*\)$/, "");

function valueLabel(
  t: AssetsCopy,
  field: EquipmentTrackedField,
  value: string | null,
  locale: string
) {
  if (value === null) {
    return t.empty_value;
  }
  if (field === "condition") {
    return t[`condition${value}` as keyof AssetsCopy] ?? value;
  }
  if (field === "status") {
    return t[`status${value}` as keyof AssetsCopy] ?? value;
  }
  return field.startsWith("warranty") && field.endsWith("Date")
    ? formatCivilDate(value, locale)
    : value;
}

/** Insert-only change history, newest first. Reloads whenever the record version changes. */
export function EquipmentHistory({
  t,
  client,
  equipmentId,
  version,
  locale,
  currentUserId,
}: {
  t: AssetsCopy;
  client: AssetsClient;
  equipmentId: string;
  version: number;
  locale: string;
  currentUserId?: string;
}) {
  const [items, setItems] = useState<EquipmentHistoryEntry[]>();
  const [failed, setFailed] = useState(false);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setFailed(false);
    void client
      .history(equipmentId, controller.signal)
      .then((result) => !controller.signal.aborted && setItems(result.items))
      .catch(() => !controller.signal.aborted && setFailed(true));
    return () => controller.abort();
  }, [client, equipmentId, version, revision]);

  return (
    <section aria-labelledby="equipment-history" className="space-y-3">
      <h2 id="equipment-history" className="text-lg font-semibold">
        {t.history}
      </h2>
      {failed ? (
        <div role="alert" className="space-y-2 text-sm">
          <p>{t.historyError}</p>
          <Button variant="outline" size="sm" onClick={() => setRevision((value) => value + 1)}>
            {t.retry}
          </Button>
        </div>
      ) : !items ? (
        <LoadingSkeleton variant="detail" label={t.loading} />
      ) : (
        <ol className="space-y-3">
          {items.map((entry) => (
            <li key={entry.version} className="rounded-lg border p-3 text-sm">
              <p className="font-medium">
                {t[`history${entry.kind}`]}
                <span className="font-normal text-muted-foreground">
                  {" · "}
                  {formatInstant(entry.at, locale)}
                  {" · "}
                  {entry.actorUserId === currentUserId ? t.you : t.anotherUser}
                </span>
              </p>
              {entry.kind === "UPDATED" && (
                <ul className="mt-1 space-y-1">
                  {entry.changes.map((change) => (
                    <li key={change.field} className="break-words">
                      {fieldLabel(t, change.field)}:{" "}
                      {valueLabel(t, change.field, change.from, locale)} →{" "}
                      {valueLabel(t, change.field, change.to, locale)}
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
