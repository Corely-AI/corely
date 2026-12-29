import type {
  ExternalBillScheduleCommand,
  VendorBillReview,
  VendorBillReviewCommand,
} from "@corely/contracts";
import { Badge, Button, Card, CardContent, Input, Label, Textarea } from "@corely/ui";
import { useMutation } from "@tanstack/react-query";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { purchasingApi } from "@/lib/purchasing-api";

export function VendorBillReviewCard({
  id,
  workspaceId,
  review,
  dirty,
  afterChange,
  held,
}: {
  id: string;
  workspaceId: string;
  review: VendorBillReview;
  dirty: boolean;
  held?: boolean;
  afterChange: () => void;
}) {
  const { t } = useTranslation();
  const [reason, setReason] = useState("");
  const [scheduledDate, setScheduledDate] = useState(review.externalSchedule?.scheduledDate ?? "");
  const [evidenceRef, setEvidenceRef] = useState(review.externalSchedule?.evidenceRef ?? "");
  const [expectedScheduleRevision, setExpectedScheduleRevision] = useState<string | null>(null);
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const reasonId = useId();
  const dateId = useId();
  const evidenceId = useId();
  const decision = useMutation({
    mutationFn: ({ input, key }: { input: VendorBillReviewCommand; key: string }) =>
      purchasingApi.sendVendorBillReview(id, workspaceId, input, key),
    onSuccess: () => {
      setReason("");
    },
    onSettled: afterChange,
  });
  const schedule = useMutation({
    mutationFn: ({ input, key }: { input: ExternalBillScheduleCommand; key: string }) =>
      purchasingApi.recordVendorBillExternalSchedule(id, workspaceId, input, key),
    onSuccess: () => {
      setScheduleOpen(false);
      afterChange();
    },
    onError: afterChange,
  });
  const last = review.history.at(-1);
  const pending = decision.isPending || schedule.isPending;
  const requiresReason =
    review.managerWithdrawal ||
    review.actions.includes("RETURN") ||
    review.actions.includes("REJECT");
  const error = decision.error ?? schedule.error;
  return (
    <Card className="order-3 lg:order-none">
      <CardContent className="p-6 space-y-4">
        <h2 className="text-lg font-semibold">{t("purchasing.billReview.title")}</h2>
        <div className="flex flex-wrap gap-2">
          {last?.action === "SUBMIT" && <Badge>{t("purchasing.billReview.pending")}</Badge>}
          <Badge variant="outline">
            {t(`purchasing.billReview.settlement.${review.settlement}`)}
          </Badge>
          {review.accounted && (
            <Badge variant="outline">{t("purchasing.billReview.accounted")}</Badge>
          )}
        </div>
        {error && (
          <p className="text-sm text-destructive" role="alert">
            {error.message}
          </p>
        )}
        {requiresReason && (
          <div className="space-y-2">
            <Label htmlFor={reasonId}>
              {t(
                review.managerWithdrawal
                  ? "purchasing.billReview.withdrawReason"
                  : "purchasing.billReview.reason"
              )}
            </Label>
            <Textarea
              id={reasonId}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              maxLength={500}
            />
          </div>
        )}
        {review.actions.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {review.actions.map((action) => (
              <Button
                key={action}
                size="sm"
                variant={action === "APPROVE" || action === "SUBMIT" ? "default" : "outline"}
                disabled={
                  pending ||
                  dirty ||
                  (action === "APPROVE" && held) ||
                  (!reason.trim() &&
                    (action === "RETURN" ||
                      action === "REJECT" ||
                      (action === "WITHDRAW" && review.managerWithdrawal)))
                }
                onClick={() =>
                  decision.mutate({
                    key: crypto.randomUUID(),
                    input: {
                      action,
                      billRevision: review.billRevision,
                      submissionId: last?.submissionId,
                      reason: reason.trim() || undefined,
                    },
                  })
                }
              >
                {t(`purchasing.billReview.actions.${action}`)}
              </Button>
            ))}
          </div>
        )}
        {review.history.length > 0 && (
          <div className="space-y-2">
            <h3 className="text-sm font-semibold">{t("purchasing.billReview.history")}</h3>
            <ul className="space-y-1 text-sm">
              {[...review.history].reverse().map((entry) => (
                <li key={entry.id} className="rounded-md border p-2 break-words">
                  <p>{t(`purchasing.billReview.events.${entry.action}`)}</p>
                  <time className="text-muted-foreground" dateTime={entry.at}>
                    {new Intl.DateTimeFormat(t("common.locale"), {
                      dateStyle: "medium",
                      timeStyle: "short",
                    }).format(new Date(entry.at))}
                  </time>
                  {entry.reason && <p>{entry.reason}</p>}
                </li>
              ))}
            </ul>
          </div>
        )}
        {review.externalSchedule && (
          <p className="text-sm break-words">
            {t("purchasing.billReview.scheduleEvidence", {
              date: review.externalSchedule.scheduledDate,
              reference: review.externalSchedule.evidenceRef,
            })}
          </p>
        )}
        {review.mayRecordSchedule && !held && !scheduleOpen && (
          <Button
            size="sm"
            variant="outline"
            disabled={pending}
            onClick={() => {
              setScheduledDate(review.externalSchedule?.scheduledDate ?? "");
              setEvidenceRef(review.externalSchedule?.evidenceRef ?? "");
              setExpectedScheduleRevision(review.externalSchedule?.revision ?? null);
              schedule.reset();
              setScheduleOpen(true);
            }}
          >
            {t("purchasing.billReview.schedule")}
          </Button>
        )}
        {review.mayRecordSchedule && !held && scheduleOpen && (
          <form
            className="space-y-2"
            onSubmit={(event) => {
              event.preventDefault();
              schedule.mutate({
                key: crypto.randomUUID(),
                input: {
                  billRevision: review.billRevision,
                  expectedScheduleRevision,
                  scheduledDate,
                  evidenceRef,
                },
              });
            }}
          >
            <p className="text-sm text-muted-foreground">
              {t("purchasing.billReview.scheduleHelp")}
            </p>
            <Label htmlFor={dateId}>{t("purchasing.billReview.scheduleDate")}</Label>
            <Input
              required
              type="date"
              id={dateId}
              value={scheduledDate}
              onChange={(event) => setScheduledDate(event.target.value)}
            />
            <Label htmlFor={evidenceId}>{t("purchasing.billReview.reference")}</Label>
            <Input
              required
              id={evidenceId}
              value={evidenceRef}
              maxLength={150}
              onChange={(event) => setEvidenceRef(event.target.value)}
            />
            <div className="flex flex-wrap gap-2">
              <Button size="sm" disabled={pending || !scheduledDate || !evidenceRef.trim()}>
                {t("common.save")}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => setScheduleOpen(false)}
                disabled={pending}
              >
                {t("common.cancel")}
              </Button>
            </div>
          </form>
        )}
      </CardContent>
    </Card>
  );
}
