import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import {
  RequestTimeCorrectionSchema,
  type RequestTimeCorrection,
  type TimeEntryType,
  type TimeRecordView,
} from "@corely/contracts";
import {
  Alert,
  AlertDescription,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
  Textarea,
} from "@corely/ui";
import { ENTRY_TYPES, correctionInstant, instantToWallTime, typeKey } from "./working-time-format";

export const selectClass =
  "flex h-11 w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

type Mode = "adjust" | "void" | "add";

/**
 * Request a correction for the employee's own record (adjust/void) or a missing interval (add).
 * Times are entered as wall-clock values in the workspace timezone; a reason is required and is
 * visible only to the employee and reviewers.
 */
export function CorrectionDialog({
  record,
  addForDate,
  timeZone,
  pending,
  failed,
  onClose,
  onSubmit,
}: {
  record: TimeRecordView | null;
  addForDate: string | null;
  timeZone: string;
  pending: boolean;
  failed: string | null;
  onClose: () => void;
  onSubmit: (body: RequestTimeCorrection) => void;
}) {
  const { t } = useTranslation();
  const [mode, setMode] = useState<Mode>(record ? "adjust" : "add");
  const [start, setStart] = useState(
    record ? instantToWallTime(record.effective.startAt, timeZone) : `${addForDate}T09:00`
  );
  const [end, setEnd] = useState(
    record?.effective.endAt
      ? instantToWallTime(record.effective.endAt, timeZone)
      : `${record ? record.workDate : addForDate}T17:00`
  );
  const [type, setType] = useState<TimeEntryType>(record?.effective.type ?? "REGULAR");
  const [reason, setReason] = useState("");
  const [invalid, setInvalid] = useState(false);

  function submit(event: FormEvent) {
    event.preventDefault();
    const startAt = correctionInstant(start, timeZone, record?.effective.startAt);
    const endAt = correctionInstant(end, timeZone, record?.effective.endAt);
    const body =
      mode === "void"
        ? { kind: "void", recordId: record?.id, reason }
        : mode === "adjust"
          ? { kind: "adjust", recordId: record?.id, startAt, endAt, type, reason }
          : { kind: "add", startAt, endAt, type, reason };
    const parsed = RequestTimeCorrectionSchema.safeParse(body);
    setInvalid(!parsed.success);
    if (parsed.success) {
      onSubmit(parsed.data);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !pending && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <form onSubmit={submit} className="space-y-4" noValidate>
          <DialogHeader>
            <DialogTitle>
              {record ? t("workingTime.requestCorrection") : t("workingTime.addMissing")}
            </DialogTitle>
            <DialogDescription>{t("workingTime.correctionHint", { timeZone })}</DialogDescription>
          </DialogHeader>
          {record && (
            <div className="space-y-2">
              <Label htmlFor="time-correction-mode">{t("workingTime.correctionKind")}</Label>
              <select
                id="time-correction-mode"
                className={selectClass}
                value={mode}
                disabled={pending}
                onChange={(event) => setMode(event.target.value as Mode)}
              >
                <option value="adjust">{t("workingTime.kind.adjust")}</option>
                <option value="void">{t("workingTime.kind.void")}</option>
              </select>
            </div>
          )}
          {mode !== "void" && (
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="time-correction-start">{t("workingTime.start")}</Label>
                <Input
                  id="time-correction-start"
                  type="datetime-local"
                  required
                  value={start}
                  disabled={pending}
                  onChange={(event) => setStart(event.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="time-correction-end">{t("workingTime.end")}</Label>
                <Input
                  id="time-correction-end"
                  type="datetime-local"
                  required
                  value={end}
                  disabled={pending}
                  onChange={(event) => setEnd(event.target.value)}
                />
              </div>
              <div className="space-y-2 sm:col-span-2">
                <Label htmlFor="time-correction-type">{t("workingTime.entryType")}</Label>
                <select
                  id="time-correction-type"
                  className={selectClass}
                  value={type}
                  disabled={pending}
                  onChange={(event) => setType(event.target.value as TimeEntryType)}
                >
                  {ENTRY_TYPES.map((value) => (
                    <option key={value} value={value}>
                      {t(typeKey(value))}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          )}
          <div className="space-y-2">
            <Label htmlFor="time-correction-reason">{t("workingTime.reason")}</Label>
            <Textarea
              id="time-correction-reason"
              required
              maxLength={500}
              value={reason}
              disabled={pending}
              onChange={(event) => setReason(event.target.value)}
            />
            <p className="text-xs text-muted-foreground">{t("workingTime.reasonPrivacy")}</p>
          </div>
          {(invalid || failed) && (
            <Alert variant="destructive">
              <AlertDescription>
                {invalid ? t("workingTime.correctionInvalid") : failed}
              </AlertDescription>
            </Alert>
          )}
          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" disabled={pending} onClick={onClose}>
              {t("workingTime.cancel")}
            </Button>
            <Button type="submit" disabled={pending || !reason.trim()}>
              {t("workingTime.submitCorrection")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
