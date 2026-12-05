import type { VendorBillDto } from "@corely/contracts";
import { Card, CardContent } from "@corely/ui";
import { useUiCopy } from "@corely/web-shared/shared/i18n/ui-copy";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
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
}: {
  bill: VendorBillDto;
  canReadJournal: boolean;
}) {
  const { t } = useTranslation();
  const paymentCopy = useUiCopy("ui.purchasing-recordbillpaymentpage");
  const journalId = canReadJournal ? bill.postedJournalEntryId : null;
  const payments = bill.payments ?? [];
  const locale = t("common.locale");
  const dateFormatter = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "UTC" });

  if (!journalId && payments.length === 0) {
    return null;
  }

  return (
    <Card className="order-2 lg:order-none">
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
                  <span>{paymentCopy(paymentMethodLabels[payment.method])}</span>
                  <strong>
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
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
