import { useEffect, useRef, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import {
  checkSupplierInvoiceAmounts,
  supplierInvoiceAmountLimit,
  SUPPLIER_INVOICE_MAX_ORIGINAL_BYTES,
  SubmitSupplierInvoiceSchema,
  SupplierInvoiceReviewSchema,
  SupplierInvoiceSubmissionSchema,
  type SubmitSupplierInvoiceInput,
  type SupplierInvoiceReview,
  type SupplierInvoiceSubmission,
} from "@corely/contracts";
import { z } from "zod";
import { Button, Card, CardContent, Input, Label, LoadingSkeleton, Textarea } from "@corely/ui";
import { defaultApiBaseUrl } from "@corely/web-shared/lib/api-base-url";
import {
  invoiceErrorProps,
  InvoiceFieldError,
  SupplierBillingFields,
  SupplierInvoiceOriginalFields,
  SupplierPaymentFields,
} from "../components/supplier-invoice-details-fields";
import { invoiceFieldErrors } from "../supplier-invoice-validation";

type OpenInvoiceRequest = Extract<SupplierInvoiceReview, { submitted?: false }>;
type OrderLine = NonNullable<OpenInvoiceRequest["lineItems"]>[number];
type InvoiceLine = { id: string; description: string; quantity: string; unitPrice: string };

const requestUrl = (action: "review" | "submit") =>
  `${defaultApiBaseUrl.replace(/\/$/, "")}/public/supplier-invoice-requests/${action}`;

const newLine = (line?: OrderLine): InvoiceLine => ({
  id: crypto.randomUUID(),
  description: line?.description ?? "",
  quantity: String(line?.quantity ?? 1),
  unitPrice: !line || line.unitPriceUnset ? "" : (line.unitCostCents / 100).toFixed(2),
});

const post = (action: "review" | "submit", body: unknown, signal?: AbortSignal) =>
  fetch(requestUrl(action), {
    method: "POST",
    credentials: "omit",
    cache: "no-store",
    referrerPolicy: "no-referrer",
    headers: body instanceof FormData ? undefined : { "Content-Type": "application/json" },
    body: body instanceof FormData ? body : JSON.stringify(body),
    signal,
  });

const minorAmount = (value: string) =>
  /^\d+(?:[.,]\d{1,2})?$/.test(value.trim())
    ? Math.round(Number(value.replace(",", ".")) * 100)
    : NaN;

const submissionProblemSchema = z.object({
  code: z.string().optional(),
  validationErrors: z.array(z.object({ members: z.array(z.string()) })).optional(),
});

export default function SupplierInvoiceRequestPage() {
  const { t } = useTranslation();
  const [token, setToken] = useState(() => window.location.hash.slice(1));
  const currentToken = useRef(token);
  const [review, setReview] = useState<SupplierInvoiceReview>();
  const [loadError, setLoadError] = useState<"unavailable" | "network">();
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const clearFragment = () =>
      window.history.replaceState(window.history.state, "", window.location.pathname);
    const openLink = () => {
      const next = window.location.hash.slice(1);
      if (next) {
        currentToken.current = next;
        setToken(next);
        setReview(undefined);
        setLoadError(undefined);
        setAttempt((value) => value + 1);
        clearFragment();
      }
    };
    clearFragment();
    window.addEventListener("hashchange", openLink);
    return () => window.removeEventListener("hashchange", openLink);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    if (!token) {
      return;
    }
    void (async () => {
      try {
        const response = await post("review", { token }, controller.signal);
        if (controller.signal.aborted) {
          return;
        }
        if (!response.ok) {
          setLoadError(response.status < 500 ? "unavailable" : "network");
          return;
        }
        const nextReview = SupplierInvoiceReviewSchema.parse(await response.json());
        if (!controller.signal.aborted && currentToken.current === token) {
          setReview(nextReview);
        }
      } catch {
        if (!controller.signal.aborted) {
          setLoadError("network");
        }
      }
    })();
    return () => controller.abort();
  }, [token, attempt]);

  const error = token ? loadError : "unavailable";
  return (
    <main className="mx-auto flex min-h-screen w-full max-w-3xl flex-col gap-5 px-4 py-8 sm:px-8 sm:py-14">
      <h1 className="text-2xl font-semibold sm:text-3xl">
        {t("purchasing.supplierInvoice.supplierTitle")}
      </h1>
      <Card>
        <CardContent className="space-y-4 p-5 sm:p-8">
          {error ? (
            <>
              <p role="alert">{t(`purchasing.supplierInvoice.errors.${error}`)}</p>
              {error === "network" && (
                <Button
                  variant="outline"
                  onClick={() => {
                    setLoadError(undefined);
                    setAttempt((value) => value + 1);
                  }}
                >
                  {t("purchasing.supplierInvoice.retry")}
                </Button>
              )}
            </>
          ) : !review ? (
            <LoadingSkeleton variant="form" label={t("purchasing.supplierInvoice.loading")} />
          ) : "lineItems" in review ? (
            <InvoiceForm
              key={token}
              token={token}
              review={review}
              onSubmitted={(submission) => {
                if (currentToken.current === token) {
                  setReview(submission);
                }
              }}
            />
          ) : (
            <p role="status">
              {t(
                "alreadySubmitted" in review && review.alreadySubmitted
                  ? "purchasing.supplierInvoice.alreadySubmitted"
                  : "purchasing.supplierInvoice.success"
              )}
            </p>
          )}
        </CardContent>
      </Card>
    </main>
  );
}

