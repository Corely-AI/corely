import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { Button, Input, Label } from "@corely/ui";
import type { PurchaseReference, ReturnChecklist as ReturnChecklistData } from "@corely/contracts";
import type { AssetsClient } from "./assets-client";
import {
  commandErrorKind,
  formatCivilDate,
  formatInstant,
  statusOf,
  type AssetsCopy,
  type AssetsErrorKind,
} from "./assets-copy";

function stepText(
  t: AssetsCopy,
  step: ReturnChecklistData["steps"][number]
): [title: string, detail?: string] {
  switch (step.code) {
    case "CHECK_IDENTIFIERS":
      return [
        t.checklistIdentifiers,
        [step.assetTag, step.serialNumber].filter(Boolean).join(" · "),
      ];
    case "COMPARE_CONDITION":
      return [t.checklistCondition, t[`condition${step.conditionAtHandover}`]];
    case "CHECK_HANDOVER_NOTE":
      return [t.checklistNote, step.note];
    case "ARRANGE_WITH_DEPARTED":
      return [t.checklistDeparted];
    case "RECORD_RETURN":
      return [t.checklistRecord];
  }
}

/** Steps for taking an item back. Prepared on request from current records; records nothing. */
export function ReturnChecklist({
  t,
  client,
  equipmentId,
  locale,
}: {
  t: AssetsCopy;
  client: AssetsClient;
  equipmentId: string;
  locale: string;
}) {
  const [data, setData] = useState<ReturnChecklistData>();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  async function prepare() {
    setBusy(true);
    setFailed(false);
    try {
      setData(await client.returnChecklist(equipmentId));
    } catch {
      setData(undefined);
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby="return-checklist" className="space-y-3">
      <h2 id="return-checklist" className="text-lg font-semibold">
        {t.checklistTitle}
      </h2>
      <p className="text-sm text-muted-foreground">{t.checklistIntro}</p>
      {failed && (
        <p role="alert" className="text-sm text-destructive">
          {t.checklistError}
        </p>
      )}
      {data && (
        <div className="space-y-3 rounded-lg border p-4">
          <ol className="list-decimal space-y-2 pl-5">
            {data.steps.map((step) => {
              const [title, detail] = stepText(t, step);
              return (
                <li key={step.code}>
                  {title}
                  {detail && (
                    <span className="block break-words text-sm text-muted-foreground">
                      {detail}
                    </span>
                  )}
                </li>
              );
            })}
          </ol>
          <p className="text-xs text-muted-foreground">
            {t.checklistPrepared} {formatInstant(data.preparedAt, locale)}
          </p>
        </div>
      )}
      <Button variant="outline" disabled={busy} onClick={() => void prepare()}>
        {data || failed ? t.checklistRefresh : t.checklistPrepare}
      </Button>
    </section>
  );
}

/** Optional link to a bill in Purchasing. Shows a number and date only to people who may open it. */
export function PurchaseLink({
  t,
  client,
  equipmentId,
  locale,
  canManage,
}: {
  t: AssetsCopy;
  client: AssetsClient;
  equipmentId: string;
  locale: string;
  canManage: boolean;
}) {
  const [data, setData] = useState<PurchaseReference>();
  const [loadError, setLoadError] = useState(false);
  const [revision, setRevision] = useState(0);
  const [billId, setBillId] = useState("");
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<AssetsErrorKind | "">("");
  const keys = useRef(new Map<string, string>());

  useEffect(() => {
    const controller = new AbortController();
    setLoadError(false);
    void client
      .purchaseReference(equipmentId, controller.signal)
      .then((result) => !controller.signal.aborted && setData(result))
      .catch(() => {
        if (!controller.signal.aborted) {
          setData(undefined);
          setLoadError(true);
        }
      });
    return () => controller.abort();
  }, [client, equipmentId, revision]);

  async function save(vendorBillId: string | null) {
    if (!data) {
      return;
    }
    const body = { version: data.version, vendorBillId };
    const signature = JSON.stringify(body);
    const key = keys.current.get(signature) ?? crypto.randomUUID();
    keys.current.set(signature, key);
    setBusy(true);
    setError("");
    try {
      setData(await client.setPurchaseReference(equipmentId, body, key));
      keys.current.delete(signature);
      setEditing(false);
      setBillId("");
    } catch (failure: unknown) {
      setError(commandErrorKind(failure));
      if ([401, 403, 404].includes(statusOf(failure))) {
        setData(undefined);
        setLoadError(true);
      }
    } finally {
      setBusy(false);
    }
  }
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (billId.trim()) {
      void save(billId.trim());
    }
  };

  return (
    <section aria-labelledby="purchase-link" className="space-y-3">
      <h2 id="purchase-link" className="text-lg font-semibold">
        {t.purchaseTitle}
      </h2>
      {loadError ? (
        <div role="alert" className="space-y-2 text-sm">
          <p>{t.purchaseError}</p>
          <Button variant="outline" onClick={() => setRevision((value) => value + 1)}>
            {t.retry}
          </Button>
        </div>
      ) : !data ? (
        <p className="text-sm text-muted-foreground">{t.loading}</p>
      ) : (
        <>
          <p className="text-sm">
            {data.status === "available" ? (
              <>
                <Link
                  className="underline underline-offset-4"
                  to={`/purchasing/vendor-bills/${encodeURIComponent(data.vendorBillId)}`}
                >
                  {t.purchaseBill} {data.billNumber ?? t.notRecorded}
                </Link>
                {data.billDate && ` · ${formatCivilDate(data.billDate, locale)}`}
              </>
            ) : data.status === "unavailable" ? (
              t.purchaseUnavailable
            ) : (
              t.purchaseNone
            )}
          </p>
          {canManage && !editing && (
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" disabled={busy} onClick={() => setEditing(true)}>
                {data.status === "none" ? t.purchaseAdd : t.purchaseChange}
              </Button>
              {data.status !== "none" && (
                <Button variant="outline" disabled={busy} onClick={() => void save(null)}>
                  {t.purchaseRemove}
                </Button>
              )}
            </div>
          )}
          {editing && (
            <form
              aria-label={t.purchaseTitle}
              className="grid max-w-xl gap-2 rounded-lg border p-4"
              onSubmit={submit}
            >
              <Label htmlFor="purchase-bill">{t.purchaseBillId}</Label>
              <Input
                id="purchase-bill"
                value={billId}
                maxLength={160}
                aria-describedby="purchase-hint"
                onChange={(event) => setBillId(event.target.value)}
                required
              />
              <p id="purchase-hint" className="text-xs text-muted-foreground">
                {t.purchaseHint}
              </p>
              <div className="flex flex-wrap gap-2">
                <Button type="submit" disabled={busy}>
                  {t.custodySave}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={busy}
                  onClick={() => {
                    setEditing(false);
                    setError("");
                  }}
                >
                  {t.cancel}
                </Button>
              </div>
            </form>
          )}
          {error && (
            <div role="alert" className="space-y-2 text-sm text-destructive">
              <p>{t[error]}</p>
              {error === "conflict" && (
                <Button
                  variant="outline"
                  onClick={() => {
                    setError("");
                    setRevision((value) => value + 1);
                  }}
                >
                  {t.reload}
                </Button>
              )}
            </div>
          )}
        </>
      )}
    </section>
  );
}
