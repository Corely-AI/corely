import { useEffect, useRef, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { CheckCircle2 } from "lucide-react";
import { Badge, Button, LoadingSkeleton } from "@corely/ui";
import { PageHeader, PageLayout } from "@corely/web-shared/shared/crud";
import type { TrainingAssignmentView } from "@corely/contracts";
import {
  AssignmentStatusBadge,
  DueDate,
  progressText,
  recordMessage,
  staffName,
} from "./assignment-parts";
import type { LearningClient } from "./learning-client";
import {
  commandErrorKind,
  fill,
  formatInstant,
  learningCopy,
  statusOf,
  type LearningErrorKind,
} from "./learning-copy";
import { StepSummary, stepLabel } from "./path-steps";

const followUpText = {
  scheduled: "followUpScheduled",
  created: "followUpCreated",
  blocked: "followUpBlocked",
} as const;

/** One person's assigned training: what is done, by whom, and what is still open. */
export function AssignmentDetail({
  client,
  assignmentId,
  locale = "en",
}: {
  client: LearningClient;
  assignmentId: string;
  locale?: string;
}) {
  const t = learningCopy(locale);
  const from = (useLocation().state as { from?: string } | null)?.from;
  const [record, setRecord] = useState<TrainingAssignmentView>();
  const [loading, setLoading] = useState(true);
  const [revision, setRevision] = useState(0);
  const [loadError, setLoadError] = useState<"denied" | "notFound" | "error" | "">("");
  const [error, setError] = useState<LearningErrorKind | "">("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState(false);
  const [confirming, setConfirming] = useState<"confirm" | "withdraw" | "">("");
  const keys = useRef(new Map<string, string>());
  const load = useRef<AbortController>();

  useEffect(() => {
    const controller = new AbortController();
    load.current = controller;
    setLoading(true);
    setRecord(undefined);
    setBusy(false);
    setError("");
    setNotice(false);
    setConfirming("");
    setLoadError("");
    void client
      .assignment(assignmentId, controller.signal)
      .then((result) => !controller.signal.aborted && setRecord(result))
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
  }, [client, assignmentId, revision]);

  /** Runs at the loaded version; a retry reuses its key, and lost access clears the screen. */
  async function run(action: string, attested: { procedureVersion?: number | null } = {}) {
    if (!record) {
      return;
    }
    const body = { version: record.version, ...attested };
    const signature = `${action}:${JSON.stringify(body)}`;
    const key = keys.current.get(signature) ?? crypto.randomUUID();
    keys.current.set(signature, key);
    const signal = load.current?.signal;
    setBusy(true);
    setError("");
    setNotice(false);
    try {
      const updated = await client.assignmentCommand(record.id, action, body, key);
      if (signal?.aborted) {
        return;
      }
      keys.current.delete(signature);
      setRecord(updated);
      setNotice(true);
    } catch (failure: unknown) {
      if (signal?.aborted) {
        return;
      }
      const kind = commandErrorKind(failure);
      if (kind === "denied" || kind === "notFound") {
        setRecord(undefined);
        setLoadError(kind);
      }
      setError(kind);
    } finally {
      if (!signal?.aborted) {
        setConfirming("");
        setBusy(false);
      }
    }
  }

  if (loading) {
    return (
      <PageLayout>
        <LoadingSkeleton variant="detail" label={t.myLoading} />
      </PageLayout>
    );
  }
  const fallback = record && !record.mine ? "/learning/records" : "/learning/my";
  const fromOverview = Boolean(from?.startsWith("/learning/overview"));
  const backTo =
    from && (from === "/learning/records" || from === "/learning/my" || fromOverview)
      ? from
      : fallback;
  const back = {
    to: backTo,
    label: fromOverview
      ? t.backToOverview
      : backTo === "/learning/my"
        ? t.backToMine
        : t.backToRecords,
  };
  if (!record) {
    return (
      <PageLayout>
        <PageHeader title={t.myTitle} back={back} />
        <div role="alert" className="space-y-3">
          <p>{recordMessage(t, loadError || "error")}</p>
          {loadError === "error" && (
            <Button variant="outline" onClick={() => setRevision((value) => value + 1)}>
              {t.retry}
            </Button>
          )}
        </div>
      </PageLayout>
    );
  }

  const person = (name: string | null) => name ?? t.unknownPerson;
  const { access, followUp } = record;
  return (
    <PageLayout aria-busy={busy}>
      <PageHeader
        title={record.path.name}
        subtitle={staffName(t, record.staff)}
        back={back}
        actions={
          access.canConfirm || access.canWithdraw ? (
            <>
              {access.canConfirm && (
                <Button disabled={busy} onClick={() => setConfirming("confirm")}>
                  {t.confirmCompletion}
                </Button>
              )}
              {access.canWithdraw && (
                <Button variant="outline" disabled={busy} onClick={() => setConfirming("withdraw")}>
                  {t.withdraw}
                </Button>
              )}
            </>
          ) : null
        }
      />
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
        <AssignmentStatusBadge t={t} status={record.status} askedAgain={record.reattestationOpen} />
        <span>{progressText(t, record.progress)}</span>
        <span>
          {t.due}: <DueDate t={t} locale={locale} item={record} />
        </span>
      </div>
      <dl className="grid max-w-3xl gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
        <div>
          <dt className="text-muted-foreground">{t.assignedBy}</dt>
          <dd>{person(record.assignedBy.name)}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">{t.assignedOn}</dt>
          <dd>{formatInstant(record.assignedAt, locale)}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">{t.assignReviewer}</dt>
          <dd>{record.reviewer ? staffName(t, record.reviewer) : t.reviewerNone}</dd>
        </div>
      </dl>
      <div className="max-w-3xl space-y-1 text-sm">
        {record.reattestation && (
          <p>
            {fill(t.askedAgainNote, {
              date: formatInstant(record.reattestation.requestedAt, locale),
              name: person(record.reattestation.requestedBy.name),
            })}
            {record.reattestation.completedBefore &&
              ` ${fill(t.completedBeforeNote, {
                date: formatInstant(record.reattestation.completedBefore, locale),
              })}`}
          </p>
        )}
        {record.status === "awaitingConfirmation" && (
          <p>
            {record.reviewer?.staffId === record.staff.staffId ? t.awaitingOwnNote : t.awaitingNote}
          </p>
        )}
        {record.confirmation && (
          <p>
            {fill(t.confirmedBy, {
              date: formatInstant(record.confirmation.confirmedAt, locale),
              name: person(record.confirmation.confirmedBy.name),
            })}
          </p>
        )}
        {record.completedAt && (
          <p>{fill(t.completedOn, { date: formatInstant(record.completedAt, locale) })}</p>
        )}
        {record.withdrawnAt && (
          <p>{fill(t.withdrawnOn, { date: formatInstant(record.withdrawnAt, locale) })}</p>
        )}
        {record.path.status === "archived" && <p>{t.pathArchivedNote}</p>}
      </div>
      {confirming && (
        <div
          role="alertdialog"
          aria-label={confirming === "confirm" ? t.confirmCompletion : t.withdraw}
          className="max-w-3xl space-y-3 rounded-lg border p-4"
        >
          <p>{confirming === "confirm" ? t.confirmCompletionText : t.confirmWithdraw}</p>
          <div className="flex flex-wrap gap-2">
            <Button
              variant={confirming === "withdraw" ? "destructive" : "default"}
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
          <p>{recordMessage(t, error)}</p>
          {(error === "conflict" || error === "versionChanged") && (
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
      <section className="max-w-3xl space-y-3" aria-labelledby="assignment-steps">
        <h2 id="assignment-steps" className="text-lg font-semibold">
          {t.steps}
        </h2>
        <p className="text-sm text-muted-foreground">{t.recordsNote}</p>
        {access.canAttest && !record.mine && (
          <p className="text-sm">{fill(t.onBehalfNote, { name: staffName(t, record.staff) })}</p>
        )}
        <ol className="divide-y rounded-lg border">
          {record.steps.map(({ step, done, earlier }, index) => (
            <li key={step.id} className="flex flex-wrap gap-3 p-4">
              <span
                className="flex size-7 shrink-0 items-center justify-center rounded-full bg-muted text-sm font-medium"
                aria-hidden="true"
              >
                {index + 1}
              </span>
              <div className="min-w-0 flex-1 space-y-1">
                <StepSummary t={t} step={step} />
                {done && (
                  <p className="flex items-start gap-1 text-sm">
                    <CheckCircle2 className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                    <span>
                      {fill(t.doneBy, {
                        date: formatInstant(done.attestedAt, locale),
                        name: person(done.attestedBy.name),
                      })}
                      {done.procedureVersion !== null &&
                        ` · ${t.attestedVersion} ${done.procedureVersion}`}
                    </span>
                  </p>
                )}
                {done?.olderVersion && step.kind === "procedure" && (
                  <p className="flex flex-wrap items-center gap-2 text-sm">
                    <Badge variant="outline">{t.olderVersionBadge}</Badge>
                    {step.procedureVersion !== null &&
                      fill(t.olderVersionNote, { current: step.procedureVersion })}
                  </p>
                )}
                {earlier.map((entry) => (
                  <p key={entry.replacedAt} className="text-sm text-muted-foreground">
                    {fill(t.earlierDone, {
                      date: formatInstant(entry.attestedAt, locale),
                      name: person(entry.attestedBy.name),
                    })}
                    {entry.procedureVersion !== null &&
                      ` · ${t.attestedVersion} ${entry.procedureVersion}`}
                  </p>
                ))}
              </div>
              {!done && access.canAttest && (
                <Button
                  variant="outline"
                  disabled={busy}
                  aria-label={`${t.markDone}: ${stepLabel(t, step)}`}
                  onClick={() =>
                    void run(`steps/${encodeURIComponent(step.id)}/attest`, {
                      // The version on screen: the server refuses it once another is published.
                      procedureVersion: step.kind === "procedure" ? step.procedureVersion : null,
                    })
                  }
                >
                  {t.markDone}
                </Button>
              )}
            </li>
          ))}
        </ol>
      </section>
      {followUp.status !== "none" && (
        <section className="max-w-3xl space-y-1 text-sm" aria-labelledby="assignment-follow-up">
          <h2 id="assignment-follow-up" className="text-lg font-semibold">
            {t.followUpHeading}
          </h2>
          <p>{t[followUpText[followUp.status]]}</p>
          {followUp.taskId && (
            <Link
              className="underline underline-offset-4"
              to={`/tasks?task=${encodeURIComponent(followUp.taskId)}`}
            >
              {t.openTask}
            </Link>
          )}
        </section>
      )}
    </PageLayout>
  );
}
