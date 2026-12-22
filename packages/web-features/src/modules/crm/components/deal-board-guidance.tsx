import { useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { parseISO } from "date-fns";
import type { DealDto } from "@corely/contracts";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@corely/ui";
import { crmReportsApi } from "@corely/web-shared/lib/crm-reports-api";
import { dealQueryKeys } from "../hooks/useDeal";
import { useCrmSearchScope } from "../hooks/use-crm-favorites";
import { CrmFollowUpReview } from "./crm-follow-up-review";

export function DealBoardGuidance({
  deal,
  pipelineId,
  close,
  schedule,
  restoreFocus,
}: {
  deal: DealDto;
  pipelineId: string;
  close: () => void;
  schedule?: () => void;
  restoreFocus: () => void;
}) {
  const { t, i18n } = useTranslation();
  const client = useQueryClient();
  const { key } = useCrmSearchScope();
  const [subject, setSubject] = useState<string>();
  const switching = useRef(false);
  const guidance = useQuery({
    queryKey: key("board-guidance", pipelineId, deal.id),
    queryFn: ({ signal }) => crmReportsApi.boardGuidance({ dealId: deal.id, pipelineId }, signal),
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    enabled: !subject,
    meta: { persist: false },
  });
  const result = guidance.isError ? undefined : guidance.data;
  const { suggestion } = result ?? {};
  const time = (value: string) =>
    new Intl.DateTimeFormat(i18n.language, { dateStyle: "medium", timeStyle: "short" }).format(
      new Date(value)
    );
  const date = result ? result.expectedCloseDate : deal.expectedCloseDate;
  const noVisibleHistory = result?.inactive && !result.activity?.lastAt;
  const expectedClose = date
    ? new Intl.DateTimeFormat(i18n.language, { dateStyle: "medium" }).format(parseISO(date))
    : t("crm.board.guidance.noDate");

  if (subject) {
    return (
      <CrmFollowUpReview
        dealId={deal.id}
        initialSubject={subject}
        origin="board"
        close={close}
        restoreFocus={restoreFocus}
        refresh={() => {
          void client.invalidateQueries({ queryKey: ["activities"] });
          void client.invalidateQueries({ queryKey: ["crm", "dashboard", "activities"] });
          void client.invalidateQueries({ queryKey: dealQueryKeys.timeline(deal.id) });
          void client.invalidateQueries({ queryKey: key("operational-report") });
        }}
      />
    );
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogContent
        className="max-h-[90dvh] overflow-y-auto"
        closeLabel={t("common.close")}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          if (!switching.current) restoreFocus();
        }}
      >
        <DialogHeader>
          <DialogTitle>{t("crm.board.guidance.title")}</DialogTitle>
          <DialogDescription className="break-words">{deal.title}</DialogDescription>
        </DialogHeader>
        {guidance.isPending && <p role="status">{t("common.loading")}</p>}
        {guidance.isError && <p role="alert">{t("crm.board.guidance.requestFailed")}</p>}
        {result && (
          <ul className="space-y-1 text-sm font-medium">
            {result.overdue && <li>{t("crm.board.guidance.overdue")}</li>}
            {result.inactive && (
              <li>
                {t(
                  noVisibleHistory
                    ? "crm.board.guidance.inactiveSinceCreation"
                    : "crm.board.guidance.inactive"
                )}
              </li>
            )}
          </ul>
        )}
        <dl className="space-y-2 rounded-md border p-3 text-sm">
          {(
            [
              [t("crm.board.card.close"), expectedClose],
              noVisibleHistory
                ? [
                    t("crm.board.guidance.dealCreated"),
                    time(result.dealCreatedAt ?? deal.createdAt),
                  ]
                : [
                    t("crm.board.guidance.lastActivity"),
                    result?.activity?.lastAt && time(result.activity.lastAt),
                  ],
              [
                t("crm.board.guidance.followUpDue"),
                result?.activity?.nextDueAt && time(result.activity.nextDueAt),
              ],
              [t("crm.reports.retrievedAt"), result && time(result.checkedAt)],
            ] as const
          ).map(([label, value]) => (
            <div key={label} className="flex flex-wrap justify-between gap-x-4 gap-y-1">
              <dt className="text-muted-foreground">{label}</dt>
              <dd>{value || t("crm.board.guidance.noDate")}</dd>
            </div>
          ))}
        </dl>
        <p className="text-sm text-muted-foreground">{t("crm.board.guidance.uncertainty")}</p>
        {suggestion && (
          <p role="status" className="text-sm">
            {suggestion.status === "ready"
              ? t("crm.board.guidance.suggested", {
                  subject: t("crm.board.guidance.actions." + suggestion.action),
                })
              : t("crm.board.guidance." + suggestion.status)}
          </p>
        )}
        <DialogFooter className="flex-wrap gap-2">
          <Button variant="outline" asChild>
            <Link to={"/crm/deals/" + encodeURIComponent(deal.id)}>
              {t("crm.reports.openDeal")}
            </Link>
          </Button>
          {schedule && (
            <Button
              variant="outline"
              onClick={() => {
                switching.current = true;
                schedule();
              }}
            >
              {t("crm.board.scheduleActivity")}
            </Button>
          )}
          {guidance.isError && (
            <Button variant="outline" onClick={() => void guidance.refetch()}>
              {t("common.retry")}
            </Button>
          )}
          {suggestion?.status === "ready" && (
            <Button
              variant="accent"
              onClick={() => {
                switching.current = true;
                setSubject(t("crm.board.guidance.actions." + suggestion.action));
              }}
            >
              {t("crm.board.guidance.reviewDraft")}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
