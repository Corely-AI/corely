import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import type { DecideTimeCorrection, TimeCorrectionView } from "@corely/contracts";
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
  Label,
  Textarea,
} from "@corely/ui";
import { CorrectionSummary } from "./time-shared";

/** Approve or reject a pending correction; the note is shown to the requester and reviewers only. */
export function DecisionDialog({
  correction,
  decision,
  locale,
  timeZone,
  pending,
  failed,
  onClose,
  onSubmit,
}: {
  correction: TimeCorrectionView;
  decision: DecideTimeCorrection["decision"];
  locale: string;
  timeZone: string;
  pending: boolean;
  failed: string | null;
  onClose: () => void;
  onSubmit: (body: DecideTimeCorrection) => void;
}) {
  const { t } = useTranslation();
  const [note, setNote] = useState("");
  const submit = (event: FormEvent) => {
    event.preventDefault();
    onSubmit({ decision, note: note.trim() || null, version: correction.version });
  };
  return (
    <Dialog open onOpenChange={(open) => !open && !pending && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <form onSubmit={submit} className="space-y-4">
          <DialogHeader>
            <DialogTitle>
              {t(decision === "approve" ? "workingTime.approveTitle" : "workingTime.rejectTitle", {
                name: correction.staffName,
              })}
            </DialogTitle>
            <DialogDescription>{t("workingTime.decisionHint")}</DialogDescription>
          </DialogHeader>
          <CorrectionSummary correction={correction} locale={locale} timeZone={timeZone} />
          <div className="space-y-2">
            <Label htmlFor="time-decision-note">{t("workingTime.decisionNote")}</Label>
            <Textarea
              id="time-decision-note"
              maxLength={1000}
              value={note}
              disabled={pending}
              onChange={(event) => setNote(event.target.value)}
            />
          </div>
          {failed && (
            <Alert variant="destructive">
              <AlertDescription>{failed}</AlertDescription>
            </Alert>
          )}
          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" disabled={pending} onClick={onClose}>
              {t("workingTime.cancel")}
            </Button>
            <Button
              type="submit"
              variant={decision === "approve" ? "default" : "destructive"}
              disabled={pending}
            >
              {t(decision === "approve" ? "workingTime.approve" : "workingTime.reject")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
