import type { VietnameseEInvoicePrepareReplacementInput } from "@corely/contracts";
import { useState, type FormEvent } from "react";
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
  Textarea,
} from "@corely/ui";

export function VietnameseEInvoiceReplacementDialog({
  recoverRejected,
  pending,
  error,
  onDismiss,
  onPrepare,
}: {
  recoverRejected: boolean;
  pending: boolean;
  error?: string;
  onDismiss: () => void;
  onPrepare: (input: VietnameseEInvoicePrepareReplacementInput) => void;
}) {
  const { t } = useTranslation();
  const label = recoverRejected
    ? t("invoices.vietnameseEInvoice.recoverRejectedReplacement")
    : t("invoices.vietnameseEInvoice.prepareReplacement");
  const [reason, setReason] = useState("");
  const [reversalDate, setReversalDate] = useState("");
  const canPrepare = !pending && reason.trim().length >= 10 && Boolean(reversalDate);
  const prepare = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (canPrepare) {
      onPrepare({
        reason: reason.trim(),
        reversalDate,
        recoverRejected: recoverRejected ? true : undefined,
      });
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !pending) {
          onDismiss();
        }
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{label}</DialogTitle>
          <DialogDescription>
            {recoverRejected
              ? t("invoices.vietnameseEInvoice.recoverRejectedReplacementDescription")
              : t("invoices.vietnameseEInvoice.prepareReplacementDescription")}
          </DialogDescription>
        </DialogHeader>
        <form className="space-y-4" onSubmit={prepare}>
          <div className="space-y-2">
            <Label htmlFor="vietnamese-replacement-date">
              {t("invoices.vietnameseEInvoice.replacementPostingDate")}
            </Label>
            <Input
              id="vietnamese-replacement-date"
              type="date"
              required
              value={reversalDate}
              onChange={(event) => setReversalDate(event.target.value)}
              disabled={pending}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="vietnamese-replacement-preparation-reason">{t("common.reason")}</Label>
            <Textarea
              id="vietnamese-replacement-preparation-reason"
              required
              minLength={10}
              maxLength={300}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              disabled={pending}
            />
          </div>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={pending} onClick={onDismiss}>
              {t("common.cancel")}
            </Button>
            <Button type="submit" variant="destructive" disabled={!canPrepare}>
              {label}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
