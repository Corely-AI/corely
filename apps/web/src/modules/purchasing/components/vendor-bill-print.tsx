import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import type { VendorBillDto, WorkspaceDto } from "@corely/contracts";
import { formatVendorBillMoney } from "../vendor-bill-money";
import { RecurringInvoiceExceptions, SubmittedSupplierInvoice } from "./submitted-supplier-invoice";
import "./vendor-bill-print.css";

export function VendorBillPrint({
  bill,
  workspace,
}: {
  bill: VendorBillDto;
  workspace: Pick<WorkspaceDto, "name" | "legalName" | "email" | "address"> | null;
}) {
  const { t, i18n } = useTranslation();
  const locale = i18n.resolvedLanguage ?? i18n.language;
  const dateFormatter = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "UTC" });
  const quantityFormatter = new Intl.NumberFormat(locale, { maximumSignificantDigits: 16 });
  const date = (value: string | null) => (value ? dateFormatter.format(new Date(value)) : "—");
  const money = (value: number) =>
    formatVendorBillMoney(value, bill.currency, locale, bill.amountScale);
  const companyName = workspace?.legalName?.trim() || workspace?.name;
  const isVoid = bill.status === "VOID";
  const companyEmail = workspace?.email?.trim();
  const supplierDetails = bill.supplierInvoiceDetails?.details;
  const address = workspace?.address;
  const companyAddress = [
    address?.line1?.trim(),
    address?.line2?.trim(),
    [address?.postalCode?.trim(), address?.city?.trim()].filter(Boolean).join(" "),
    address?.countryCode,
  ]
    .filter(Boolean)
    .join(", ");

  const fields = [
    [t("purchasing.fields.billNumber"), bill.billNumber ?? "—"],
    [t("purchasing.fields.billDate"), date(bill.billDate)],
    [t("purchasing.fields.dueDate"), date(bill.dueDate)],
  ];
  const amounts = [
    ["subtotal", bill.totals.subtotalCents],
    ["tax", bill.totals.taxCents],
    ["total", bill.totals.totalCents],
    ["paid", bill.totals.paidCents],
  ] as const;

  return createPortal(
    <article className="vendor-bill-print" lang={locale}>
      {(companyName || companyEmail || companyAddress) && (
        <header className="vendor-bill-print__company">
          <div className="vendor-bill-print__buyer-label">{t("invoices.billedTo")}</div>
          {companyName && <h1>{companyName}</h1>}
          {companyEmail && <p>{companyEmail}</p>}
          {companyAddress && <address>{companyAddress}</address>}
        </header>
      )}

      <div className="vendor-bill-print__summary">
        <dl className="vendor-bill-print__supplier-name">
          <dt>{t("purchasing.fields.supplier")}</dt>
          <dd>{bill.supplierName ?? bill.supplierPartyId ?? "—"}</dd>
          {supplierDetails && (
            <dd className="vendor-bill-print__supplier-contact">
              <address>{supplierDetails.billingAddress}</address>
              <p>{supplierDetails.billingEmail}</p>
            </dd>
          )}
        </dl>
        <dl className="vendor-bill-print__metadata">
          {fields.map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
          {!isVoid && bill.currency && (
            <div className="vendor-bill-print__balance">
              <dt>{`${t("purchasing.vendorBills.amounts.due")} (${bill.currency})`}</dt>
              <dd>{money(bill.totals.dueCents)}</dd>
            </div>
          )}
        </dl>
      </div>

      {bill.lineItems.length > 0 && (
        <table>
          <caption>{t("purchasing.fields.lineItems")}</caption>
          <thead>
            <tr>
              <th scope="col">{t("purchasing.invoiceEmail.lineDescription")}</th>
              <th scope="col">{t("purchasing.invoiceEmail.lineQuantity")}</th>
              <th scope="col">
                {t("purchasing.supplierInvoice.unitPrice", { currency: bill.currency ?? "—" })}
              </th>
              <th scope="col">{t("common.amount")}</th>
            </tr>
          </thead>
          <tbody>
            {bill.lineItems.map((line) => (
              <tr key={line.id}>
                <td>{line.description}</td>
                <td>{quantityFormatter.format(line.quantity)}</td>
                <td>{money(line.unitCostCents)}</td>
                <td>{money(line.quantity * line.unitCostCents)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <dl className="vendor-bill-print__amounts">
        {amounts.map(([key, value]) => (
          <div key={key} className={key === "total" ? "vendor-bill-print__total" : undefined}>
            <dt>{t(`purchasing.vendorBills.amounts.${key}`)}</dt>
            <dd>{money(value)}</dd>
          </div>
        ))}
        {!isVoid && (
          <div>
            <dt>{t("purchasing.vendorBills.amounts.due")}</dt>
            <dd>{money(bill.totals.dueCents)}</dd>
          </div>
        )}
      </dl>

      <RecurringInvoiceExceptions exceptions={bill.scheduleExceptions} />
      {bill.supplierInvoiceDetails && (
        <SubmittedSupplierInvoice
          invoice={bill.supplierInvoiceDetails}
          billTotal={bill.totals.totalCents}
          billCurrency={bill.currency}
          billAmountScale={bill.amountScale}
          showPayment={!isVoid}
          print
        />
      )}

      {bill.notes && (
        <section className="vendor-bill-print__notes-section">
          <h2>{t("common.notes")}</h2>
          <p className="vendor-bill-print__notes">{bill.notes}</p>
        </section>
      )}
    </article>,
    document.body
  );
}
