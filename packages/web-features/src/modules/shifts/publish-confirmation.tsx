import { useEffect, useState } from "react";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@corely/ui";
import type {
  RosterPublishPreview,
  RosterShiftChangeSet,
  ShiftsStaffOption,
} from "@corely/contracts";
import type { ShiftsPublicationClient } from "./shifts-publication-client";
import { fill, shiftsPublicationCopy } from "./shifts-publication-copy";

/**
 * Publish confirmation with the deterministic change summary (draft vs latest publication).
 * A failed preview never blocks publishing; the server recomputes the summary on publish.
 */
export function PublishConfirmation({
  client,
  periodId,
  draftVersion,
  nextVersion,
  staff,
  locale,
  busy,
  onConfirm,
  onClose,
}: {
  client: Pick<ShiftsPublicationClient, "publishPreview">;
  periodId: string;
  draftVersion: number;
  nextVersion: number;
  staff: ShiftsStaffOption[];
  locale: string;
  busy: boolean;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const t = shiftsPublicationCopy(locale);
  const [preview, setPreview] = useState<RosterPublishPreview>();
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    setFailed(false);
    client
      .publishPreview(periodId, controller.signal)
      .then((result) => !controller.signal.aborted && setPreview(result))
      .catch(() => !controller.signal.aborted && setFailed(true));
    return () => controller.abort();
  }, [client, periodId, draftVersion]);

  const names = new Map(staff.map((option) => [option.id, option.displayName]));
  const summary = preview?.changeSummary;
  const counts = (set: RosterShiftChangeSet) =>
    [
      set.added.length && fill(t.added, { count: set.added.length }),
      set.changed.length && fill(t.changed, { count: set.changed.length }),
      set.removed.length && fill(t.removed, { count: set.removed.length }),
    ]
      .filter(Boolean)
      .join(" · ");
  const openChanges = summary ? counts(summary.openShifts) : "";

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{fill(t.confirmTitle, { version: nextVersion })}</DialogTitle>
          <DialogDescription>{t.confirmIntro}</DialogDescription>
        </DialogHeader>
        <div className="space-y-3 text-sm" aria-live="polite">
          {!summary && !failed && <p className="text-muted-foreground">{t.summaryLoading}</p>}
          {failed && <p role="alert">{t.summaryFailed}</p>}
          {summary && (
            <>
              {summary.previousVersion === null && <p>{t.firstPublication}</p>}
              <p className="font-medium">{fill(t.totals, summary.totals)}</p>
              <section aria-labelledby="publish-staff-changes" className="space-y-1">
                <h3 id="publish-staff-changes" className="font-semibold">
                  {t.staffChanges}
                </h3>
                {summary.staff.length === 0 ? (
                  <p className="text-muted-foreground">{t.noStaffChanges}</p>
                ) : (
                  <ul className="divide-y rounded-md border">
                    {summary.staff.map((change) => (
                      <li
                        key={change.staffId}
                        className="flex flex-wrap justify-between gap-x-3 gap-y-1 p-2"
                      >
                        <span className="min-w-0 break-words font-medium">
                          {names.get(change.staffId) ?? change.staffId}
                        </span>
                        <span>{counts(change)}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
              {openChanges && (
                <p>
                  <span className="font-semibold">{t.openShifts}:</span> {openChanges}
                </p>
              )}
            </>
          )}
        </div>
        <DialogFooter className="gap-2">
          <Button variant="outline" disabled={busy} onClick={onClose}>
            {t.cancel}
          </Button>
          <Button disabled={busy} onClick={onConfirm}>
            {t.publishNow}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
