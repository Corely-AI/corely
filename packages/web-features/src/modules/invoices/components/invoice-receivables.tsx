import { useTranslation } from "react-i18next";
import { Card, CardContent } from "@corely/ui";
import { formatMinorUnitMoney } from "@corely/web-shared/shared/lib/formatters";
import type { InvoiceDto } from "@corely/contracts";

export function InvoiceReceivables({ invoice, locale }: { invoice: InvoiceDto; locale: string }) {
  const { t } = useTranslation();
  if (invoice.status === "DRAFT") {
    return null;
  }

  const money = (amount: number) => formatMinorUnitMoney(amount, locale, invoice.currency);
  const deliveryTime = new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: invoice.receivablesTimeZone ?? "UTC",
  });
  const localCalendarDate = new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeZone: "UTC",
  });
  const deliveries = invoice.emailDeliveries ?? [];

  return (
    <Card>
      <CardContent className="grid gap-6 pt-6 md:grid-cols-2">
        <section aria-labelledby="invoice-balance-heading">
          <h2 id="invoice-balance-heading" className="font-semibold">
            {t("invoices.receivables.balance")}
          </h2>
          <dl className="mt-3 space-y-2 text-sm">
            <div className="flex justify-between gap-4 font-semibold">
              <dt>{t("invoices.receivables.outstanding")}</dt>
              <dd>{money(invoice.status === "CANCELED" ? 0 : invoice.totals.dueCents)}</dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt>{t("invoices.receivables.paid")}</dt>
              <dd>{money(invoice.totals.paidCents)}</dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt>{t("invoices.receivables.credited")}</dt>
              <dd>{money(invoice.totals.creditedCents ?? 0)}</dd>
            </div>
          </dl>

          {!!invoice.credits?.length && (
            <ul className="mt-3 space-y-1 border-t pt-3 text-sm text-muted-foreground">
              {invoice.credits.map((credit) => (
                <li key={credit.id} className="flex flex-wrap justify-between gap-x-4">
                  <span className="break-all">{credit.reference}</span>
                  <span>
                    {money(credit.amountCents)} ·{" "}
                    {localCalendarDate.format(new Date(credit.appliedAt))}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section aria-labelledby="invoice-email-deliveries-heading">
          <h2 id="invoice-email-deliveries-heading" className="font-semibold">
            {t("invoices.receivables.delivery")}
          </h2>
          {deliveries.length ? (
            <ul className="mt-2 divide-y divide-border">
              {deliveries.map((delivery) => (
                <li key={delivery.id} className="min-w-0 py-2 text-sm first:pt-1">
                  <span className="block break-all">{delivery.to}</span>
                  <span className="text-muted-foreground">
                    {t("invoices.receivables.deliveryStatus." + delivery.status)} ·{" "}
                    {deliveryTime.format(new Date(delivery.updatedAt))}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-3 text-sm text-muted-foreground">
              {t("invoices.receivables.noDeliveries")}
            </p>
          )}
        </section>
      </CardContent>
    </Card>
  );
}
