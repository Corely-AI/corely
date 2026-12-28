import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Input, Label } from "@corely/ui";
import type { SupplierInvoiceDetails } from "@corely/contracts";

type PaymentMethod = SupplierInvoiceDetails["payment"]["method"];

function Field({
  name,
  label,
  maxLength,
  defaultValue,
  type = "text",
  required = false,
}: {
  name: string;
  label: string;
  maxLength?: number;
  defaultValue?: string;
  type?: "email" | "text" | "date";
  required?: boolean;
}) {
  return (
    <div className="space-y-1">
      <Label htmlFor={name}>{label}</Label>
      <Input
        id={name}
        name={name}
        type={type}
        className={type === "date" ? "dark:[color-scheme:dark]" : undefined}
        maxLength={maxLength}
        defaultValue={defaultValue}
        required={required}
      />
    </div>
  );
}

export function SupplierBillingFields({
  supplierName,
  billingAddress,
  billingEmail,
  vatId,
}: {
  supplierName?: string;
  billingAddress?: string;
  billingEmail?: string;
  vatId?: string;
}) {
  const { t } = useTranslation();
  return (
    <section className="space-y-3">
      <h2 className="font-semibold">{t("purchasing.supplierInvoice.details.billingTitle")}</h2>
      <Field
        name="legalName"
        label={t("purchasing.supplierInvoice.details.legalName")}
        maxLength={200}
        defaultValue={supplierName}
        required
      />
      <Field
        name="billingAddress"
        label={t("purchasing.supplierInvoice.details.billingAddress")}
        maxLength={500}
        defaultValue={billingAddress}
        required
      />
      <div className="grid gap-3 sm:grid-cols-2">
        <Field
          name="billingEmail"
          label={t("purchasing.supplierInvoice.details.billingEmail")}
          type="email"
          maxLength={254}
          defaultValue={billingEmail}
          required
        />
        <Field
          name="vatId"
          label={t("purchasing.supplierInvoice.details.vatId")}
          maxLength={60}
          defaultValue={vatId}
        />
      </div>
    </section>
  );
}

export function SupplierInvoiceOriginalFields({ currency }: { currency: string }) {
  const { t } = useTranslation();
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <Field
        name="serviceFrom"
        label={t("purchasing.supplierInvoice.details.serviceFrom")}
        type="date"
      />
      <Field
        name="serviceTo"
        label={t("purchasing.supplierInvoice.details.serviceTo")}
        type="date"
      />
      <Field
        name="declaredVat"
        label={t("purchasing.supplierInvoice.details.declaredVatInput", { currency })}
        maxLength={12}
      />
      <div className="space-y-1">
        <Label htmlFor="supplier-original">
          {t("purchasing.supplierInvoice.details.original")}
        </Label>
        <Input
          id="supplier-original"
          name="file"
          type="file"
          accept=".pdf,.jpg,.jpeg,.png,.xml"
          required
        />
        <p className="text-sm text-muted-foreground">
          {t("purchasing.supplierInvoice.details.originalHint")}
        </p>
      </div>
    </div>
  );
}

export function SupplierPaymentFields() {
  const { t } = useTranslation();
  const [method, setMethod] = useState<PaymentMethod>("IBAN");
  return (
    <section className="space-y-3">
      <h2 className="font-semibold">{t("purchasing.supplierInvoice.details.paymentTitle")}</h2>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1">
          <Label htmlFor="payment-method">
            {t("purchasing.supplierInvoice.details.paymentMethod")}
          </Label>
          <select
            id="payment-method"
            name="paymentMethod"
            className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring"
            value={method}
            onChange={(event) => {
              const next = event.target.value;
              if (next === "IBAN" || next === "LOCAL" || next === "OTHER") {
                setMethod(next);
              }
            }}
          >
            <option value="IBAN">{t("purchasing.supplierInvoice.details.methods.IBAN")}</option>
            <option value="LOCAL">{t("purchasing.supplierInvoice.details.methods.LOCAL")}</option>
            <option value="OTHER">{t("purchasing.supplierInvoice.details.methods.OTHER")}</option>
          </select>
        </div>
        {method === "OTHER" ? (
          <Field
            name="instructions"
            label={t("purchasing.supplierInvoice.details.instructions")}
            maxLength={500}
            required
          />
        ) : (
          <>
            <Field
              name="bankCountry"
              label={t("purchasing.supplierInvoice.details.bankCountry")}
              maxLength={80}
              required
            />
            <Field
              name="bankName"
              label={t("purchasing.supplierInvoice.details.bankNameInput")}
              maxLength={160}
            />
            <Field
              name="accountHolder"
              label={t("purchasing.supplierInvoice.details.accountHolder")}
              maxLength={160}
              required
            />
            {method === "IBAN" ? (
              <Field
                key="iban"
                name="iban"
                label={t("purchasing.supplierInvoice.details.iban")}
                maxLength={42}
                required
              />
            ) : (
              <>
                <Field
                  key="accountNumber"
                  name="accountNumber"
                  label={t("purchasing.supplierInvoice.details.accountNumber")}
                  maxLength={64}
                  required
                />
                <Field
                  name="routingCode"
                  label={t("purchasing.supplierInvoice.details.routingCode")}
                  maxLength={64}
                />
              </>
            )}
            <Field
              name="swiftBic"
              label={t("purchasing.supplierInvoice.details.swiftBic")}
              maxLength={11}
            />
            <Field
              name="reference"
              label={t("purchasing.supplierInvoice.details.reference")}
              maxLength={140}
            />
          </>
        )}
      </div>
    </section>
  );
}