function InvoiceForm({
  token,
  review,
  onSubmitted,
}: {
  token: string;
  review: OpenInvoiceRequest;
  onSubmitted: (submission: SupplierInvoiceSubmission) => void;
}) {
  const { t, i18n } = useTranslation();
  const [lines, setLines] = useState(() =>
    review.lineItems?.length ? review.lineItems.map(newLine) : [newLine()]
  );
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<"invalid" | "unavailable" | "network" | "duplicate">();
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const formRef = useRef<HTMLFormElement>(null);
  const focusInvalid = useRef(false);
  useEffect(() => {
    if (!pending && focusInvalid.current) {
      focusInvalid.current = false;
      formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
    }
  }, [fieldErrors, pending]);

  function showIssues(issues: Parameters<typeof invoiceFieldErrors>[0]) {
    const limit = new Intl.NumberFormat(i18n.language).format(
      supplierInvoiceAmountLimit(review.currency) / 100
    );
    const errors = invoiceFieldErrors(issues, lines, t, `${limit} ${review.currency}`);
    focusInvalid.current = Object.keys(errors).length > 0;
    setFieldErrors(errors);
    setError(focusInvalid.current ? undefined : "invalid");
  }
  function clearFieldError(id: string) {
    if (fieldErrors[id]) {
      setFieldErrors((current) => {
        const next = { ...current };
        delete next[id];
        return next;
      });
    }
  }
  const updateLine = (id: string, patch: Partial<InvoiceLine>) =>
    setLines((current) => current.map((line) => (line.id === id ? { ...line, ...patch } : line)));

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) {
      return;
    }
    const form = new FormData(event.currentTarget);
    const value = (name: string) => String(form.get(name) ?? "").trim() || undefined;
    const original = form.get("file");
    const file = original instanceof File && original.name ? original : undefined;
    const fileIssues =
      file && (file.size === 0 || file.size > SUPPLIER_INVOICE_MAX_ORIGINAL_BYTES)
        ? [{ path: ["file"], code: "originalSize" }]
        : [];
    const method = value("paymentMethod");
    const bank = {
      bankCountry: value("bankCountry"),
      accountHolder: value("accountHolder"),
      swiftBic: value("swiftBic")?.toUpperCase(),
      reference: value("reference"),
    };
    const vat = value("declaredVat");
    const input = SubmitSupplierInvoiceSchema.safeParse({
      token,
      billNumber: form.get("billNumber"),
      billDate: form.get("billDate"),
      dueDate: form.get("dueDate"),
      notes: form.get("notes"),
      bankName: method === "IBAN" || method === "LOCAL" ? value("bankName") : undefined,
      details: {
        legalName: value("legalName"),
        billingAddress: value("billingAddress"),
        billingEmail: value("billingEmail"),
        vatId: value("vatId"),
        serviceFrom: value("serviceFrom"),
        serviceTo: value("serviceTo"),
        declaredVatCents: vat === undefined ? undefined : minorAmount(vat),
        payment:
          method === "OTHER"
            ? { method, instructions: value("instructions") }
            : method === "IBAN"
              ? { method, ...bank, iban: value("iban")?.replace(/\s/g, "").toUpperCase() }
              : {
                  method,
                  ...bank,
                  accountNumber: value("accountNumber"),
                  routingCode: value("routingCode"),
                },
      },
      lineItems: lines.map((line) => ({
        description: line.description,
        quantity: Number(line.quantity),
        unitCostCents: minorAmount(line.unitPrice),
      })),
    });
    if (!input.success) {
      showIssues([...input.error.issues, ...fileIssues]);
      return;
    }
    const amounts = checkSupplierInvoiceAmounts(input.data, review.currency);
    if (amounts) {
      showIssues([{ path: amounts.path, code: amounts.reason }, ...fileIssues]);
      return;
    }
    if (fileIssues.length) {
      showIssues(fileIssues);
      return;
    }
    setPending(true);
    setError(undefined);
    setFieldErrors({});
    try {
      const payload: SubmitSupplierInvoiceInput = input.data;
      const upload = new FormData();
      upload.set("invoice", JSON.stringify(payload));
      if (file) {
        upload.set("file", file);
      }
      const response = await post("submit", upload);
      if (response.ok) {
        onSubmitted(SupplierInvoiceSubmissionSchema.parse(await response.json()));
      } else if (response.status === 413) {
        showIssues([{ path: ["file"], code: "originalSize" }]);
      } else if (response.status === 400) {
        const problem = submissionProblemSchema.safeParse(await response.json().catch(() => null));
        showIssues(
          problem.success
            ? (problem.data.validationErrors ?? []).map(({ members }) => ({
                path: members,
                ...(problem.data.code ? { code: problem.data.code } : {}),
              }))
            : []
        );
      } else {
        setError(
          response.status === 409
            ? "duplicate"
            : response.status === 404
              ? "unavailable"
              : "network"
        );
      }
    } catch {
      setError("network");
    } finally {
      setPending(false);
    }
  }

  return (
    <form
      ref={formRef}
      className="space-y-5 [&_[aria-invalid=true]]:!border-red-700 dark:[&_[aria-invalid=true]]:!border-red-400"
      noValidate
      onSubmit={(event) => void submit(event)}
      onChange={(event) => {
        if (event.target instanceof HTMLElement) {
          clearFieldError(event.target.id);
        }
      }}
    >
      <p className="text-sm text-muted-foreground">
        {t("purchasing.supplierInvoice.orderSummary", {
          buyer: review.buyerName,
          reference: review.orderReference,
        })}
      </p>
      <fieldset disabled={pending} className="space-y-5">
        {(review.billingPrefilled || review.payment) && (
          <p className="text-sm text-muted-foreground">
            {t("purchasing.supplierInvoice.details.prefillHint")}
          </p>
        )}
        <SupplierBillingFields
          errors={fieldErrors}
          supplierName={review.supplierName}
          billingAddress={review.billingAddress}
          billingEmail={review.billingEmail}
          vatId={review.vatId}
        />
        <h2 className="font-semibold">{t("purchasing.supplierInvoice.details.invoiceTitle")}</h2>
        <div className="space-y-1">
          <Label htmlFor="supplier-bill-number">{t("purchasing.supplierInvoice.billNumber")}</Label>
          <Input
            id="supplier-bill-number"
            name="billNumber"
            maxLength={100}
            required
            {...invoiceErrorProps("supplier-bill-number", fieldErrors["supplier-bill-number"])}
          />
          <InvoiceFieldError
            id="supplier-bill-number"
            message={fieldErrors["supplier-bill-number"]}
          />
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1">
            <Label htmlFor="supplier-bill-date">{t("purchasing.supplierInvoice.billDate")}</Label>
            <Input
              id="supplier-bill-date"
              name="billDate"
              type="date"
              className="dark:[color-scheme:dark]"
              required
              {...invoiceErrorProps("supplier-bill-date", fieldErrors["supplier-bill-date"])}
            />
            <InvoiceFieldError
              id="supplier-bill-date"
              message={fieldErrors["supplier-bill-date"]}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="supplier-due-date">{t("purchasing.supplierInvoice.dueDate")}</Label>
            <Input
              id="supplier-due-date"
              name="dueDate"
              type="date"
              className="dark:[color-scheme:dark]"
              required
              {...invoiceErrorProps("supplier-due-date", fieldErrors["supplier-due-date"])}
            />
            <InvoiceFieldError id="supplier-due-date" message={fieldErrors["supplier-due-date"]} />
          </div>
        </div>
        <div className="space-y-3">
          <h2 className="text-base font-semibold">{t("purchasing.supplierInvoice.lineItems")}</h2>
          {lines.map((line, index) => (
            <fieldset key={line.id} className="space-y-2 rounded-md border border-border p-3">
              <legend className="px-1 text-sm font-medium">
                {t("purchasing.supplierInvoice.line", { number: index + 1 })}
              </legend>
              <div className="space-y-1">
                <Label htmlFor={`description-${line.id}`}>
                  {t("purchasing.supplierInvoice.description")}
                </Label>
                <Input
                  id={`description-${line.id}`}
                  value={line.description}
                  onChange={(event) => updateLine(line.id, { description: event.target.value })}
                  maxLength={500}
                  required
                  {...invoiceErrorProps(
                    `description-${line.id}`,
                    fieldErrors[`description-${line.id}`]
                  )}
                />
                <InvoiceFieldError
                  id={`description-${line.id}`}
                  message={fieldErrors[`description-${line.id}`]}
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <Label htmlFor={`quantity-${line.id}`}>
                    {t("purchasing.supplierInvoice.quantity")}
                  </Label>
                  <Input
                    id={`quantity-${line.id}`}
                    type="number"
                    value={line.quantity}
                    onChange={(event) => updateLine(line.id, { quantity: event.target.value })}
                    min={1}
                    max={1_000_000}
                    required
                    {...invoiceErrorProps(
                      `quantity-${line.id}`,
                      fieldErrors[`quantity-${line.id}`]
                    )}
                  />
                  <InvoiceFieldError
                    id={`quantity-${line.id}`}
                    message={fieldErrors[`quantity-${line.id}`]}
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor={`price-${line.id}`}>
                    {t("purchasing.supplierInvoice.unitPrice", { currency: review.currency })}
                  </Label>
                  <Input
                    id={`price-${line.id}`}
                    inputMode="decimal"
                    value={line.unitPrice}
                    onChange={(event) => updateLine(line.id, { unitPrice: event.target.value })}
                    required
                    {...invoiceErrorProps(`price-${line.id}`, fieldErrors[`price-${line.id}`])}
                  />
                  <InvoiceFieldError
                    id={`price-${line.id}`}
                    message={fieldErrors[`price-${line.id}`]}
                  />
                </div>
              </div>
              {lines.length > 1 && (
                <Button
                  variant="ghost"
                  type="button"
                  size="sm"
                  onClick={() =>
                    setLines((current) => current.filter((entry) => entry.id !== line.id))
                  }
                >
                  {t("purchasing.supplierInvoice.removeLine", { number: index + 1 })}
                </Button>
              )}
            </fieldset>
          ))}
          <Button
            variant="outline"
            type="button"
            disabled={lines.length >= 100}
            onClick={() => setLines((current) => [...current, newLine()])}
          >
            {t("purchasing.supplierInvoice.addLine")}
          </Button>
        </div>
        <SupplierInvoiceOriginalFields
          currency={review.currency}
          errors={fieldErrors}
          onRemove={() => clearFieldError("supplier-original")}
        />
        <SupplierPaymentFields
          errors={fieldErrors}
          payment={review.payment}
          bankName={review.bankName}
        />
        <div className="space-y-1">
          <Label htmlFor="supplier-notes">{t("purchasing.supplierInvoice.notes")}</Label>
          <Textarea
            id="supplier-notes"
            name="notes"
            maxLength={2000}
            {...invoiceErrorProps("supplier-notes", fieldErrors["supplier-notes"])}
          />
          <InvoiceFieldError id="supplier-notes" message={fieldErrors["supplier-notes"]} />
        </div>
      </fieldset>
      {error && (
        <p role="alert" className="text-sm text-red-700 dark:text-red-300">
          {t(`purchasing.supplierInvoice.errors.${error}`)}
        </p>
      )}
      <Button type="submit" disabled={pending}>
        {t(pending ? "purchasing.supplierInvoice.submitting" : "purchasing.supplierInvoice.submit")}
      </Button>
    </form>
  );
}
