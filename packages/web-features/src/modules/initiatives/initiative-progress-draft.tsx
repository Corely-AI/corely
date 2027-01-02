import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Button, LoadingSkeleton } from "@corely/ui";
import type {
  InitiativeProgressDraft as Draft,
  InitiativeProgressEntry as Entry,
  InitiativeProgressSummary as Summary,
} from "@corely/contracts";
import type { InitiativesClient } from "./initiatives-client";
import {
  countsText,
  errorKind,
  formatCivilDate,
  formatInstant,
  type InitiativesCopy,
} from "./initiatives-copy";

/** What the summary says about one cited milestone or task, after its name. */
function entryText(t: InitiativesCopy, entry: Entry, locale: string, timezone: string) {
  if (entry.kind === "task") {
    return [
      entry.overdue ? t.overdue : t.taskStatus[entry.status],
      entry.dueAt && `${t.due}: ${formatInstant(entry.dueAt, locale, timezone)}`,
    ]
      .filter(Boolean)
      .join(" · ");
  }
  return [
    entry.reachedAt ? t.reached : entry.late ? t.late : t.openState,
    entry.targetDate && `${t.targetDate}: ${formatCivilDate(entry.targetDate, locale)}`,
    entry.tasks && `${t.tasks}: ${countsText(t, entry.tasks)}`,
  ]
    .filter(Boolean)
    .join(" · ");
}

/** Lines about the whole initiative, including what the summary leaves out. */
function overview(t: InitiativesCopy, draft: Summary, locale: string) {
  return {
    totals: [
      t.milestonesReached
        .replace("{reached}", String(draft.reached))
        .replace("{total}", String(draft.milestones)),
      draft.tasks && `${t.tasks}: ${countsText(t, draft.tasks)}`,
    ]
      .filter(Boolean)
      .join(" · "),
    omitted: !draft.tasks
      ? t.draftWithoutTasks
      : draft.hidden > 0
        ? t.draftHidden.replace("{count}", String(draft.hidden))
        : "",
    asOf: t.asOf.replace("{time}", formatInstant(draft.checkedAt, locale, draft.timezone)),
  };
}

const entryName = (entry: Entry) => (entry.kind === "task" ? entry.title : entry.name);
const kindLabel = (t: InitiativesCopy, entry: Entry) =>
  entry.kind === "task" ? t.taskTitle : t.milestone;

/** The plain text a person copies, with the same facts and limits as on screen. */
function draftText(t: InitiativesCopy, draft: Summary, locale: string) {
  const { totals, omitted, asOf } = overview(t, draft, locale);
  return [
    totals,
    ...draft.entries.map(
      (entry) =>
        `- ${kindLabel(t, entry)} “${entryName(entry)}”: ${entryText(t, entry, locale, draft.timezone)}`
    ),
    omitted,
    asOf,
  ]
    .filter(Boolean)
    .join("\n");
}

/** A summary the reader asks for, checks and copies. It lives on this page only. */
export function InitiativeProgressDraft({
  t,
  client,
  initiativeId,
  locale,
  onAccessLost,
}: {
  t: InitiativesCopy;
  client: InitiativesClient;
  initiativeId: string;
  locale: string;
  onAccessLost: (kind: "denied" | "notFound") => void;
}) {
  const [draft, setDraft] = useState<Draft>();
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState<"done" | "failed" | null>(null);
  const controller = useRef<AbortController>();
  useEffect(() => () => controller.current?.abort(), []);

  async function generate() {
    const current = new AbortController();
    controller.current = current;
    setBusy(true);
    setDraft(undefined);
    setCopied(null);
    try {
      const result = await client.draftProgress(initiativeId, current.signal);
      if (!current.signal.aborted) {
        setDraft(result);
      }
    } catch (failure: unknown) {
      if (!current.signal.aborted) {
        const kind = errorKind(failure);
        if (kind === "denied" || kind === "notFound") {
          onAccessLost(kind);
        } else {
          setDraft({ status: "unavailable" });
        }
      }
    } finally {
      if (!current.signal.aborted) {
        setBusy(false);
      }
    }
  }
  async function copy(drafted: Summary) {
    try {
      await navigator.clipboard.writeText(draftText(t, drafted, locale));
      setCopied("done");
    } catch {
      setCopied("failed");
    }
  }

  const drafted = draft?.status === "drafted" ? draft : undefined;
  const lines = drafted && overview(t, drafted, locale);
  return (
    <section aria-labelledby="initiative-draft" aria-busy={busy} className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="initiative-draft" className="text-lg font-semibold">
          {t.progressSummary}
        </h2>
        <Button size="sm" variant="outline" disabled={busy} onClick={() => void generate()}>
          {draft ? t.draftAgain : t.draftSummary}
        </Button>
      </div>
      <p className="text-sm text-muted-foreground">{t.draftHint}</p>
      {busy && <LoadingSkeleton variant="list" label={t.drafting} />}
      {draft && draft.status !== "drafted" && (
        <p role="status" className="text-sm">
          {t.draftStatus[draft.status]}
        </p>
      )}
      {drafted && lines && (
        <div className="space-y-3 rounded-lg border p-4 text-sm">
          <p>{lines.totals}</p>
          <ul className="list-disc space-y-1 pl-5">
            {drafted.entries.map((entry) => (
              <li key={entry.id} className="break-words">
                {kindLabel(t, entry)}{" "}
                <Link
                  className="font-medium underline underline-offset-4"
                  to={
                    entry.kind === "task"
                      ? `/tasks?task=${encodeURIComponent(entry.id)}`
                      : `#milestone-${entry.id}`
                  }
                >
                  {entryName(entry)}
                </Link>
                : {entryText(t, entry, locale, drafted.timezone)}
              </li>
            ))}
          </ul>
          {lines.omitted && <p>{lines.omitted}</p>}
          <p className="text-muted-foreground">{lines.asOf}</p>
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" onClick={() => void copy(drafted)}>
              {t.copyText}
            </Button>
            {copied && (
              <span role={copied === "done" ? "status" : "alert"}>
                {copied === "done" ? t.copied : t.copyFailed}
              </span>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
