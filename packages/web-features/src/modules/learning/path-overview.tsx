import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
  Button,
  Input,
  Label,
  LoadingSkeleton,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@corely/ui";
import { PageHeader, PageLayout } from "@corely/web-shared/shared/crud";
import type {
  ReattestationResult,
  TrainingChangedStep,
  TrainingOverviewPerson,
  TrainingPathOverview,
} from "@corely/contracts";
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
  formatDay,
  learningCopy,
  statusOf,
  type LearningCopy,
  type LearningErrorKind,
} from "./learning-copy";
import { ExportCsv, countsText, overviewPath } from "./overview-parts";

function People({
  t,
  locale,
  heading,
  people,
  from,
}: {
  t: LearningCopy;
  locale: string;
  heading: string;
  people: TrainingOverviewPerson[];
  from: string;
}) {
  const id = `overview-${heading.replace(/\W+/g, "-").toLowerCase()}`;
  return (
    <section className="space-y-2" aria-labelledby={id}>
      <h2 id={id} className="text-lg font-semibold">
        {heading} ({people.length})
      </h2>
      {people.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t.groupEmpty}</p>
      ) : (
        <div className="rounded-lg border">
          <Table aria-label={heading}>
            <TableHeader>
              <TableRow>
                {[t.person, t.status, t.progress, t.due, t.olderVersionBadge].map((label) => (
                  <TableHead key={label}>{label}</TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {people.map(({ assignment, olderVersionSteps }) => (
                <TableRow key={assignment.id}>
                  <TableCell className="font-medium">
                    <Link
                      className="underline-offset-4 hover:underline"
                      to={`/learning/assignments/${assignment.id}`}
                      state={{ from }}
                    >
                      {staffName(t, assignment.staff)}
                    </Link>
                  </TableCell>
                  <TableCell>
                    <AssignmentStatusBadge
                      t={t}
                      status={assignment.status}
                      askedAgain={assignment.reattestationOpen}
                    />
                  </TableCell>
                  <TableCell>{progressText(t, assignment.progress)}</TableCell>
                  <TableCell>
                    <DueDate t={t} locale={locale} item={assignment} />
                  </TableCell>
                  <TableCell>{olderVersionSteps > 0 ? olderVersionSteps : "–"}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </section>
  );
}

/**
 * One published path: who completed it, who is in progress and who is overdue, and which
 * procedures changed since people marked them as done. Asking for a step again is the training
 * owner's decision and is confirmed before it is sent.
 */
export function PathOverview({
  client,
  pathId,
  locale = "en",
}: {
  client: LearningClient;
  pathId: string;
  locale?: string;
}) {
  const t = learningCopy(locale);
  const [data, setData] = useState<TrainingPathOverview>();
  const [loading, setLoading] = useState(true);
  const [revision, setRevision] = useState(0);
  const [loadError, setLoadError] = useState<"denied" | "notFound" | "error" | "">("");
  const [asking, setAsking] = useState<TrainingChangedStep>();
  const [dueDate, setDueDate] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<LearningErrorKind | "">("");
  const [result, setResult] = useState<ReattestationResult>();
  const keys = useRef(new Map<string, string>());
  const load = useRef<AbortController>();

  useEffect(() => {
    const controller = new AbortController();
    load.current = controller;
    setLoading(true);
    setLoadError("");
    setAsking(undefined);
    setBusy(false);
    void client
      .pathOverview(pathId, controller.signal)
      .then((view) => !controller.signal.aborted && setData(view))
      .catch((failure: unknown) => {
        if (!controller.signal.aborted) {
          const status = statusOf(failure);
          setData(undefined);
          setLoadError(
            status === 404 ? "notFound" : [401, 403].includes(status) ? "denied" : "error"
          );
        }
      })
      .finally(() => !controller.signal.aborted && setLoading(false));
    return () => controller.abort();
  }, [client, pathId, revision]);

  /** A retry of the same request reuses its key, so nobody is asked twice. */
  async function ask(step: TrainingChangedStep) {
    const body = { procedureVersion: step.publishedVersion, dueDate: dueDate || null };
    const signature = JSON.stringify([step.stepId, body]);
    const key = keys.current.get(signature) ?? crypto.randomUUID();
    keys.current.set(signature, key);
    const signal = load.current?.signal;
    setBusy(true);
    setError("");
    setResult(undefined);
    try {
      const answer = await client.requestReattestation(pathId, step.stepId, body, key);
      if (signal?.aborted) {
        return;
      }
      keys.current.delete(signature);
      setResult(answer);
      setDueDate("");
      setRevision((value) => value + 1);
    } catch (failure: unknown) {
      if (signal?.aborted) {
        return;
      }
      const kind = commandErrorKind(failure);
      if (kind === "denied" || kind === "notFound") {
        setData(undefined);
        setLoadError(kind);
      }
      // "Cannot open the procedure" is about marking a step as done; here the list is stale.
      setError(kind === "stepUnavailableAttest" ? "conflict" : kind);
      setAsking(undefined);
      setBusy(false);
    }
  }

  const back = { to: overviewPath, label: t.backToOverview };
  if (loading && !data) {
    return (
      <PageLayout>
        <LoadingSkeleton variant="detail" label={t.overviewLoading} />
      </PageLayout>
    );
  }
  if (!data) {
    return (
      <PageLayout>
        <PageHeader title={t.overviewTitle} back={back} />
        <div role="alert" className="space-y-3">
          <p>
            {loadError === "denied"
              ? t.overviewDenied
              : loadError === "notFound"
                ? t.pathOverviewNotFound
                : t.overviewError}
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

  const from = `${overviewPath}/${data.path.id}`;
  return (
    <PageLayout aria-busy={busy || loading}>
      <PageHeader
        title={data.path.name}
        subtitle={t.pathOverviewIntro}
        back={back}
        actions={<ExportCsv t={t} client={client} pathId={data.path.id} asOf={data.asOf} />}
      />
      <p className="text-sm">{countsText(t, data.counts)}</p>
      <p className="text-sm text-muted-foreground">
        {fill(t.asOfDate, { date: formatDay(data.asOf, locale) })}. {t.recordsNote}
      </p>
      {result && !error && (
        <p role="status" className="text-sm">
          {fill(t.askAgainDone, result)}
          {result.remaining > 0 && ` ${fill(t.askAgainRemaining, result)}`}
        </p>
      )}
      {error && (
        <div role="alert" className="space-y-2 text-sm text-destructive">
          <p>{error === "versionChanged" ? t.versionChanged : recordMessage(t, error)}</p>
          {(error === "versionChanged" || error === "conflict") && (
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
      {data.changedSteps.length > 0 && (
        <section className="max-w-3xl space-y-3" aria-labelledby="overview-changed">
          <h2 id="overview-changed" className="text-lg font-semibold">
            {t.changedTitle}
          </h2>
          {data.access.canManage && (
            <p className="text-sm text-muted-foreground">{t.changedIntro}</p>
          )}
          <ul className="divide-y rounded-lg border">
            {data.changedSteps.map((step) => (
              <li key={step.stepId} className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center">
                <div className="min-w-0 flex-1 space-y-1">
                  <p className="break-words font-medium">{step.title}</p>
                  <p className="text-sm">
                    {fill(t.changedRow, {
                      count: step.olderCompletions,
                      version: step.publishedVersion,
                    })}
                  </p>
                </div>
                {data.access.canManage && (
                  <Button
                    variant="outline"
                    disabled={busy}
                    aria-label={`${t.askAgain}: ${step.title}`}
                    onClick={() => {
                      setError("");
                      setResult(undefined);
                      setAsking(step);
                    }}
                  >
                    {t.askAgain}
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
      {asking && (
        <div
          role="alertdialog"
          aria-label={`${t.askAgain}: ${asking.title}`}
          className="max-w-3xl space-y-3 rounded-lg border p-4"
        >
          <p className="break-words font-medium">{asking.title}</p>
          <p className="text-sm">{t.askAgainText}</p>
          <div className="grid max-w-xs gap-1">
            <Label htmlFor="ask-again-due">{t.assignDue}</Label>
            <Input
              id="ask-again-due"
              type="date"
              value={dueDate}
              disabled={busy}
              onChange={(event) => setDueDate(event.target.value)}
            />
            <p className="text-sm text-muted-foreground">{t.assignDueHint}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button disabled={busy} onClick={() => void ask(asking)}>
              {t.confirm}
            </Button>
            <Button variant="outline" disabled={busy} onClick={() => setAsking(undefined)}>
              {t.cancel}
            </Button>
          </div>
        </div>
      )}
      <People t={t} locale={locale} heading={t.overdue} people={data.overdue} from={from} />
      <People t={t} locale={locale} heading={t.stInProgress} people={data.inProgress} from={from} />
      <People t={t} locale={locale} heading={t.stCompleted} people={data.completed} from={from} />
      {data.formerStaffRecords > 0 && (
        <p className="text-sm text-muted-foreground">
          {fill(t.formerStaffNote, { count: data.formerStaffRecords })}{" "}
          <Link className="underline underline-offset-4" to="/learning/records">
            {t.recordsTitle}
          </Link>
        </p>
      )}
    </PageLayout>
  );
}
