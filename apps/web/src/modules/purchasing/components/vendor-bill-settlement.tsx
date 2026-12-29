import type { VendorBillDto } from "@corely/contracts";
import { Badge, Button, Card, CardContent } from "@corely/ui";
import { useUiCopy } from "@corely/web-shared/shared/i18n/ui-copy";
import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { Link, useLocation } from "react-router-dom";
import { formatVendorBillMoney } from "../vendor-bill-money";

const paymentMethodLabels = {
  BANK_TRANSFER: "bank-transfer",
  CASH: "cash",
  CARD: "card",
  OTHER: "other",
} as const;

const journalPath = (id: string) => `/accounting/journal-entries/${encodeURIComponent(id)}`;

export function VendorBillSettlement({
  bill,
  canReadJournal,
  onReversePayment,
}: {
  bill: VendorBillDto;
  canReadJournal: boolean;
  /** Offered for active payments that can be corrected. */
  onReversePayment?: (paymentId: string) => void;
}) {
  const { t } = useTranslation();
  const paymentCopy = useUiCopy("ui.purchasing-recordbillpaymentpage");
  const journalId = canReadJournal ? bill.postedJournalEntryId : null;
  const payments = bill.payments ?? [];
  const { hash } = useLocation();
  const history = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (hash === "#payment-history" && payments.length) {
      history.current?.scrollIntoView();
    }
  }, [hash, payments.length]);
  const locale = t("common.locale");
  const dateFormatter = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "UTC" });

  if (!journalId && payments.length === 0) {
    return null;
  }

  return (
    <Card ref={history} id="payment-history" className="order-2 scroll-mt-24 lg:order-none">
      <CardContent className="space-y-4 p-6">
        <h2 className="text-lg font-semibold">{t("purchasing.vendorBills.settlement")}</h2>
        {journalId && (
          <Link className="text-sm text-primary hover:underline" to={journalPath(journalId)}>
            {t("purchasing.vendorBills.billJournal")}
          </Link>
        )}
        {payments.length > 0 && (
          <ul className="divide-y divide-border">
            {payments.map((payment) => (
              <li key={payment.id} className="space-y-1 py-3 last:pb-0">
                <div className="flex flex-wrap justify-between gap-1 text-sm">
                  <span className="flex items-center gap-2">
                    {paymentCopy(paymentMethodLabels[payment.method])}
                    {payment.reversedAt && (
                      <Badge variant="outline">
                        {t("purchasing.vendorBills.correction.reversed")}
                      </Badge>
                    )}
                  </span>
                  <strong className={payment.reversedAt ? "line-through opacity-70" : undefined}>
                    {formatVendorBillMoney(
                      payment.amountCents,
                      payment.currency,
                      locale,
                      bill.amountScale
                    )}
                  </strong>
                </div>
                <p className="text-sm text-muted-foreground">
                  {dateFormatter.format(new Date(payment.paymentDate))}
                </p>
                {payment.reference && (
                  <p className="break-words text-sm text-muted-foreground">{payment.reference}</p>
                )}
                {canReadJournal && payment.journalEntryId && (
                  <Link
                    className="text-sm text-primary hover:underline"
                    to={journalPath(payment.journalEntryId)}
                  >
                    {t("purchasing.vendorBills.paymentJournal")}
                  </Link>
                )}
                {payment.reversedAt && payment.reversalReason && (
                  <p className="break-words text-sm text-muted-foreground">
                    {payment.reversalReason}
                  </p>
                )}
                {canReadJournal && payment.reversalJournalEntryId && (
                  <Link
                    className="block text-sm text-primary hover:underline"
                    to={journalPath(payment.reversalJournalEntryId)}
                  >
                    {t("purchasing.vendorBills.correction.reversalJournal")}
                  </Link>
                )}
                {onReversePayment && !payment.reversedAt && (
                  <div className="pt-2">
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => onReversePayment(payment.id)}
                    >
                      {t(
                        bill.allowsExternalSettlement
                          ? "purchasing.vendorBills.correction.removeExternalPayment"
                          : "purchasing.vendorBills.correction.reversePayment"
                      )}
                    </Button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
