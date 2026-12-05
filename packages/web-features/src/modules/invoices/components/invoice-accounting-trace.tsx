import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Card, CardContent } from "@corely/ui";
import type { InvoiceDto, InvoiceJournalLink } from "@corely/contracts";
import { hasPermission, useEffectivePermissions } from "@corely/web-shared/shared/lib/permissions";
import { formatMinorUnitMoney } from "@corely/web-shared/shared/lib/formatters";
import { useInvoiceRuntime } from "../invoice-runtime";
import { InvoiceAccountingCorrectionDialog } from "./invoice-accounting-correction-dialog";

function BackofficeJournalLink({
  id,
  entryNumber,
}: Pick<InvoiceJournalLink, "id" | "entryNumber">) {
  const permissions = useEffectivePermissions();
  return id && hasPermission(permissions.data?.permissions, "accounting.ledger.read") ? (
    <Link
      className="font-medium text-primary underline-offset-4 hover:underline"
      to={`/accounting/journal-entries/${encodeURIComponent(id)}`}
    >
      {entryNumber}
    </Link>
  ) : (
    entryNumber
  );
}

export function InvoiceAccountingTrace({
  invoice,
  locale,
  onCloseCorrection,
}: {
  invoice: InvoiceDto;
  locale: string;
  onCloseCorrection?: () => void;
}) {
  const { t } = useTranslation();
  const runtime = useInvoiceRuntime();
  const trace = invoice.accountingTrace;
  if (!trace) {
    return null;
  }
  const date = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "UTC" });
  const rows: { label: string; journal: InvoiceJournalLink; amount?: string }[] = [
    { label: t("invoices.accounting.saleJournal"), journal: trace.invoice },
    ...trace.receipts.map(({ paymentId, journal }) => {
      const payment = invoice.payments?.find(({ id }) => id === paymentId);
      const channel = payment?.receiptChannel;
      return {
        label: channel
          ? t(`invoices.accounting.${channel}Receipt`)
          : t("invoices.accounting.receiptJournal"),
        journal,
        amount: payment && formatMinorUnitMoney(payment.amountCents, locale, invoice.currency),
      };
    }),
    ...(trace.reversal
      ? [{ label: t("invoices.accounting.correctionJournal"), journal: trace.reversal }]
      : []),
  ];

  return (
    <>
      <Card>
        <CardContent className="pt-6">
          <section aria-labelledby="invoice-accounting-heading">
            <h2 id="invoice-accounting-heading" className="font-semibold">
              {t("invoices.accounting.journalEntries")}
            </h2>
            <dl className="mt-2 divide-y divide-border text-sm">
              {rows.map(({ label, journal, amount }) => (
                <div
                  key={journal.id}
                  className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-2"
                >
                  <dt>
                    {label}
                    {amount ? ` · ${amount}` : ""}
                  </dt>
                  <dd className="flex flex-wrap items-baseline gap-x-3">
                    {runtime ? (
                      journal.entryNumber
                    ) : (
                      <BackofficeJournalLink id={journal.id} entryNumber={journal.entryNumber} />
                    )}
                    <time className="text-muted-foreground" dateTime={journal.postingDate}>
                      {date.format(new Date(journal.postingDate))}
                    </time>
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        </CardContent>
      </Card>
      {onCloseCorrection && (
        <InvoiceAccountingCorrectionDialog invoice={invoice} onClose={onCloseCorrection} />
      )}
    </>
  );
}
