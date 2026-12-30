import type { TFunction } from "i18next";

const fieldByPath = {
  billNumber: ["supplier-bill-number", "billNumber"],
  billDate: ["supplier-bill-date", "billDate"],
  dueDate: ["supplier-due-date", "dueDate"],
  notes: ["supplier-notes", "notes"],
  bankName: ["bankName", "bankName"],
  file: ["supplier-original", "originalFormat"],
  "details.legalName": ["legalName", "legalName"],
  "details.billingAddress": ["billingAddress", "billingAddress"],
  "details.billingEmail": ["billingEmail", "billingEmail"],
  "details.vatId": ["vatId", "vatId"],
  "details.serviceFrom": ["serviceFrom", "serviceFrom"],
  "details.serviceTo": ["serviceTo", "serviceTo"],
  "details.declaredVatCents": ["declaredVat", "decimal"],
  "details.payment": ["payment-method", "paymentMethod"],
  "details.payment.method": ["payment-method", "paymentMethod"],
  "details.payment.bankCountry": ["bankCountry", "bankCountry"],
  "details.payment.accountHolder": ["accountHolder", "accountHolder"],
  "details.payment.iban": ["iban", "iban"],
  "details.payment.swiftBic": ["swiftBic", "swiftBic"],
  "details.payment.reference": ["reference", "reference"],
  "details.payment.accountNumber": ["accountNumber", "accountNumber"],
  "details.payment.routingCode": ["routingCode", "routingCode"],
  "details.payment.instructions": ["instructions", "instructions"],
} as const;

const lineFieldByPath = {
  description: ["description", "description"],
  quantity: ["quantity", "quantity"],
  unitCostCents: ["price", "decimal"],
} as const;

const specificErrors = new Set([
  "amountLimit",
  "totalLimit",
  "wideMoneyUnavailable",
  "originalSize",
  "originalFormat",
  "originalUnreadable",
  "originalXml",
  "originalXmlFormat",
]);

export function invoiceFieldErrors(
  issues: readonly { path: readonly (string | number)[]; code?: string }[],
  lines: readonly { id: string }[],
  t: TFunction,
  amountLimit: string
) {
  const errors: Record<string, string> = {};
  for (const { path, code } of issues) {
    let field: readonly [string, string] | undefined;
    if (path[0] === "lineItems") {
      const line = lines[path.length === 1 ? 0 : Number(path[1])];
      const key = path.length === 1 ? "unitCostCents" : String(path[2]);
      if (line && Object.prototype.hasOwnProperty.call(lineFieldByPath, key)) {
        const [prefix, message] = lineFieldByPath[key as keyof typeof lineFieldByPath];
        field = [`${prefix}-${line.id}`, message];
      }
    } else {
      const key = path.join(".");
      if (Object.prototype.hasOwnProperty.call(fieldByPath, key)) {
        field = fieldByPath[key as keyof typeof fieldByPath];
      }
    }
    if (field) {
      const [id, defaultMessage] = field;
      const message =
        code && specificErrors.has(code)
          ? code
          : code === "too_big" && defaultMessage === "decimal"
            ? "amountLimit"
            : defaultMessage;
      errors[id] ??= t(`purchasing.supplierInvoice.validation.${message}`, { limit: amountLimit });
    }
  }
  return errors;
}
