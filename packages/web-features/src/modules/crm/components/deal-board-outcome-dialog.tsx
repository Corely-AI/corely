import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
} from "@corely/ui";
import { DealLossGuidanceSlot } from "@corely/crm-ui";
import type { DealDto } from "@corely/contracts";
import { useMarkDealLost, useMarkDealWon } from "../hooks/useDeal";

export type DealBoardOutcome = "won" | "lost";

export function DealBoardOutcomeDialog({
  deal,
  outcome,
  canConfirm,
  onClose,
}: {
  deal: DealDto;
  outcome: DealBoardOutcome;
  canConfirm: boolean;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const won = useMarkDealWon();
  const lost = useMarkDealLost();
  const [reason, setReason] = useState("");
  const submitting = useRef(false);
  const confirmed = useRef(false);
  const cancel = useRef<HTMLButtonElement>(null);
  const isLost = outcome === "lost";
  const pending = won.isPending || lost.isPending;

  function confirm() {
    if (submitting.current || !canConfirm) {
      return;
    }
    submitting.current = true;
    const input = { dealId: deal.id, expectedVersion: deal.version ?? 0 };
    const options = {
      onSuccess: () => {
        confirmed.current = true;
        onClose();
      },
      onSettled: () => {
        submitting.current = false;
      },
    };
    if (isLost) {
      lost.mutate({ ...input, reason }, options);
    } else {
      won.mutate(input, options);
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !submitting.current) {
          onClose();
        }
      }}
    >
      <DialogContent
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          cancel.current?.focus();
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          const target = confirmed.current
            ? null
            : document.getElementById(`deal-board-actions-${deal.id}`);
          (target ?? document.getElementById("crm-deals-board-region"))?.focus();
        }}
      >
        <DialogHeader>
          <DialogTitle>{t(isLost ? "crm.deals.markLostTitle" : "crm.deals.markWon")}</DialogTitle>
          <DialogDescription>
            {t("crm.board.confirmOutcome", { title: deal.title })}
          </DialogDescription>
        </DialogHeader>
        {isLost && (
          <div className="space-y-2">
            <DealLossGuidanceSlot tenantId={deal.tenantId} />
            <Label htmlFor="deal-board-loss-reason">{t("crm.board.lossReason")}</Label>
            <Input
              id="deal-board-loss-reason"
              value={reason}
              placeholder={t("crm.deals.markLostPlaceholder")}
              disabled={pending}
              onChange={(event) => setReason(event.target.value)}
            />
          </div>
        )}
        {!canConfirm && (
          <p role="alert" className="text-sm text-destructive">
            {t("crm.board.outcomeStale")}
          </p>
        )}
        <DialogFooter>
          <Button ref={cancel} type="button" variant="outline" onClick={onClose} disabled={pending}>
            {t("common.cancel")}
          </Button>
          <Button
            type="button"
            variant={isLost ? "destructive" : "accent"}
            disabled={pending || !canConfirm}
            onClick={confirm}
          >
            {t(isLost ? "crm.deals.markLost" : "crm.deals.markWon")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
