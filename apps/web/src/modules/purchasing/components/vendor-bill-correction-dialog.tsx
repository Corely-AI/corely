import { useRef, useState, type FormEvent } from "react";
import { format } from "date-fns";
import { useTranslation } from "react-i18next";
import { useMutation } from "@tanstack/react-query";
import { createIdempotencyKey, normalizeError } from "@corely/api-client";
import type { VendorBillDto } from "@corely/contracts";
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
import { purchasingApi } from "@/lib/purchasing-api";

/** What is corrected: the whole bill (void by reversal) or one recorded payment. */
export type VendorBillCorrection = { kind: "bill" } | { kind: "payment"; paymentId: string };

const REASON_MAX_LENGTH = 300;

/**
 * Confirms a correction by reversal on a statutory ledger. The posted journal stays in the ledger
 * and a reversal entry is posted on the chosen date with the reason as its memo.
 */
export function VendorBillCorrectionDialog({
  bill,
  correction,
  onDismiss,
  onCorrected,
}: {
  bill: VendorBillDto;
  correction: VendorBillCorrection;
  onDismiss: () => void;
  onCorrected: (bill: VendorBillDto) => void;
}) {
  const { t } = useTranslation();
  const [reversalDate, setReversalDate] = useState(() => format(new Date(), "yyyy-MM-dd"));
  const [reason, setReason] = useState("");
  // The same intent (date + reason) retries with the same key, so a lost response is not doubled.
  const keys = useRef(new Map<string, string>());
  const keyFor = (intent: string) => {
    const key = keys.current.get(intent) ?? createIdempotencyKey();
    keys.current.set(intent, key);
    return key;
  };

  const correct = useMutation({
    mutationFn: (input: { reason: string; reversalDate: string }) => {
      const idempotencyKey = keyFor(JSON.stringify([correction, input]));
      return correction.kind === "bill"
        ? purchasingApi.voidVendorBill(bill.id, { ...input, idempotencyKey })
        : purchasingApi.reverseBillPayment({
            vendorBillId: bill.id,
            paymentId: correction.paymentId,
            ...input,
            idempotencyKey,
          });
    },
    onSuccess: onCorrected,
  });

  const copy =
    correction.kind === "bill"
      ? "correctBill"
      : bill.allowsExternalSettlement
        ? "removeExternalPayment"
        : "reversePayment";
  const trimmed = reason.trim();
  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!correct.isPending && trimmed && reversalDate) {
      correct.mutate({ reason: trimmed, reversalDate });
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !correct.isPending) {
          onDismiss();
        }
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t(`purchasing.vendorBills.correction.${copy}Title`)}</DialogTitle>
          <DialogDescription>
            {t(`purchasing.vendorBills.correction.${copy}Description`)}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} className="space-y-4">
          <fieldset className="space-y-4" disabled={correct.isPending}>
            <div className="space-y-2">
              <Label htmlFor="correction-date">
                {t("purchasing.vendorBills.correction.reversalDate")}
              </Label>
              <Input
                id="correction-date"
                type="date"
                required
                value={reversalDate}
                onChange={(event) => setReversalDate(event.target.value)}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="correction-reason">
                {t("purchasing.vendorBills.correction.reason")}
              </Label>
              <Textarea
                id="correction-reason"
                required
                maxLength={REASON_MAX_LENGTH}
                placeholder={t("purchasing.vendorBills.correction.reasonPlaceholder")}
                value={reason}
                onChange={(event) => setReason(event.target.value)}
              />
            </div>
          </fieldset>
          {correct.error && (
            <p role="alert" className="text-sm text-destructive">
              {normalizeError(correct.error).detail}
            </p>
          )}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={correct.isPending}
              onClick={onDismiss}
            >
              {t("common.cancel")}
            </Button>
            <Button
              type="submit"
              variant="destructive"
              disabled={correct.isPending || !trimmed || !reversalDate}
            >
              {t(
                correct.isPending
                  ? "common.saving"
                  : `purchasing.vendorBills.correction.${copy}Confirm`
              )}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** The "reverse payments first" hint and, while a correction is chosen, its confirm dialog. */
export function VendorBillCorrectionStatus({
  bill,
  paymentsFirst,
  correction,
  onClose,
}: {
  bill: VendorBillDto;
  paymentsFirst: boolean;
  correction: VendorBillCorrection | null;
  onClose: (corrected: boolean) => void;
}) {
  const { t } = useTranslation();
  return (
    <>
      {paymentsFirst && (
        <p className="text-sm text-muted-foreground">
          {t("purchasing.vendorBills.correction.paymentsFirst")}
        </p>
      )}
      {correction && (
        <VendorBillCorrectionDialog
          bill={bill}
          correction={correction}
          onDismiss={() => onClose(false)}
          onCorrected={() => onClose(true)}
        />
      )}
    </>
  );
}
