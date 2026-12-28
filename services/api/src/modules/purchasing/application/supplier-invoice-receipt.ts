import type { SubmitSupplierInvoiceInput } from "@corely/contracts";

const escapeHtml = (value: string) =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");

export function renderSupplierInvoiceReceipt(
  input: SubmitSupplierInvoiceInput,
  order: { poNumber: string | null; currency: string },
  originalFilename?: string
) {
  const { details } = input;
  const formatter = new Intl.NumberFormat("en", {
    maximumFractionDigits: 2,
    minimumFractionDigits: order.currency === "VND" ? 0 : 2,
  });
  const money = (cents: number) => `${order.currency} ${formatter.format(cents / 100)}`;
  const fields: [string, string | undefined | null][] = [
    ["Invoice number", input.billNumber],
    ["Purchase order", order.poNumber],
    ["Invoice date", input.billDate],
    ["Due date", input.dueDate],
    ["Supplier", details?.legalName],
    ["Billing address", details?.billingAddress],
    ["Billing email", details?.billingEmail],
    ["VAT ID", details?.vatId],
    ["Service from", details?.serviceFrom],
    ["Service to", details?.serviceTo],
    ["Original file", originalFilename],
    ["Notes", input.notes],
  ];
  const payment = details?.payment;
  if (payment?.method === "OTHER") {
    fields.push(["Payment method", "Other"]);
  } else if (payment) {
    const account = payment.method === "IBAN" ? payment.iban : payment.accountNumber;
    const compactAccount = account.replace(/\s/g, "");
    fields.push(
      ["Payment method", payment.method === "IBAN" ? "IBAN bank transfer" : "Bank transfer"],
      ["Bank name", input.bankName],
      ["Bank country", payment.bankCountry],
      ["Account holder", payment.accountHolder],
      [
        payment.method === "IBAN" ? "IBAN" : "Account number",
        compactAccount.length > 4 ? `Ending in ${compactAccount.slice(-4)}` : "Hidden",
      ],
      ["SWIFT/BIC", payment.swiftBic],
      ["Payment reference", payment.reference]
    );
  }
  const lineHeadings = ["Description", "Quantity", "Unit price", "Amount"];
  const lines = input.lineItems.map(({ description, quantity, unitCostCents }) => [
    description,
    String(quantity),
    money(unitCostCents),
    money(quantity * unitCostCents),
  ]);
  const subtotal = input.lineItems.reduce(
    (sum, line) => sum + line.quantity * line.unitCostCents,
    0
  );
  const vat = details?.declaredVatCents;
  const totals: [string, string][] = [["Subtotal", money(subtotal)]];
  if (vat !== undefined) {
    totals.push(["Submitted VAT", money(vat)]);
  }
  totals.push(["Submitted total", money(subtotal + (vat ?? 0))]);
  const summary = fields.filter((row): row is [string, string] => Boolean(row[1]));
  const confirmation = "We received your invoice. It is awaiting review by the buyer.";
  const summaryTable = (rows: [string, string][]) =>
    `<table cellpadding="4"><tbody>${rows
      .map(
        ([label, value]) =>
          `<tr><th scope="row" align="left">${label}</th><td>${escapeHtml(value)}</td></tr>`
      )
      .join("")}</tbody></table>`;
  return {
    text: [
      confirmation,
      summary.map(([label, value]) => `${label}: ${value}`).join("\n"),
      [lineHeadings, ...lines].map((line) => line.join(" | ")).join("\n"),
      totals.map(([label, value]) => `${label}: ${value}`).join("\n"),
    ].join("\n\n"),
    html: [
      '<div style="max-width:640px;margin:auto;font:15px/1.5 Arial,sans-serif;color:#20242a;overflow-wrap:anywhere">',
      `<p>${confirmation}</p>`,
      summaryTable(summary),
      `<h2 style="font-size:18px">Invoice items</h2><table cellpadding="5" style="width:100%;margin-bottom:12px"><thead><tr style="background:#edf5fa">${lineHeadings
        .map((heading) => `<th scope="col" align="left">${heading}</th>`)
        .join("")}</tr></thead><tbody>${lines
        .map((line) => `<tr>${line.map((value) => `<td>${escapeHtml(value)}</td>`).join("")}</tr>`)
        .join("")}</tbody></table>`,
      summaryTable(totals),
      "</div>",
    ].join(""),
  };
}
