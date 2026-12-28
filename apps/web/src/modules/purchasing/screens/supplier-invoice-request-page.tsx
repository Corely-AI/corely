import { useEffect, useRef, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import {
  SubmitSupplierInvoiceSchema,
  SupplierInvoiceReviewSchema,
  SupplierInvoiceSubmissionSchema,
  type SubmitSupplierInvoiceInput,
  type SupplierInvoiceReview,
  type SupplierInvoiceSubmission,
} from "@corely/contracts";
import { Button, Card, CardContent, Input, Label, LoadingSkeleton, Textarea } from "@corely/ui";
import { defaultApiBaseUrl } from "@corely/web-shared/lib/api-base-url";
import {
  SupplierBillingFields,
  SupplierInvoiceOriginalFields,
  SupplierPaymentFields,
} from "../components/supplier-invoice-details-fields";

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
  /^\d+(?:[.,]\d{1,2})?$/.test(value) ? Math.round(Number(value.replace(",", ".")) * 100) : NaN;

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
  const { t } = useTranslation();
  const [lines, setLines] = useState(() =>
    review.lineItems?.length ? review.lineItems.map(newLine) : [newLine()]
  );
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<"invalid" | "unavailable" | "network" | "duplicate">();
  const updateLine = (id: string, patch: Partial<InvoiceLine>) =>
    setLines((current) => current.map((line) => (line.id === id ? { ...line, ...patch } : line)));

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) {
      return;
    }
    const form = new FormData(event.currentTarget);
    const value = (name: string) => String(form.get(name) ?? "").trim() || undefined;
    const file = form.get("file");
    if (!(file instanceof File) || file.size === 0 || file.size > 10 * 1024 * 1024) {
      setError("invalid");
      return;
    }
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
      setError("invalid");
      return;
    }
    setPending(true);
    setError(undefined);
    try {
      const payload: SubmitSupplierInvoiceInput = input.data;
      const upload = new FormData();
      upload.set("invoice", JSON.stringify(payload));
      upload.set("file", file);
      const response = await post("submit", upload);
      if (response.ok) {
        onSubmitted(SupplierInvoiceSubmissionSchema.parse(await response.json()));
      } else {
        const failure =
          response.status === 409
            ? "duplicate"
            : response.status === 404
              ? "unavailable"
              : response.status === 400 || response.status === 413
                ? "invalid"
                : "network";
        setError(failure);
      }
    } catch {
      setError("network");
    } finally {
      setPending(false);
    }
  }

  return (
    <form className="space-y-5" onSubmit={(event) => void submit(event)}>
      <p className="text-sm text-muted-foreground">
        {t("purchasing.supplierInvoice.orderSummary", {
          buyer: review.buyerName,
          reference: review.orderReference,
        })}
      </p>
      <fieldset disabled={pending} className="space-y-5">
        <SupplierBillingFields
          supplierName={review.supplierName}
          billingAddress={review.billingAddress}
          billingEmail={review.billingEmail}
          vatId={review.vatId}
        />
        <h2 className="font-semibold">{t("purchasing.supplierInvoice.details.invoiceTitle")}</h2>
        <div className="space-y-1">
          <Label htmlFor="supplier-bill-number">{t("purchasing.supplierInvoice.billNumber")}</Label>
          <Input id="supplier-bill-number" name="billNumber" maxLength={100} required />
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
            />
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
        <SupplierInvoiceOriginalFields currency={review.currency} />
        <SupplierPaymentFields />
        <div className="space-y-1">
          <Label htmlFor="supplier-notes">{t("purchasing.supplierInvoice.notes")}</Label>
          <Textarea id="supplier-notes" name="notes" maxLength={2000} />
        </div>
      </fieldset>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {t(`purchasing.supplierInvoice.errors.${error}`)}
        </p>
      )}
      <Button type="submit" disabled={pending}>
        {t(pending ? "purchasing.supplierInvoice.submitting" : "purchasing.supplierInvoice.submit")}
      </Button>
    </form>
  );
}
