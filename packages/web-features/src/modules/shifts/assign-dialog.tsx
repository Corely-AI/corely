import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@corely/ui";
import type {
  PlannedShift,
  RosterPeriodView,
  ShiftCandidate,
  ShiftCandidateList,
} from "@corely/contracts";
import type { ShiftsClient } from "./shifts-client";
import type { ShiftsCoverageClient } from "./coverage-client";
import { ConflictList } from "./conflict-list";
import {
  assignmentRejection,
  formatRange,
  isStaleVersion,
  type AssignmentRejection,
  type CoverageCopy,
} from "./coverage-copy";
import { statusOf } from "./shifts-copy";

type Failure = "" | "stale" | "failed" | "invalid" | "chooseStaff" | "acknowledgeRequired";

/**
 * Assignment with eligible/available staff and neutral conflict explanations. Blocked people
 * cannot be chosen; warnings need explicit acknowledgement. The server re-checks every rule on
 * save; a stale roster must be reloaded (fresh candidates) before retrying.
 */
export function AssignDialog({
  client,
  coverageClient,
  period,
  shift,
  t,
  locale,
  onSaved,
  onReload,
  onDenied,
  onClose,
}: {
  client: ShiftsClient;
  coverageClient: ShiftsCoverageClient;
  period: Pick<RosterPeriodView, "id" | "version" | "timezone">;
  shift: PlannedShift;
  t: CoverageCopy;
  locale: string;
  onSaved: (period: RosterPeriodView) => void;
  onReload: () => void;
  onDenied: () => void;
  onClose: () => void;
}) {
  const [list, setList] = useState<ShiftCandidateList>();
  const [loadError, setLoadError] = useState(false);
  const [selected, setSelected] = useState(shift.staffId ?? "");
  const [acknowledged, setAcknowledged] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Failure>("");
  const [rejection, setRejection] = useState<AssignmentRejection | null>(null);
  const [attempt, setAttempt] = useState(0);
  const keys = useRef(new Map<string, string>());

  useEffect(() => {
    const controller = new AbortController();
    setList(undefined);
    setLoadError(false);
    // A new roster version means fresh rules: earlier rejections no longer apply.
    setFailure("");
    setRejection(null);
    setAcknowledged(false);
    coverageClient
      .candidates(period.id, shift.id, controller.signal)
      .then((value) => !controller.signal.aborted && setList(value))
      .catch((error: unknown) => {
        if (controller.signal.aborted) {
          return;
        }
        if ([401, 403].includes(statusOf(error))) {
          onDenied();
          return;
        }
        setLoadError(true);
      });
    return () => controller.abort();
  }, [coverageClient, period.id, period.version, shift.id, attempt, onDenied]);

  const candidate: ShiftCandidate | undefined = list?.items.find(
    (item) => item.staffId === selected
  );
  const warningsPending =
    (candidate?.assignable && candidate.conflicts.length > 0) ||
    rejection?.code === "Shifts:WARNINGS_UNACKNOWLEDGED";

  async function send(path: string, body: object) {
    const signature = JSON.stringify([path, body]);
    const key = keys.current.get(signature) ?? crypto.randomUUID();
    keys.current.set(signature, key);
    setBusy(true);
    setFailure("");
    try {
      const updated = await client.periodCommand("POST", path, body, key);
      keys.current.delete(signature);
      onSaved(updated);
    } catch (error: unknown) {
      const rejected = assignmentRejection(error);
      const status = statusOf(error);
      if (rejected) {
        setRejection(rejected);
        setAcknowledged(false);
      } else if (isStaleVersion(error)) {
        setFailure("stale");
      } else if (status === 401 || status === 403) {
        onDenied();
      } else {
        setFailure(status === 400 ? "invalid" : "failed");
      }
    } finally {
      setBusy(false);
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!candidate || !candidate.assignable) {
      setFailure("chooseStaff");
      return;
    }
    if (warningsPending && !acknowledged) {
      setFailure("acknowledgeRequired");
      return;
    }
    setRejection(null);
    void send(`/periods/${period.id}/shifts/${shift.id}/assign`, {
      version: period.version,
      staffId: candidate.staffId,
      acknowledgeWarnings: acknowledged,
    });
  }

  const message =
    failure === "stale"
      ? t.stale
      : failure === "chooseStaff"
        ? t.chooseStaff
        : failure === "acknowledgeRequired"
          ? t.acknowledgeRequired
          : failure
            ? t[failure]
            : "";

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{t.assignTitle}</DialogTitle>
          <DialogDescription>
            {shift.label} · {formatRange(shift.startsAt, shift.endsAt, locale, period.timezone)} ·{" "}
            {period.timezone}
          </DialogDescription>
        </DialogHeader>
        <form id="assign-form" className="space-y-4" onSubmit={submit} noValidate>
          {!list && !loadError && (
            <p role="status" className="text-sm text-muted-foreground">
              {t.candidatesLoading}
            </p>
          )}
          {loadError && (
            <div role="alert" className="flex flex-wrap items-center gap-2 text-sm">
              <span>{t.candidatesError}</span>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => setAttempt((value) => value + 1)}
              >
                {t.retry}
              </Button>
            </div>
          )}
          {list && list.items.length === 0 && (
            <p className="text-sm text-muted-foreground">{t.noCandidates}</p>
          )}
          {list && list.items.length > 0 && (
            <fieldset className="space-y-2">
              <legend className="mb-1 text-sm font-medium">{t.selectStaff}</legend>
              {list.items.map((item) => (
                <label
                  key={item.staffId}
                  className={`flex gap-3 rounded-md border p-3 ${
                    item.assignable ? "cursor-pointer" : "opacity-70"
                  } ${selected === item.staffId ? "border-primary" : ""}`}
                >
                  <input
                    type="radio"
                    name="assign-staff"
                    className="mt-1 h-4 w-4"
                    value={item.staffId}
                    checked={selected === item.staffId}
                    disabled={!item.assignable || busy}
                    onChange={() => {
                      setSelected(item.staffId);
                      setAcknowledged(false);
                      setRejection(null);
                      setFailure("");
                    }}
                  />
                  <span className="min-w-0 flex-1 space-y-1">
                    <span className="flex flex-wrap items-center gap-2 font-medium">
                      {item.displayName}
                      {item.current && <Badge variant="secondary">{t.current}</Badge>}
                      {!item.eligible && <Badge variant="outline">{t.notEligible}</Badge>}
                      {item.conflicts.length === 0 && (
                        <Badge variant="success">{t.noConflict}</Badge>
                      )}
                    </span>
                    <ConflictList
                      conflicts={item.conflicts}
                      periodId={period.id}
                      timezone={period.timezone}
                      locale={locale}
                      t={t}
                    />
                  </span>
                </label>
              ))}
            </fieldset>
          )}
          {rejection && (
            <div role="alert" className="space-y-2 rounded-md border p-3 text-sm">
              <p className="font-medium">
                {rejection.code === "Shifts:ASSIGNMENT_BLOCKED"
                  ? t.blockedOnSave
                  : t.warningsOnSave}
              </p>
              <ConflictList
                conflicts={rejection.conflicts}
                periodId={period.id}
                timezone={period.timezone}
                locale={locale}
                t={t}
              />
            </div>
          )}
          {warningsPending && (
            <label className="flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                className="mt-0.5 h-4 w-4"
                checked={acknowledged}
                onChange={(event) => setAcknowledged(event.target.checked)}
              />
              <span>{t.acknowledge}</span>
            </label>
          )}
          {message && (
            <div
              role="alert"
              className="flex flex-wrap items-center gap-2 text-sm text-destructive"
            >
              <span>{message}</span>
              {failure === "stale" && (
                <Button type="button" size="sm" variant="outline" onClick={onReload}>
                  {t.reload}
                </Button>
              )}
            </div>
          )}
          <p className="text-xs text-muted-foreground">{t.recheckHint}</p>
        </form>
        <DialogFooter className="flex-wrap gap-2">
          {shift.staffId && (
            <Button
              type="button"
              variant="outline"
              disabled={busy || failure === "stale"}
              onClick={() =>
                void send(`/periods/${period.id}/shifts/${shift.id}/unassign`, {
                  version: period.version,
                })
              }
            >
              {t.unassign}
            </Button>
          )}
          <Button type="button" variant="outline" disabled={busy} onClick={onClose}>
            {t.cancel}
          </Button>
          <Button type="submit" form="assign-form" disabled={busy || !list || failure === "stale"}>
            {t.saveAssignment}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
