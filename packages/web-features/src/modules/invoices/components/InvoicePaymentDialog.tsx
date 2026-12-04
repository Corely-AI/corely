import React from "react";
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
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@corely/ui";
import { currencyMinorUnitDigits, invoiceAmountLimit } from "@corely/contracts";
import { formatMinorUnitMoney } from "@corely/web-shared/shared/lib/formatters";
import { formatMinorUnitDecimal } from "@corely/web-shared/shared/lib/money-amount";

export type SettlementKind = "payment" | "credit";

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  paymentAmount: string;
  paymentDate: string;
  paymentNote: string;
  settlementKind: SettlementKind;
  creditReference: string;
  onPaymentAmountChange: (value: string) => void;
  onPaymentDateChange: (value: string) => void;
  onPaymentNoteChange: (value: string) => void;
  onSettlementKindChange: (value: SettlementKind) => void;
  onCreditReferenceChange: (value: string) => void;
  onSave: () => void;
  isProcessing: boolean;
  dueCents: number;
  locale: string;
  currency: string;
};

export function InvoicePaymentDialog({
  open,
  onOpenChange,
  paymentAmount,
  paymentDate,
  paymentNote,
  settlementKind,
  creditReference,
  onPaymentAmountChange,
  onPaymentDateChange,
  onPaymentNoteChange,
  onSettlementKindChange,
  onCreditReferenceChange,
  onSave,
  isProcessing,
  dueCents,
  locale,
  currency,
}: Props) {
  const { t } = useTranslation();
  const digits = currencyMinorUnitDigits(currency);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("invoices.receivables.recordSettlement")}</DialogTitle>
          <DialogDescription>{t("invoices.receivables.settlementHint")}</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="settlement-kind">{t("invoices.receivables.settlementKind")}</Label>
            <Select
              value={settlementKind}
              onValueChange={(value) =>
                onSettlementKindChange(value === "credit" ? "credit" : "payment")
              }
            >
              <SelectTrigger id="settlement-kind">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="payment">{t("invoices.receivables.payment")}</SelectItem>
                <SelectItem value="credit">{t("invoices.receivables.credit")}</SelectItem>
              </SelectContent>
            </Select>
          </div>
          {settlementKind === "credit" && (
            <div className="space-y-2">
              <Label htmlFor="credit-reference">{t("invoices.receivables.creditReference")}</Label>
              <Input
                id="credit-reference"
                value={creditReference}
                maxLength={200}
                onChange={(e) => onCreditReferenceChange(e.target.value)}
                required
              />
            </div>
          )}
          <div className="space-y-2">
            <Label htmlFor="payment-amount">{t("common.amount")}</Label>
            <Input
              id="payment-amount"
              type="number"
              step={10 ** -digits}
              inputMode={digits === 0 ? "numeric" : "decimal"}
              min="0"
              max={formatMinorUnitDecimal(Math.min(dueCents, invoiceAmountLimit(currency)), digits)}
              value={paymentAmount}
              onChange={(e) => onPaymentAmountChange(e.target.value)}
            />
            <p className="text-xs text-muted-foreground">
              {t("invoices.payments.dueAmount", {
                amount: formatMinorUnitMoney(dueCents, locale, currency),
              })}
            </p>
          </div>
          <div className="space-y-2">
            <Label htmlFor="payment-date">{t("common.date")}</Label>
            <Input
              id="payment-date"
              type="date"
              value={paymentDate}
              onChange={(e) => onPaymentDateChange(e.target.value)}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="payment-note">{t("common.noteOptional")}</Label>
            <Input
              id="payment-note"
              value={paymentNote}
              onChange={(e) => onPaymentNoteChange(e.target.value)}
              placeholder={
                settlementKind === "payment" ? t("invoices.payments.notePlaceholder") : undefined
              }
            />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t("common.cancel")}
          </Button>
          <Button
            onClick={onSave}
            disabled={isProcessing || (settlementKind === "credit" && !creditReference.trim())}
          >
            {isProcessing ? t("common.saving") : t("common.save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
