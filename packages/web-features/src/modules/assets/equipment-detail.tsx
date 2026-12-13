import { useEffect, useRef, useState } from "react";
import { Button, LoadingSkeleton } from "@corely/ui";
import { PageHeader, PageLayout } from "@corely/web-shared/shared/crud";
import type { CreateEquipment, EquipmentView } from "@corely/contracts";
import type { AssetsClient } from "./assets-client";
import {
  assetsCopy,
  commandErrorKind,
  formatCivilDate,
  statusOf,
  type AssetsErrorKind,
} from "./assets-copy";
import { PurchaseLink, ReturnChecklist } from "./equipment-assistance";
import { EquipmentCustody } from "./equipment-custody";
import { EquipmentDocuments } from "./equipment-documents";
import {
  EquipmentForm,
  afterEquipmentFieldEdit,
  equipmentFormValues,
  type EquipmentFormValues,
} from "./equipment-form";
import { EquipmentHistory } from "./equipment-history";
import { EquipmentBadges } from "./equipment-list";

export function EquipmentDetail({
  client,
  equipmentId,
  locale = "en",
  backHref = "/equipment",
  currentUserId,
}: {
  client: AssetsClient;
  equipmentId: string;
  locale?: string;
  backHref?: string;
  currentUserId?: string;
}) {
  const t = assetsCopy(locale);
  const [equipment, setEquipment] = useState<EquipmentView>();
  const [loading, setLoading] = useState(true);
  const [revision, setRevision] = useState(0);
  const [loadError, setLoadError] = useState<"denied" | "notFound" | "error" | "">("");
  const [error, setError] = useState<AssetsErrorKind | "">("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState(false);
  const [editing, setEditing] = useState<{
    baseline: EquipmentView;
    values: EquipmentFormValues;
  } | null>(null);
  const [confirmArchive, setConfirmArchive] = useState(false);
  const keys = useRef(new Map<string, string>());
  const load = useRef<AbortController>();

  useEffect(() => {
    const controller = new AbortController();
    load.current = controller;
    setLoading(true);
    setEquipment(undefined);
    setEditing(null);
    setBusy(false);
    setError("");
    setNotice(false);
    setConfirmArchive(false);
    setLoadError("");
    void client
      .detail(equipmentId, controller.signal)
      .then((result) => !controller.signal.aborted && setEquipment(result))
      .catch((failure: unknown) => {
        if (!controller.signal.aborted) {
          setEquipment(undefined);
          const status = statusOf(failure);
          setLoadError(
            status === 404 ? "notFound" : [401, 403].includes(status) ? "denied" : "error"
          );
        }
      })
      .finally(() => !controller.signal.aborted && setLoading(false));
    return () => load.current?.abort();
  }, [client, equipmentId, revision]);

  function showCommandError(failure: unknown) {
    const kind = commandErrorKind(failure);
    if (kind === "denied" || kind === "notFound") {
      setEquipment(undefined);
      setEditing(null);
      setLoadError(kind);
    }
    setError(kind);
  }

  /**
   * Runs one command at the supplied or loaded version. A retry of the same command and input reuses its
   * idempotency key; losing access clears the record from the screen.
   */
  async function run(
    name: string,
    method: "POST" | "PATCH" | "DELETE",
    path: string,
    body: (version: number) => unknown,
    expectedVersion = equipment?.version
  ): Promise<boolean> {
    if (!equipment || expectedVersion === undefined) {
      return false;
    }
    const payload = body(expectedVersion);
    const signature = JSON.stringify([name, expectedVersion, method === "POST" ? name : payload]);
    const key = keys.current.get(signature) ?? crypto.randomUUID();
    keys.current.set(signature, key);
    const signal = load.current?.signal;
    setBusy(true);
    setError("");
    setNotice(false);
    try {
      const updated = await client.command(method, `/${equipment.id}${path}`, payload, key);
      if (signal?.aborted) {
        return false;
      }
      keys.current.delete(signature);
      setEquipment(updated);
      setNotice(true);
      return true;
    } catch (failure: unknown) {
      if (signal?.aborted) {
        return false;
      }
      showCommandError(failure);
      return false;
    } finally {
      if (!signal?.aborted) {
        setBusy(false);
      }
    }
  }

  /** After a stale-version conflict, reapply local edits to the newly loaded record. */
  async function reloadKeepingInput() {
    const controller = new AbortController();
    load.current?.abort();
    load.current = controller;
    setBusy(true);
    try {
      const latest = await client.detail(equipmentId, controller.signal);
      if (!controller.signal.aborted) {
        setEditing((draft) => {
          if (!draft || !latest.access.canManage || latest.archivedAt) {
            return null;
          }
          const previous = equipmentFormValues(draft.baseline);
          const editedFields = Object.entries(draft.values).filter(
            ([field, value]) => value !== previous[field as keyof EquipmentFormValues]
          );
          return {
            baseline: latest,
            values: { ...equipmentFormValues(latest), ...Object.fromEntries(editedFields) },
          };
        });
        setEquipment(latest);
        setError("");
      }
    } catch (failure: unknown) {
      if (!controller.signal.aborted) {
        showCommandError(failure);
      }
    } finally {
      if (!controller.signal.aborted) {
        setBusy(false);
      }
    }
  }

  if (loading && !equipment) {
    return (
      <PageLayout>
        <LoadingSkeleton variant="detail" label={t.loading} withHeading />
      </PageLayout>
    );
  }
  if (!equipment) {
    return (
      <PageLayout>
        <PageHeader title={t.title} back={{ to: backHref, label: t.back }} />
        <div className="space-y-3" role="alert">
          <p>
            {loadError === "denied" ? t.denied : loadError === "notFound" ? t.notFound : t.error}
          </p>
          {loadError === "error" && (
            <Button variant="outline" onClick={() => setRevision((value) => value + 1)}>
              {t.retry}
            </Button>
          )}
        </div>
      </PageLayout>
    );
  }

  const archived = !!equipment.archivedAt;
  const canManage = equipment.access.canManage;
  const save = async (fields: Required<CreateEquipment>) => {
    if (
      editing &&
      (await run(
        "update",
        "PATCH",
        "",
        (version) => ({ version, ...fields }),
        editing.baseline.version
      ))
    ) {
      setEditing(null);
    }
  };
  const facts: [string, string][] = [
    [t.assetTag, equipment.assetTag],
    [t.serialNumber.replace(/ \([^)]*\)$/, ""), equipment.serialNumber ?? t.notRecorded],
    [t.category.replace(/ \([^)]*\)$/, ""), equipment.category ?? t.notRecorded],
    [t.location.replace(/ \([^)]*\)$/, ""), equipment.location ?? t.notRecorded],
    [t.condition, t[`condition${equipment.condition}`]],
    [t.custodyTitle, equipment.held ? t.custodyHeld : t.custodyNone],
    [
      t.warranty,
      equipment.warrantyStartDate || equipment.warrantyEndDate
        ? [
            equipment.warrantyStartDate &&
              `${t.warrantyFrom} ${formatCivilDate(equipment.warrantyStartDate, locale)}`,
            equipment.warrantyEndDate &&
              `${t.warrantyUntil} ${formatCivilDate(equipment.warrantyEndDate, locale)}`,
          ]
            .filter(Boolean)
            .join(" ")
        : t.warrantyNone,
    ],
    ...(equipment.warrantyNote
      ? ([[t.warrantyNote.replace(/ \([^)]*\)$/, ""), equipment.warrantyNote]] as [
          string,
          string,
        ][])
      : []),
    ...(equipment.description
      ? ([[t.description.replace(/ \([^)]*\)$/, ""), equipment.description]] as [string, string][])
      : []),
  ];

  return (
    <PageLayout aria-busy={busy}>
      <PageHeader
        title={equipment.name}
        subtitle={`${equipment.assetTag} · ${t.version} ${equipment.version}`}
        back={{ to: backHref, label: t.back }}
        actions={
          canManage && !editing ? (
            <>
              {!archived && (
                <Button
                  disabled={busy}
                  onClick={() => {
                    setError("");
                    setNotice(false);
                    setEditing({ baseline: equipment, values: equipmentFormValues(equipment) });
                  }}
                >
                  {t.edit}
                </Button>
              )}
              {archived ? (
                <Button
                  variant="outline"
                  disabled={busy}
                  onClick={() =>
                    void run("restore", "POST", "/restore", (version) => ({ version }))
                  }
                >
                  {t.restore}
                </Button>
              ) : (
                <Button variant="outline" disabled={busy} onClick={() => setConfirmArchive(true)}>
                  {t.archive}
                </Button>
              )}
            </>
          ) : null
        }
      />
      <EquipmentBadges t={t} equipment={equipment} />
      {confirmArchive && (
        <div role="alertdialog" aria-label={t.archive} className="space-y-3 rounded-lg border p-4">
          <p>{t.confirmArchive}</p>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="destructive"
              disabled={busy}
              onClick={() =>
                void run("archive", "POST", "/archive", (version) => ({ version })).then(() =>
                  setConfirmArchive(false)
                )
              }
            >
              {t.confirm}
            </Button>
            <Button variant="outline" disabled={busy} onClick={() => setConfirmArchive(false)}>
              {t.cancel}
            </Button>
          </div>
        </div>
      )}
      {notice && !error && (
        <p role="status" className="text-sm">
          {t.saved}
        </p>
      )}
      {error && !editing && (
        <div role="alert" className="space-y-2 text-sm text-destructive">
          <p>{t[error]}</p>
          {error === "conflict" && (
            <Button variant="outline" disabled={busy} onClick={() => void reloadKeepingInput()}>
              {t.reload}
            </Button>
          )}
        </div>
      )}
      {editing ? (
        <EquipmentForm
          t={t}
          values={editing.values}
          onChange={(values) => {
            setError((current) => afterEquipmentFieldEdit(current, editing.values, values));
            setEditing({ ...editing, values });
          }}
          busy={busy}
          error={error}
          submitLabel={t.save}
          onSubmit={(fields) => void save(fields)}
          onCancel={() => {
            setEditing(null);
            setError("");
          }}
          onReload={() => void reloadKeepingInput()}
        />
      ) : (
        <section aria-labelledby="equipment-details" className="max-w-3xl space-y-3">
          <h2 id="equipment-details" className="text-lg font-semibold">
            {t.details}
          </h2>
          <dl className="grid gap-x-6 gap-y-3 rounded-lg border p-4 sm:grid-cols-2">
            {facts.map(([label, value]) => (
              <div key={label} className="min-w-0">
                <dt className="text-xs text-muted-foreground">{label}</dt>
                <dd className="break-words">{value}</dd>
              </div>
            ))}
          </dl>
        </section>
      )}
      <div className="max-w-3xl space-y-6">
        {equipment.access.canReadCustody && (
          <EquipmentCustody
            t={t}
            client={client}
            equipment={equipment}
            locale={locale}
            onChanged={() => setRevision((value) => value + 1)}
          />
        )}
        {equipment.access.canReadCustody && equipment.held && (
          <ReturnChecklist t={t} client={client} equipmentId={equipment.id} locale={locale} />
        )}
        <PurchaseLink
          t={t}
          client={client}
          equipmentId={equipment.id}
          locale={locale}
          canManage={canManage && !archived}
        />
        <EquipmentDocuments
          t={t}
          client={client}
          equipment={equipment}
          locale={locale}
          canManage={canManage && !archived}
          busy={busy}
          run={run}
        />
        <EquipmentHistory
          t={t}
          client={client}
          equipmentId={equipment.id}
          version={equipment.version}
          locale={locale}
          currentUserId={currentUserId}
        />
      </div>
    </PageLayout>
  );
}
