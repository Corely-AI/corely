import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Button, LoadingSkeleton } from "@corely/ui";
import { PageHeader, PageLayout } from "@corely/web-shared/shared/crud";
import type { TrainingPathView } from "@corely/contracts";
import type { LearningClient } from "./learning-client";
import {
  commandErrorKind,
  formatInstant,
  learningCopy,
  statusOf,
  type LearningErrorKind,
} from "./learning-copy";
import { PathStatusBadge } from "./path-list";
import { PathReviewer } from "./path-reviewer";
import { StepSummary } from "./path-steps";

/** One training path: its steps as this reader may see them, and the owner's approval actions. */
export function PathDetail({
  client,
  pathId,
  locale = "en",
  basePath = "/learning/paths",
}: {
  client: LearningClient;
  pathId: string;
  locale?: string;
  basePath?: string;
}) {
  const t = learningCopy(locale);
  const [path, setPath] = useState<TrainingPathView>();
  const [loading, setLoading] = useState(true);
  const [revision, setRevision] = useState(0);
  const [loadError, setLoadError] = useState<"denied" | "notFound" | "error" | "">("");
  const [error, setError] = useState<LearningErrorKind | "">("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState(false);
  const [confirming, setConfirming] = useState<"publish" | "archive" | "">("");
  const keys = useRef(new Map<string, string>());
  const load = useRef<AbortController>();

  useEffect(() => {
    const controller = new AbortController();
    load.current = controller;
    setLoading(true);
    setPath(undefined);
    setBusy(false);
    setError("");
    setNotice(false);
    setConfirming("");
    setLoadError("");
    void client
      .path(pathId, controller.signal)
      .then((result) => !controller.signal.aborted && setPath(result))
      .catch((failure: unknown) => {
        if (!controller.signal.aborted) {
          const status = statusOf(failure);
          setLoadError(
            status === 404 ? "notFound" : [401, 403].includes(status) ? "denied" : "error"
          );
        }
      })
      .finally(() => !controller.signal.aborted && setLoading(false));
    return () => controller.abort();
  }, [client, pathId, revision]);

  /**
   * Publishes or archives at the loaded version. A retry reuses its idempotency key; losing
   * access clears the path from the screen.
   */
  async function run(command: "publish" | "archive") {
    if (!path) {
      return;
    }
    const signature = `${command}:${path.version}`;
    const key = keys.current.get(signature) ?? crypto.randomUUID();
    keys.current.set(signature, key);
    const signal = load.current?.signal;
    setBusy(true);
    setError("");
    setNotice(false);
    try {
      const updated = await client.pathCommand(
        "POST",
        `/${encodeURIComponent(path.id)}/${command}`,
        { version: path.version },
        key
      );
      if (signal?.aborted) {
        return;
      }
      keys.current.delete(signature);
      setPath(updated);
      setNotice(true);
      setConfirming("");
    } catch (failure: unknown) {
      if (signal?.aborted) {
        return;
      }
      const kind = commandErrorKind(failure);
      if (kind === "denied" || kind === "notFound") {
        setPath(undefined);
        setLoadError(kind);
      }
      setError(kind);
      setConfirming("");
    } finally {
      if (!signal?.aborted) {
        setBusy(false);
      }
    }
  }

  if (loading) {
    return (
      <PageLayout>
        <LoadingSkeleton variant="detail" label={t.loading} />
      </PageLayout>
    );
  }
  if (!path) {
    return (
      <PageLayout>
        <PageHeader title={t.title} back={{ to: basePath, label: t.back }} />
        <div role="alert" className="space-y-3">
          <p>{t[loadError || "error"]}</p>
          {loadError === "error" && (
            <Button variant="outline" onClick={() => setRevision((value) => value + 1)}>
              {t.retry}
            </Button>
          )}
        </div>
      </PageLayout>
    );
  }

  const editable = path.access.canManage && path.status !== "archived";
  const assignable = path.access.canAssign && path.status === "published";
  return (
    <PageLayout aria-busy={busy}>
      <PageHeader
        title={path.name}
        subtitle={`${t.owner}: ${path.ownerName ?? t.ownerUnknown} · ${t.version} ${path.version}`}
        back={{ to: basePath, label: t.back }}
        actions={
          editable || assignable ? (
            <>
              {assignable && (
                <Button asChild>
                  <Link to={`/learning/records/assign?pathId=${encodeURIComponent(path.id)}`}>
                    {t.assignAction}
                  </Link>
                </Button>
              )}
              {editable && (
                <>
                  <Button asChild variant="outline">
                    <Link to={`${basePath}/${path.id}/edit`}>{t.edit}</Link>
                  </Button>
                  {path.status === "draft" && (
                    <Button disabled={busy} onClick={() => setConfirming("publish")}>
                      {t.publish}
                    </Button>
                  )}
                  <Button
                    variant="outline"
                    disabled={busy}
                    onClick={() => setConfirming("archive")}
                  >
                    {t.archive}
                  </Button>
                </>
              )}
            </>
          ) : null
        }
      />
      <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
        <PathStatusBadge t={t} status={path.status} />
        <span>
          {t.updated}: {formatInstant(path.updatedAt, locale)}
        </span>
      </div>
      {confirming && (
        <div
          role="alertdialog"
          aria-label={t[confirming]}
          className="max-w-3xl space-y-3 rounded-lg border p-4"
        >
          <p>{confirming === "publish" ? t.confirmPublish : t.confirmArchive}</p>
          <div className="flex flex-wrap gap-2">
            <Button
              variant={confirming === "archive" ? "destructive" : "default"}
              disabled={busy}
              onClick={() => void run(confirming)}
            >
              {t.confirm}
            </Button>
            <Button variant="outline" disabled={busy} onClick={() => setConfirming("")}>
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
      {error && (
        <div role="alert" className="space-y-2 text-sm text-destructive">
          <p>{t[error]}</p>
          {error === "conflict" && (
            <Button
              variant="outline"
              disabled={busy}
              onClick={() => setRevision((value) => value + 1)}
            >
              {t.reload}
            </Button>
          )}
        </div>
      )}
      {path.description && (
        <section className="max-w-3xl space-y-1" aria-labelledby="path-description">
          <h2 id="path-description" className="text-sm font-medium text-muted-foreground">
            {t.descriptionHeading}
          </h2>
          <p className="whitespace-pre-wrap break-words">{path.description}</p>
        </section>
      )}
      <section className="max-w-3xl space-y-3" aria-labelledby="path-steps">
        <h2 id="path-steps" className="text-lg font-semibold">
          {t.steps}
        </h2>
        <p className="text-sm text-muted-foreground">{t.contentNote}</p>
        {path.steps.length === 0 ? (
          <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">
            {t.noSteps}
          </p>
        ) : (
          <ol className="divide-y rounded-lg border">
            {path.steps.map((step, index) => (
              <li key={step.id} className="flex gap-3 p-4">
                <span
                  className="flex size-7 shrink-0 items-center justify-center rounded-full bg-muted text-sm font-medium"
                  aria-hidden="true"
                >
                  {index + 1}
                </span>
                <StepSummary t={t} step={step} />
              </li>
            ))}
          </ol>
        )}
      </section>
      <PathReviewer
        client={client}
        t={t}
        path={path}
        onChanged={(updated) => {
          setPath(updated);
          setError("");
        }}
        onLostAccess={(kind) => {
          setPath(undefined);
          setLoadError(kind);
        }}
      />
    </PageLayout>
  );
}
