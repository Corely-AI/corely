import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button, Input, Label } from "@corely/ui";
import type { SupplierInvoicePaymentPrefill } from "@corely/contracts";

type PaymentMethod = SupplierInvoicePaymentPrefill["method"];
type FieldErrors = Readonly<Record<string, string>>;

export function invoiceErrorProps(id: string, message?: string, hintId?: string) {
  return {
    "aria-invalid": message ? true : undefined,
    "aria-describedby": [message && `${id}-error`, hintId].filter(Boolean).join(" ") || undefined,
  };
}

export function InvoiceFieldError({ id, message }: { id: string; message?: string | undefined }) {
  return message ? (
    <p id={`${id}-error`} className="text-sm text-red-700 dark:text-red-300">
      {message}
    </p>
  ) : null;
}

function Field({
  name,
  label,
  maxLength,
  defaultValue,
  type = "text",
  required = false,
  errors,
}: {
  name: string;
  label: string;
  maxLength?: number;
  defaultValue?: string;
  type?: "email" | "text" | "date";
  required?: boolean;
  errors: FieldErrors;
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
        {...invoiceErrorProps(name, errors[name])}
      />
      <InvoiceFieldError id={name} message={errors[name]} />
    </div>
  );
}

export function SupplierBillingFields({
  supplierName,
  billingAddress,
  billingEmail,
  vatId,
  errors,
}: {
  supplierName?: string;
  billingAddress?: string;
  billingEmail?: string;
  vatId?: string;
  errors: FieldErrors;
}) {
  const { t } = useTranslation();
  return (
    <section className="space-y-3">
      <h2 className="font-semibold">{t("purchasing.supplierInvoice.details.billingTitle")}</h2>
      <Field
        name="legalName"
        errors={errors}
        label={t("purchasing.supplierInvoice.details.legalName")}
        maxLength={200}
        defaultValue={supplierName}
        required
      />
      <Field
        name="billingAddress"
        errors={errors}
        label={t("purchasing.supplierInvoice.details.billingAddress")}
        maxLength={500}
        defaultValue={billingAddress}
        required
      />
      <div className="grid gap-3 sm:grid-cols-2">
        <Field
          name="billingEmail"
          errors={errors}
          label={t("purchasing.supplierInvoice.details.billingEmail")}
          type="email"
          maxLength={254}
          defaultValue={billingEmail}
          required
        />
        <Field
          name="vatId"
          errors={errors}
          label={t("purchasing.supplierInvoice.details.vatId")}
          maxLength={60}
          defaultValue={vatId}
        />
      </div>
    </section>
  );
}

export function SupplierInvoiceOriginalFields({
  currency,
  errors,
  onRemove,
}: {
  currency: string;
  errors: FieldErrors;
  onRemove: () => void;
}) {
  const { t } = useTranslation();
  const fileInput = useRef<HTMLInputElement>(null);
  const [hasFile, setHasFile] = useState(false);
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <Field
        name="serviceFrom"
        errors={errors}
        label={t("purchasing.supplierInvoice.details.serviceFrom")}
        type="date"
      />
      <Field
        name="serviceTo"
        errors={errors}
        label={t("purchasing.supplierInvoice.details.serviceTo")}
        type="date"
      />
      <Field
        name="declaredVat"
        errors={errors}
        label={t("purchasing.supplierInvoice.details.declaredVatInput", { currency })}
      />
      <div className="space-y-1">
        <Label htmlFor="supplier-original">
          {t("purchasing.supplierInvoice.details.original")}
        </Label>
        <Input
          id="supplier-original"
          name="file"
          type="file"
          ref={fileInput}
          accept=".pdf,.jpg,.jpeg,.png,.xml"
          onChange={(event) => setHasFile(Boolean(event.currentTarget.files?.length))}
          {...invoiceErrorProps(
            "supplier-original",
            errors["supplier-original"],
            "supplier-original-hint"
          )}
        />
        <InvoiceFieldError id="supplier-original" message={errors["supplier-original"]} />
        <p id="supplier-original-hint" className="text-sm text-muted-foreground">
          {t("purchasing.supplierInvoice.details.originalHint")}
        </p>
        {hasFile && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              if (fileInput.current) {
                fileInput.current.value = "";
                fileInput.current.focus();
              }
              setHasFile(false);
              onRemove();
            }}
          >
            {t("purchasing.supplierInvoice.details.removeOriginal")}
          </Button>
        )}
      </div>
    </div>
  );
}

export function SupplierPaymentFields({
  errors,
  payment,
  bankName,
}: {
  errors: FieldErrors;
  payment?: SupplierInvoicePaymentPrefill;
  bankName?: string;
}) {
  const { t } = useTranslation();
  const [method, setMethod] = useState<PaymentMethod>(payment?.method ?? "IBAN");
  const bank = payment?.method === method && payment.method !== "OTHER" ? payment : undefined;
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
            className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring aria-[invalid=true]:border-destructive"
            value={method}
            {...invoiceErrorProps("payment-method", errors["payment-method"])}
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
          <InvoiceFieldError id="payment-method" message={errors["payment-method"]} />
        </div>
        {method === "OTHER" ? (
          <Field
            name="instructions"
            errors={errors}
            label={t("purchasing.supplierInvoice.details.instructions")}
            maxLength={500}
            required
          />
        ) : (
          <>
            <Field
              name="bankCountry"
              errors={errors}
              label={t("purchasing.supplierInvoice.details.bankCountry")}
              maxLength={80}
              defaultValue={bank?.bankCountry}
              required
            />
            <Field
              name="bankName"
              errors={errors}
              label={t("purchasing.supplierInvoice.details.bankNameInput")}
              maxLength={160}
              defaultValue={bank ? bankName : undefined}
            />
            <Field
              name="accountHolder"
              errors={errors}
              label={t("purchasing.supplierInvoice.details.accountHolder")}
              maxLength={160}
              defaultValue={bank?.accountHolder}
              required
            />
            {method === "IBAN" ? (
              <Field
                key="iban"
                name="iban"
                errors={errors}
                label={t("purchasing.supplierInvoice.details.iban")}
                maxLength={42}
                defaultValue={bank?.method === "IBAN" ? bank.iban : undefined}
                required
              />
            ) : (
              <>
                <Field
                  key="accountNumber"
                  name="accountNumber"
                  errors={errors}
                  label={t("purchasing.supplierInvoice.details.accountNumber")}
                  maxLength={64}
                  defaultValue={bank?.method === "LOCAL" ? bank.accountNumber : undefined}
                  required
                />
                <Field
                  name="routingCode"
                  errors={errors}
                  label={t("purchasing.supplierInvoice.details.routingCode")}
                  maxLength={64}
                  defaultValue={bank?.method === "LOCAL" ? bank.routingCode : undefined}
                />
              </>
            )}
            <Field
              name="swiftBic"
              errors={errors}
              label={t("purchasing.supplierInvoice.details.swiftBic")}
              maxLength={11}
              defaultValue={bank?.swiftBic}
            />
            <Field
              name="reference"
              errors={errors}
              label={t("purchasing.supplierInvoice.details.reference")}
              maxLength={140}
            />
          </>
        )}
      </div>
    </section>
  );
}
