import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import {
  VietnameseEInvoiceReviewInputSchema,
  type InvoiceDto,
  type VietnameseEInvoiceReviewInput,
  type VietnameseEInvoiceView,
} from "@corely/contracts";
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
import { formatMinorUnitMoney } from "@corely/web-shared/shared/lib/formatters";

export function VietnameseEInvoiceReviewDialog({
  invoice,
  review,
  pending,
  error,
  onClose,
  onReview,
}: {
  invoice: InvoiceDto;
  review: NonNullable<VietnameseEInvoiceView["review"]>;
  pending: boolean;
  error?: string;
  onClose: () => void;
  onReview: (input: VietnameseEInvoiceReviewInput) => void;
}) {
  const { t } = useTranslation();
  const [paymentMethod, setPaymentMethod] = useState("");
  const [reason, setReason] = useState("");
  const [agreementReference, setAgreementReference] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const value = VietnameseEInvoiceReviewInputSchema.safeParse({
    fingerprint: review.fingerprint,
    confirmed,
    paymentMethod,
    replacement: review.originalInvoiceId ? { reason, agreementReference } : undefined,
  });
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (value.success && !pending) {
      onReview(value.data);
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !pending) {
          onClose();
        }
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("invoices.vietnameseEInvoice.reviewTitle")}</DialogTitle>
          <DialogDescription>
            {t("invoices.vietnameseEInvoice.reviewSummary", {
              number: invoice.number ?? invoice.id,
              total: formatMinorUnitMoney(invoice.totals.totalCents, t("common.locale"), "VND", 0),
            })}
          </DialogDescription>
        </DialogHeader>
        <form className="space-y-4" onSubmit={submit}>
          <fieldset className="space-y-4" disabled={pending}>
            <div className="space-y-2">
              <Label htmlFor="vietnamese-einvoice-payment-method">
                {t("invoices.vietnameseEInvoice.paymentMethod")}
              </Label>
              <select
                id="vietnamese-einvoice-payment-method"
                className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                value={paymentMethod}
                onChange={(event) => setPaymentMethod(event.target.value)}
              >
                <option value="">{t("invoices.vietnameseEInvoice.choosePaymentMethod")}</option>
                <option value="BANK_TRANSFER">
                  {t("invoices.vietnameseEInvoice.bankTransfer")}
                </option>
                <option value="CASH">{t("invoices.vietnameseEInvoice.cash")}</option>
              </select>
            </div>
            {review.originalInvoiceId && (
              <>
                <div className="space-y-2">
                  <Label htmlFor="vietnamese-einvoice-replacement-reason">
                    {t("invoices.vietnameseEInvoice.replacementReason")}
                  </Label>
                  <Textarea
                    id="vietnamese-einvoice-replacement-reason"
                    maxLength={300}
                    value={reason}
                    onChange={(event) => setReason(event.target.value)}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="vietnamese-einvoice-agreement-reference">
                    {t("invoices.vietnameseEInvoice.agreementReference")}
                  </Label>
                  <Input
                    id="vietnamese-einvoice-agreement-reference"
                    maxLength={150}
                    value={agreementReference}
                    onChange={(event) => setAgreementReference(event.target.value)}
                  />
                </div>
              </>
            )}
            <label className="flex items-start gap-2 text-sm">
              <input
                className="mt-0.5 size-4 shrink-0"
                type="checkbox"
                checked={confirmed}
                onChange={(event) => setConfirmed(event.target.checked)}
              />
              <span>{t("invoices.vietnameseEInvoice.reviewConfirmation")}</span>
            </label>
          </fieldset>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={pending} onClick={onClose}>
              {t("common.cancel")}
            </Button>
            <Button type="submit" disabled={pending || !value.success}>
              {pending ? t("common.saving") : t("invoices.vietnameseEInvoice.confirmReview")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
