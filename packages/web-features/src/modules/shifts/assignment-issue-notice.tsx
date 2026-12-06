import { Button } from "@corely/ui";
import { ConflictList } from "./conflict-list";
import { coverageCopy, type AssignmentRejection } from "./coverage-copy";

/**
 * Shown in the shift editor when the server rejects a staffed shift. Warnings can be
 * acknowledged and saved again; blocking conflicts must be resolved first.
 */
export function AssignmentIssueNotice({
  issue,
  periodId,
  timezone,
  locale,
  busy,
  onAcknowledge,
}: {
  issue: AssignmentRejection;
  periodId: string;
  timezone: string;
  locale: string;
  busy: boolean;
  onAcknowledge: () => void;
}) {
  const t = coverageCopy(locale);
  const warnings = issue.code === "Shifts:WARNINGS_UNACKNOWLEDGED";
  return (
    <div role="alert" className="space-y-2 rounded-md border p-3 text-sm sm:col-span-2">
      <p className="font-medium">{warnings ? t.warningsOnSave : t.blockedOnSave}</p>
      <ConflictList
        conflicts={issue.conflicts}
        periodId={periodId}
        timezone={timezone}
        locale={locale}
        t={t}
      />
      {warnings && (
        <Button type="button" size="sm" variant="outline" disabled={busy} onClick={onAcknowledge}>
          {t.acknowledgeAndSave}
        </Button>
      )}
    </div>
  );
}
