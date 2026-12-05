import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import type { InvoiceDto } from "@corely/contracts";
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
  Textarea,
} from "@corely/ui";
import { useInvoiceKeys, useInvoicesApi } from "../invoice-runtime";
import { invoiceActionError } from "../utils/invoice-action-error";

export function InvoiceAccountingCorrectionDialog({
  invoice,
  onClose,
}: {
  invoice: InvoiceDto;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const keys = useInvoiceKeys();
  const invoices = useInvoicesApi();
  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Ho_Chi_Minh",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
  const earliestDate = invoice.accountingTrace?.invoice.postingDate;
  const [date, setDate] = useState(today);
  const [reason, setReason] = useState("");
  const reverse = useMutation({
    mutationFn: () => invoices.cancelInvoice(invoice.id, reason.trim(), date),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: keys.detail(invoice.id) });
      void queryClient.invalidateQueries({ queryKey: keys.all() });
      toast.success(t("invoices.accounting.correctionRecorded"));
      onClose();
    },
  });
  const canSubmit = Boolean(
    date && (!earliestDate || date >= earliestDate) && date <= today && reason.trim()
  );

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !reverse.isPending) {
          onClose();
        }
      }}
    >
      <DialogContent>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (canSubmit && !reverse.isPending) {
              reverse.mutate();
            }
          }}
        >
          <DialogHeader>
            <DialogTitle>{t("invoices.accounting.correctSale")}</DialogTitle>
            <DialogDescription>{t("invoices.accounting.correctionHint")}</DialogDescription>
          </DialogHeader>
          <div className="my-4 space-y-4">
            <div className="space-y-2">
              <Label htmlFor="invoice-correction-date">
                {t("invoices.accounting.correctionDate")}
              </Label>
              <Input
                id="invoice-correction-date"
                type="date"
                required
                min={earliestDate}
                max={today}
                value={date}
                onChange={(event) => setDate(event.target.value)}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="invoice-correction-reason">
                {t("invoices.accounting.correctionReason")}
              </Label>
              <Textarea
                id="invoice-correction-reason"
                required
                maxLength={300}
                value={reason}
                onChange={(event) => setReason(event.target.value)}
              />
            </div>
            {reverse.error && (
              <p className="text-sm text-destructive" role="alert">
                {invoiceActionError(reverse.error, t("invoices.status.updateFailed"))}
              </p>
            )}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" disabled={reverse.isPending} onClick={onClose}>
              {t("common.cancel")}
            </Button>
            <Button type="submit" variant="destructive" disabled={!canSubmit || reverse.isPending}>
              {t(reverse.isPending ? "common.saving" : "invoices.accounting.confirmCorrection")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
