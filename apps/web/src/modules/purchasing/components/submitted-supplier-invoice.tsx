import { useTranslation } from "react-i18next";
import type {
  SubmittedSupplierInvoice as SupplierInvoice,
  SupplierInvoiceScheduleExceptions,
} from "@corely/contracts";
import { formatVendorBillMoney } from "../vendor-bill-money";

export function SubmittedSupplierInvoice({
  invoice,
  billTotal,
  billCurrency,
  billAmountScale,
  showPayment = true,
  print = false,
}: {
  invoice: SupplierInvoice;
  billTotal: number;
  billCurrency: string | null;
  billAmountScale?: 0 | null;
  showPayment?: boolean;
  print?: boolean;
}) {
  const { t, i18n } = useTranslation();
  const { details, currency, netCents } = invoice;
  const { payment } = details;
  const declaredTotal = netCents + (details.declaredVatCents ?? 0);
  const amountsDiffer =
    currency !== billCurrency || declaredTotal !== billTotal * (billAmountScale === 0 ? 100 : 1);
  const locale = i18n.resolvedLanguage ?? i18n.language;
  const label = (key: string) => t(`purchasing.supplierInvoice.details.${key}`);
  const money = (amount: number) => formatVendorBillMoney(amount, currency, locale, null);
  const fields = [
    [label("legalName"), details.legalName],
    [label("billingAddress"), details.billingAddress],
    [label("billingEmail"), details.billingEmail],
    [label("vatId"), details.vatId],
    [label("serviceFrom"), details.serviceFrom],
    [label("serviceTo"), details.serviceTo],
    [
      label("declaredVat"),
      details.declaredVatCents === undefined ? undefined : money(details.declaredVatCents),
    ],
    [label("declaredTotal"), money(declaredTotal)],
  ];
  const paymentFields = [
    [label("paymentMethod"), label(`methods.${payment.method}`)],
    ...(payment.method === "OTHER"
      ? [[label("instructions"), payment.instructions]]
      : [
          [label("bankName"), invoice.bankName],
          [label("bankCountry"), payment.bankCountry],
          [label("accountHolder"), payment.accountHolder],
          ...(payment.method === "IBAN"
            ? [[label("iban"), payment.iban]]
            : [
                [label("accountNumber"), payment.accountNumber],
                [label("routingCode"), payment.routingCode],
              ]),
          [label("swiftBic"), payment.swiftBic],
          [label("reference"), payment.reference],
        ]),
  ];
  const renderFields = (rows: (string | undefined)[][]) =>
    rows
      .filter(([, value]) => value)
      .map(([field, value]) => (
        <div key={field}>
          <dt className="text-sm text-muted-foreground">{field}</dt>
          <dd className="whitespace-pre-wrap break-words">{value}</dd>
        </div>
      ));
  const listClass = print ? "vendor-bill-print__details" : "grid gap-3 sm:grid-cols-2";
  const PaymentHeading = print ? "h2" : "h3";

  if (print && !amountsDiffer && !showPayment && !invoice.scheduleExceptions?.length) {
    return null;
  }

  return (
    <section className={print ? "vendor-bill-print__submission" : "space-y-3"}>
      {!print && (
        <>
          <h2 className="font-semibold">{label("submittedTitle")}</h2>
          <dl className={listClass}>{renderFields(fields)}</dl>
        </>
      )}
      {amountsDiffer && <p className="text-sm font-medium">{label("amountMismatch")}</p>}
      <RecurringInvoiceExceptions exceptions={invoice.scheduleExceptions} />
      {showPayment && (
        <div className={print ? "vendor-bill-print__payment" : "space-y-3"}>
          <PaymentHeading className="font-medium">{label("paymentTitle")}</PaymentHeading>
          <p className="text-sm">{label("verifyPayment")}</p>
          <dl className={listClass}>{renderFields(paymentFields)}</dl>
        </div>
      )}
    </section>
  );
}

export function RecurringInvoiceExceptions({
  exceptions,
}: {
  exceptions?: SupplierInvoiceScheduleExceptions;
}) {
  const { t } = useTranslation();
  if (!exceptions?.length) return null;
  return (
    <ul
      className="list-disc space-y-1 pl-5 text-sm font-medium"
      aria-label={t("purchasing.orderSchedules.invoiceExceptions")}
    >
      {exceptions.map((exception) => (
        <li key={exception}>{t(`purchasing.orderSchedules.exceptions.${exception}`)}</li>
      ))}
    </ul>
  );
}
