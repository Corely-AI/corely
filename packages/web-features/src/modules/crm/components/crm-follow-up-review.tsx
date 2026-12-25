import { useState } from "react";
import { normalizeError } from "@corely/api-client";
import { useMutation } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import {
  Button,
  Input,
  Label,
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@corely/ui";
import type { CrmFollowUpProposal } from "@corely/contracts";
import { crmReportsApi } from "@corely/web-shared/lib/crm-reports-api";
import { useCrmScopeSignal } from "../hooks/use-crm-favorites";
import { ImportError } from "./crm-import-ui";
export function CrmFollowUpSummary({ proposal }: { proposal: CrmFollowUpProposal }) {
  const { t, i18n } = useTranslation();
  const date = (value: string) =>
    new Intl.DateTimeFormat(i18n.language, { dateStyle: "medium", timeStyle: "short" }).format(
      new Date(value)
    );
  return (
    <div className="space-y-3 text-sm">
      <Link
        className="block break-words font-medium underline-offset-4 hover:underline focus-visible:outline-ring"
        to={"/crm/deals/" + encodeURIComponent(proposal.dealId)}
      >
        {proposal.title}
      </Link>
      <p className="whitespace-pre-wrap break-words">{proposal.subject}</p>
      <dl className="space-y-2">
        {(["dueAt", "retrievedAt", "expiresAt"] as const).map((field) => (
          <div key={field} className="flex flex-wrap justify-between gap-x-4 gap-y-1">
            <dt className="text-muted-foreground">{t("crm.reports." + field)}</dt>
            <dd>{date(proposal[field])}</dd>
          </div>
        ))}
      </dl>
      <p className="text-xs text-muted-foreground">
        {t("crm.calendar.displayZone", {
          timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        })}
      </p>
      <p className="text-muted-foreground">{t("crm.reports.reviewHelp")}</p>
    </div>
  );
}
export function CrmFollowUpReview({
  dealId,
  close,
  refresh,
  initialSubject,
  origin = "report",
  restoreFocus,
}: {
  dealId: string;
  close: () => void;
  refresh: () => void;
  initialSubject?: string;
  origin?: "report" | "board";
  restoreFocus?: () => void;
}) {
  const { t } = useTranslation(),
    signal = useCrmScopeSignal();
  const [subject, setSubject] = useState(initialSubject ?? t("crm.reports.defaultSubject")),
    [due, setDue] = useState("");
  const [proposal, setProposal] = useState<CrmFollowUpProposal>();
  const review = useMutation({
    mutationFn: () =>
      crmReportsApi.review(
        { dealId, subject, dueAt: new Date(due).toISOString() },
        signal(),
        origin
      ),
    onSuccess: setProposal,
  });
  const apply = useMutation({
    mutationFn: () => crmReportsApi.apply(proposal!, signal(), origin),
    onSuccess: refresh,
  });
  const busy = review.isPending || apply.isPending;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) {
          close();
        }
      }}
    >
      <DialogContent
        closeLabel={t("common.close")}
        onCloseAutoFocus={
          restoreFocus
            ? (event) => {
                event.preventDefault();
                restoreFocus();
              }
            : undefined
        }
      >
        <DialogHeader>
          <DialogTitle>{t("crm.reports.review")}</DialogTitle>
          <DialogDescription>{t("crm.reports.manualHelp")}</DialogDescription>
        </DialogHeader>
        {apply.data ? (
          <div role="status" className="space-y-4">
            <p>{t("crm.reports.applied")}</p>
            <Button variant="outline" asChild>
              <Link to={apply.data.path}>{t("crm.reports.openDeal")}</Link>
            </Button>
          </div>
        ) : (
          <>
            {!proposal ? (
              <form
                className="space-y-4"
                onSubmit={(event) => {
                  event.preventDefault();
                  review.mutate();
                }}
              >
                <div className="space-y-2">
                  <Label htmlFor="follow-up-subject">{t("crm.reports.subject")}</Label>
                  <Input
                    id="follow-up-subject"
                    value={subject}
                    onChange={(event) => setSubject(event.target.value)}
                    maxLength={300}
                    required
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="follow-up-due">{t("crm.reports.dueAt")}</Label>
                  <Input
                    className="[color-scheme:light] dark:[color-scheme:dark]"
                    id="follow-up-due"
                    type="datetime-local"
                    value={due}
                    onChange={(event) => setDue(event.target.value)}
                    required
                  />
                </div>
                {review.isError && <ImportError error={review.error} />}
                <Button type="submit" variant="accent" disabled={busy || !subject.trim() || !due}>
                  {t("crm.reports.review")}
                </Button>
              </form>
            ) : (
              <div className="space-y-4">
                <CrmFollowUpSummary proposal={proposal} />
                {apply.isError && (
                  <ImportError
                    error={apply.error}
                    detail={
                      normalizeError(apply.error).status === 409
                        ? t("crm.reports.stale")
                        : undefined
                    }
                  />
                )}
                <div className="flex flex-wrap gap-2">
                  <Button
                    variant="accent"
                    disabled={busy || (apply.isError && normalizeError(apply.error).status === 409)}
                    onClick={() => apply.mutate()}
                  >
                    {t("crm.reports.apply")}
                  </Button>
                  <Button
                    variant="outline"
                    disabled={busy}
                    onClick={() => {
                      setProposal(undefined);
                      apply.reset();
                    }}
                  >
                    {t("crm.reports.reviewAgain")}
                  </Button>
                </div>
              </div>
            )}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
