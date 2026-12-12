import { useEffect, useRef, useState } from "react";
import { Button, LoadingSkeleton } from "@corely/ui";
import { PageHeader, PageLayout } from "@corely/web-shared/shared/crud";
import type { CustodyAssignmentView, MyCustody } from "@corely/contracts";
import type { AssetsClient } from "./assets-client";
import {
  assetsCopy,
  commandErrorKind,
  formatCivilDate,
  formatInstant,
  statusOf,
} from "./assets-copy";

/** Items handed over to the signed-in person, with their own confirmation of receipt. */
export function MyEquipment({ client, locale = "en" }: { client: AssetsClient; locale?: string }) {
  const t = assetsCopy(locale);
  const [data, setData] = useState<MyCustody>();
  const [loading, setLoading] = useState(true);
  const [revision, setRevision] = useState(0);
  const [loadError, setLoadError] = useState<"denied" | "error" | "">("");
  const [busy, setBusy] = useState("");
  const [failed, setFailed] = useState("");
  const keys = useRef(new Map<string, string>());

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setLoadError("");
    void client
      .myCustody(controller.signal)
      .then((result) => !controller.signal.aborted && setData(result))
      .catch((error: unknown) => {
        if (!controller.signal.aborted) {
          setData(undefined);
          setLoadError([401, 403].includes(statusOf(error)) ? "denied" : "error");
        }
      })
      .finally(() => !controller.signal.aborted && setLoading(false));
    return () => controller.abort();
  }, [client, revision]);

  async function acknowledge(view: CustodyAssignmentView) {
    const signature = `${view.id}:${view.version}`;
    const key = keys.current.get(signature) ?? crypto.randomUUID();
    keys.current.set(signature, key);
    setBusy(view.id);
    setFailed("");
    try {
      setData(await client.acknowledge(view.equipment.id, view.id, view.version, key));
      keys.current.delete(signature);
    } catch (error: unknown) {
      const kind = commandErrorKind(error);
      if (kind === "denied") {
        setData(undefined);
        setLoadError("denied");
      } else if (kind === "conflict" || kind === "notFound") {
        // The handover changed meanwhile: show what is recorded now.
        setRevision((value) => value + 1);
      } else {
        setFailed(view.id);
      }
    } finally {
      setBusy("");
    }
  }

  return (
    <PageLayout>
      <PageHeader title={t.mineTitle} subtitle={t.mineIntro} />
      {loading && !data ? (
        <LoadingSkeleton variant="list" label={t.loading} />
      ) : loadError ? (
        <div role="alert" className="space-y-3">
          <p>{loadError === "denied" ? t.mineDenied : t.custodyLoadError}</p>
          {loadError === "error" && (
            <Button variant="outline" onClick={() => setRevision((value) => value + 1)}>
              {t.retry}
            </Button>
          )}
        </div>
      ) : !data?.staffLinked ? (
        <p>{t.mineNoStaff}</p>
      ) : data.items.length === 0 ? (
        <p>{t.mineEmpty}</p>
      ) : (
        <ul className="max-w-3xl space-y-3">
          {data.items.map((view) => (
            <li key={view.id} className="space-y-3 rounded-lg border p-4">
              <div>
                <h2 className="font-semibold">{view.equipment.name}</h2>
                <p className="text-sm text-muted-foreground">{view.equipment.assetTag}</p>
              </div>
              <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
                <div>
                  <dt className="text-xs text-muted-foreground">{t.custodySince}</dt>
                  <dd>{formatInstant(view.assignedAt, locale)}</dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">{t.custodyConditionOut}</dt>
                  <dd>{t[`condition${view.conditionAtHandover}`]}</dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">{t.custodyExpectedReturn}</dt>
                  <dd>
                    {view.expectedReturnDate
                      ? formatCivilDate(view.expectedReturnDate, locale)
                      : t.custodyNotSet}
                  </dd>
                </div>
              </dl>
              {view.acknowledgedAt ? (
                <p role="status" className="text-sm">
                  {t.mineAcknowledged} {formatInstant(view.acknowledgedAt, locale)}
                </p>
              ) : (
                <Button disabled={busy !== ""} onClick={() => void acknowledge(view)}>
                  {t.mineAcknowledge}
                </Button>
              )}
              {failed === view.id && (
                <p role="alert" className="text-sm text-destructive">
                  {t.failed}
                </p>
              )}
            </li>
          ))}
        </ul>
      )}
    </PageLayout>
  );
}
