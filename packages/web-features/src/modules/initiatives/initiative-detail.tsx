import { useEffect, useRef, useState } from "react";
import { Button, LoadingSkeleton } from "@corely/ui";
import { PageHeader, PageLayout } from "@corely/web-shared/shared/crud";
import type { InitiativeView } from "@corely/contracts";
import { applyEdits, noEdits, recordEdits, type InitiativeEdits } from "./initiative-edits";
import { InitiativeForm, initiativeFormValues } from "./initiative-form";
import { InitiativeHistory } from "./initiative-history";
import { InitiativeBadges } from "./initiative-list";
import { InitiativeMilestones } from "./initiative-milestones";
import { InitiativeProgressDraft } from "./initiative-progress-draft";
import type { InitiativesClient } from "./initiatives-client";
import {
  errorKind,
  formatCivilDate,
  formatInstant,
  initiativesCopy,
  personName,
  type InitiativesErrorKind,
} from "./initiatives-copy";

type LifecycleCommand = "complete" | "reopen" | "archive" | "restore";

export function InitiativeDetail({
  client,
  initiativeId,
  locale = "en",
  currentUserId,
  canDraft = false,
}: {
  client: InitiativesClient;
  initiativeId: string;
  locale?: string;
  currentUserId?: string;
  /** The workspace has the assistant. */
  canDraft?: boolean;
}) {
  const t = initiativesCopy(locale);
  const [initiative, setInitiative] = useState<InitiativeView>();
  const [revision, setRevision] = useState(0);
  const [loadError, setLoadError] = useState<InitiativesErrorKind | "">("");
  const [error, setError] = useState<InitiativesErrorKind | "">("");
  /** The loaded version is out of date; stays set until a reload succeeds. */
  const [outdated, setOutdated] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState(false);
  const [editing, setEditing] = useState<InitiativeEdits | null>(null);
  const [confirming, setConfirming] = useState<"complete" | "archive" | null>(null);
  const keys = useRef(new Map<string, string>());
  const load = useRef<AbortController>();

  useEffect(() => {
    const controller = new AbortController();
    load.current = controller;
    setLoadError("");
    void client
      .detail(initiativeId, controller.signal)
      .then((result) => !controller.signal.aborted && setInitiative(result))
      .catch((failure: unknown) => !controller.signal.aborted && setLoadError(errorKind(failure)));
    return () => load.current?.abort();
  }, [client, initiativeId, revision]);

  const loseAccess = (kind: "denied" | "notFound") => {
    setInitiative(undefined);
    setLoadError(kind);
  };

  /** Shows a newly read record. Edits stay, also while the initiative is completed or archived. */
  const showLatest = (latest: InitiativeView, message: InitiativesErrorKind | "") => {
    setInitiative(latest);
    setOutdated(false);
    if (!latest.access.canManage) {
      setEditing(null);
    }
    setError(message);
  };

  /**
   * A refused command does not say whether the record can still be read: a member may only have
   * lost the permission to change it. The record is cleared unless reading it again succeeds.
   */
  async function recheckAccess(kind: "denied" | "notFound") {
    const signal = load.current?.signal;
    if (kind === "notFound" || !signal) {
      loseAccess(kind);
      return;
    }
    try {
      const latest = await client.detail(initiativeId, signal);
      if (!signal.aborted) {
        showLatest(latest, "changeDenied");
      }
    } catch (failure: unknown) {
      if (!signal.aborted) {
        loseAccess(errorKind(failure) === "notFound" ? "notFound" : "denied");
      }
    }
  }

  /**
   * Runs one command at the loaded version. A retry of the same command and input reuses its
   * idempotency key. Edits are dropped only when they were saved.
   */
  async function run(method: "POST" | "PATCH", path: string, fields: object = {}) {
    if (!initiative) {
      return;
    }
    const payload = { version: initiative.version, ...fields };
    const signature = JSON.stringify([method, path, payload]);
    const key = keys.current.get(signature) ?? crypto.randomUUID();
    keys.current.set(signature, key);
    const signal = load.current?.signal;
    setBusy(true);
    setError("");
    setNotice(false);
    try {
      const updated = await client.command(method, `/${initiative.id}${path}`, payload, key);
      if (!signal?.aborted) {
        keys.current.delete(signature);
        setInitiative(updated);
        setOutdated(false);
        if (method === "PATCH") {
          setEditing(null);
        }
        setNotice(true);
      }
    } catch (failure: unknown) {
      if (!signal?.aborted) {
        const kind = errorKind(failure);
        if (kind === "denied" || kind === "notFound") {
          await recheckAccess(kind);
          return;
        }
        if (kind === "conflict" || kind === "closed") {
          setOutdated(true);
        }
        setError(kind);
      }
    } finally {
      if (!signal?.aborted) {
        setBusy(false);
        setConfirming(null);
      }
    }
  }
  const transition = (command: LifecycleCommand) => void run("POST", `/${command}`);

  /**
   * After a stale-version conflict: load the saved record. The user's edits stay on top of it, so
   * saving again does not undo what someone else changed.
   */
  async function reloadKeepingInput() {
    const controller = new AbortController();
    load.current?.abort();
    load.current = controller;
    setBusy(true);
    try {
      const latest = await client.detail(initiativeId, controller.signal);
      if (!controller.signal.aborted) {
        const closed = latest.archivedAt || latest.status === "COMPLETED";
        showLatest(latest, !latest.access.canManage ? "changeDenied" : closed ? "closed" : "");
      }
    } catch (failure: unknown) {
      if (!controller.signal.aborted) {
        const kind = errorKind(failure);
        if (kind === "denied" || kind === "notFound") {
          loseAccess(kind);
        }
        // The record is still out of date, so the reload stays on offer.
        setOutdated(true);
        setError("loadError");
      }
    } finally {
      if (!controller.signal.aborted) {
        setBusy(false);
      }
    }
  }

  if (!initiative) {
    return (
      <PageLayout>
        {loadError ? (
          <>
            <PageHeader title={t.title} back={{ to: "/initiatives", label: t.back }} />
            <div className="space-y-3" role="alert">
              <p>
                {loadError === "denied" || loadError === "notFound" ? t[loadError] : t.loadError}
              </p>
              {loadError !== "denied" && loadError !== "notFound" && (
                <Button variant="outline" onClick={() => setRevision((value) => value + 1)}>
                  {t.retry}
                </Button>
              )}
            </div>
          </>
        ) : (
          <LoadingSkeleton variant="detail" label={t.loading} withHeading />
        )}
      </PageLayout>
    );
  }

  const archived = !!initiative.archivedAt;
  const completed = initiative.status === "COMPLETED";
  // Edits made before someone closed the initiative wait until it is open again.
  const edits = archived || completed ? null : editing;
  const loaded = initiativeFormValues(initiative);
  const date = (value: string | null) => (value ? formatCivilDate(value, locale) : t.notSet);
  const facts: [string, string][] = [
    [t.owner, personName(t, initiative.owner)],
    [
      t.members,
      initiative.members.map((member) => personName(t, member)).join(", ") || t.noMembers,
    ],
    [t.startDate, date(initiative.startDate)],
    [t.targetDate, date(initiative.targetDate)],
  ];
  if (initiative.completedAt) {
    facts.push([t.completedOn, formatInstant(initiative.completedAt, locale)]);
  }

  return (
    <PageLayout aria-busy={busy}>
      <PageHeader
        title={initiative.name}
        subtitle={`${t.version} ${initiative.version}`}
        back={{ to: "/initiatives", label: t.back }}
        actions={
          initiative.access.canManage && !edits ? (
            archived ? (
              <Button variant="outline" disabled={busy} onClick={() => transition("restore")}>
                {t.restore}
              </Button>
            ) : (
              <>
                {completed ? (
                  <Button variant="outline" disabled={busy} onClick={() => transition("reopen")}>
                    {t.reopen}
                  </Button>
                ) : (
                  <>
                    <Button
                      disabled={busy}
                      onClick={() => {
                        setError("");
                        setNotice(false);
                        setConfirming(null);
                        setEditing(noEdits);
                      }}
                    >
                      {t.edit}
                    </Button>
                    <Button
                      variant="outline"
                      disabled={busy}
                      onClick={() => setConfirming("complete")}
                    >
                      {t.complete}
                    </Button>
                  </>
                )}
                <Button variant="outline" disabled={busy} onClick={() => setConfirming("archive")}>
                  {t.archive}
                </Button>
              </>
            )
          ) : null
        }
      />
      <InitiativeBadges t={t} initiative={initiative} />
      {confirming && (
        <div
          role="alertdialog"
          aria-label={t[confirming]}
          aria-describedby="initiative-confirm"
          className="max-w-3xl space-y-3 rounded-lg border p-4"
        >
          <p id="initiative-confirm">
            {confirming === "archive" ? t.confirmArchive : t.confirmComplete}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button disabled={busy} onClick={() => transition(confirming)}>
              {t.confirm}
            </Button>
            <Button variant="outline" disabled={busy} onClick={() => setConfirming(null)}>
              {t.cancel}
            </Button>
          </div>
        </div>
      )}
      {notice && (
        <p role="status" className="text-sm">
          {t.saved}
        </p>
      )}
      {error && !edits && (
        <div role="alert" className="space-y-2 text-sm text-destructive">
          <p>{t[error]}</p>
          {outdated && (
            <Button variant="outline" disabled={busy} onClick={() => void reloadKeepingInput()}>
              {t.reload}
            </Button>
          )}
        </div>
      )}
      {edits ? (
        <InitiativeForm
          t={t}
          client={client}
          values={applyEdits(loaded, edits)}
          onChange={(next) => setEditing(recordEdits(edits, loaded, next))}
          current={[initiative.owner, ...initiative.members]}
          busy={busy}
          error={error}
          submitLabel={t.save}
          onSubmit={(fields) => void run("PATCH", "", fields)}
          onCancel={() => {
            setEditing(null);
            setError("");
          }}
          onReload={outdated ? () => void reloadKeepingInput() : undefined}
        />
      ) : (
        <section aria-labelledby="initiative-details" className="max-w-3xl space-y-3">
          <h2 id="initiative-details" className="text-lg font-semibold">
            {t.details}
          </h2>
          <dl className="grid gap-x-6 gap-y-3 rounded-lg border p-4 sm:grid-cols-2">
            {facts.map(([label, value]) => (
              <div key={label} className="min-w-0">
                <dt className="text-xs text-muted-foreground">{label}</dt>
                <dd className="break-words">{value}</dd>
              </div>
            ))}
            {initiative.description && (
              <div className="min-w-0 sm:col-span-2">
                <dt className="text-xs text-muted-foreground">{t.description}</dt>
                <dd className="whitespace-pre-wrap break-words">{initiative.description}</dd>
              </div>
            )}
          </dl>
        </section>
      )}
      <div className="max-w-3xl space-y-6">
        <InitiativeMilestones
          t={t}
          client={client}
          initiative={initiative}
          locale={locale}
          onChange={setInitiative}
          onReload={reloadKeepingInput}
          onAccessLost={(kind) => void recheckAccess(kind)}
        />
        {canDraft && initiative.milestones.length > 0 && (
          <InitiativeProgressDraft
            t={t}
            client={client}
            initiativeId={initiative.id}
            locale={locale}
            onAccessLost={loseAccess}
          />
        )}
        <InitiativeHistory
          t={t}
          client={client}
          initiativeId={initiative.id}
          version={initiative.version}
          locale={locale}
          currentUserId={currentUserId}
        />
      </div>
    </PageLayout>
  );
}
