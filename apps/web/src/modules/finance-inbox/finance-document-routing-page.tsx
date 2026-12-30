import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { FileText, Upload } from "lucide-react";
import { Link, useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { z } from "zod";
import { useTranslation } from "react-i18next";
import {
  EXPENSE_RECEIPT_UPLOAD_MAX_BYTES,
  ExpenseReceiptContentTypeSchema,
  FinanceDocumentFieldsSchema,
  FinanceDocumentRouteSchema,
  FinanceDocumentRoutingPreviewSchema,
  FinanceDocumentRoutingResultSchema,
  FinanceDocumentRoutingSourceSchema,
  FinanceDocumentTargetSchema,
  type ExpenseReceiptDraft,
  type FinanceDocumentFields,
  type FinanceDocumentRoute,
  type FinanceDocumentRoutingPreview,
} from "@corely/contracts";
import { Button, Input, Label, LoadingSkeleton } from "@corely/ui";
import { apiClient } from "@corely/web-shared/lib/api-client";
import { useAuth } from "@corely/web-shared/lib/auth-provider";
import { purchasingApi } from "@corely/web-shared/lib/purchasing-api";
import { PageHeader, PageLayout } from "@corely/web-shared/shared/crud";
import { useEffectivePermissions } from "@corely/web-shared/shared/lib/permissions";
import { useWorkspace } from "@corely/web-shared/shared/workspaces/workspace-provider";
import {
  canUploadFinanceDocument,
  financeInboxRecordPath,
  type FinanceInboxLocationState,
} from "./finance-inbox-links";
import { FinanceOriginalLink } from "./finance-original-link";

const payerChoices = [
  "SUPPLIER_UNPAID",
  "PERSONAL_PAID",
  "COMPANY_PAID",
  "UNKNOWN",
  "DISPUTED",
  "MIXED",
] as const;
const fieldNames = ["merchant", "expenseDate", "amountCents", "currency", "category"] as const;
const held = new Set<FinanceDocumentRoute>(["UNKNOWN", "DISPUTED", "MIXED"]);

function inboxPath(pathname: string) {
  return pathname.startsWith("/purchasing/")
    ? "/purchasing/finance-inbox"
    : "/expenses/finance-inbox";
}

function routingEndpoint(source: string, id: string) {
  return "/finance-inbox/documents/" + source + "/" + encodeURIComponent(id);
}

export function FinanceDocumentRoutingPage() {
  const { t } = useTranslation();
  const { source: rawSource, id } = useParams();
  const source = FinanceDocumentRoutingSourceSchema.safeParse(rawSource);
  const [queryParams] = useSearchParams();
  const target = FinanceDocumentTargetSchema.safeParse({ kind: rawSource, id });
  const { activeWorkspaceId } = useWorkspace();
  const { user } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const parent = inboxPath(location.pathname);
  const previous = (location.state as FinanceInboxLocationState | null)?.financeInbox;
  const returnToInbox = () => {
    const back =
      previous?.workspaceId === activeWorkspaceId && previous?.pathname === parent
        ? previous
        : null;
    navigate(
      { pathname: parent, search: back?.search ?? "" },
      { state: { pagination: back?.pagination } }
    );
  };
  const useTarget = queryParams.has("target");
  const path = !useTarget && id && source.success ? routingEndpoint(source.data, id) : null;
  const targetPath =
    useTarget && target.success
      ? "/finance-inbox/documents/target/" +
        target.data.kind +
        "/" +
        encodeURIComponent(target.data.id) +
        "/source"
      : null;
  const query = useQuery({
    queryKey: ["finance-document-routing", activeWorkspaceId, user?.userId, path, targetPath],
    queryFn: async ({ signal }) => {
      const options = { workspaceId: activeWorkspaceId ?? undefined, signal };
      const resolved = targetPath
        ? z
            .object({ kind: FinanceDocumentRoutingSourceSchema, id: z.string() })
            .parse(await apiClient.request(targetPath, { method: "GET" }, options))
        : null;
      const ownerPath = resolved ? routingEndpoint(resolved.kind, resolved.id) : path;
      if (!ownerPath) {
        throw new Error(t("financeRouting.loadFailed"));
      }
      const preview = FinanceDocumentRoutingPreviewSchema.parse(
        await apiClient.request(ownerPath + "/routing", { method: "GET" }, options)
      );
      return { ownerPath, preview };
    },
    enabled: Boolean(activeWorkspaceId && (path || targetPath) && user?.userId),
    meta: { persist: false },
    retry: false,
  });
  return (
    <PageLayout>
      <PageHeader
        title={t("financeRouting.title")}
        back={{ label: t("financeInbox.back"), onClick: returnToInbox }}
      />
      {(!path && !targetPath) || query.isError ? (
        <div role="alert" className="space-y-3 rounded-lg border p-4">
          <p>{t("financeRouting.loadFailed")}</p>
          {(path || targetPath) && (
            <Button variant="outline" type="button" onClick={() => void query.refetch()}>
              {t("financeInbox.retry")}
            </Button>
          )}
        </div>
      ) : query.isPending ? (
        <div
          className="grid gap-5 lg:grid-cols-[minmax(0,2fr)_minmax(17rem,1fr)]"
          role="group"
          aria-label={t("financeRouting.title")}
        >
          <LoadingSkeleton label={t("common.loading")} variant="form" />
          <LoadingSkeleton label={t("financeRouting.evidence")} variant="detail" />
        </div>
      ) : activeWorkspaceId && query.data ? (
        <RoutingForm
          key={activeWorkspaceId + ":" + query.data.ownerPath + ":" + query.data.preview.revision}
          document={query.data.preview}
          path={query.data.ownerPath}
          workspaceId={activeWorkspaceId}
          refresh={() => query.refetch()}
        />
      ) : null}
    </PageLayout>
  );
}

function RoutingForm({
  document,
  path,
  workspaceId,
  refresh,
}: {
  document: FinanceDocumentRoutingPreview;
  path: string;
  workspaceId: string;
  refresh: () => Promise<unknown>;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [payer, setPayer] = useState<FinanceDocumentRoute | null>(document.payer);
  const [error, setError] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState<string | null>(null);
  const [attempt, setAttempt] = useState<{ fingerprint: string; key: string } | null>(null);
  const [supplierSearch, setSupplierSearch] = useState("");
  const [selectedSupplier, setSelectedSupplier] = useState({
    id: document.suggested.supplierPartyId ?? "",
    label: document.suggested.merchant ?? t("financeRouting.savedSupplier"),
  });
  const enabled = document.availableRoutes.length > 0;
  const supplierQuery = useQuery({
    queryKey: ["finance-routing-suppliers", workspaceId, supplierSearch.trim()],
    queryFn: () =>
      purchasingApi.listSuppliers({ pageSize: 50, search: supplierSearch.trim() || undefined }),
    enabled: payer === "SUPPLIER_UNPAID" && enabled,
    retry: false,
  });
  const confirm = useMutation({
    mutationFn: async ({
      fields,
      payer,
      key,
    }: {
      fields: FinanceDocumentFields;
      payer: FinanceDocumentRoute;
      key: string;
    }) =>
      FinanceDocumentRoutingResultSchema.parse(
        await apiClient.request(
          path + "/routing",
          {
            method: "POST",
            body: JSON.stringify({
              fields,
              payer,
              revision: document.revision,
              idempotencyKey: key,
            }),
          },
          { workspaceId }
        )
      ),
    onSuccess: (result) => {
      setError(null);
      setAnnouncement(t("financeRouting.state." + result.state));
      void queryClient.invalidateQueries({ queryKey: ["finance-inbox"] });
      void refresh();
    },
    onError: (reason) =>
      setError(reason instanceof Error ? reason.message : t("financeRouting.saveFailed")),
  });
  const target = confirm.data ? confirm.data.target : document.target;
  const currentState = confirm.data?.state ?? document.state;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!payer || !document.availableRoutes.includes(payer)) {
      return;
    }
    const form = new FormData(event.currentTarget);
    const text = (field: string) => form.get(field)?.toString().trim() || null;
    const fields = FinanceDocumentFieldsSchema.safeParse({
      merchant: text("merchant"),
      expenseDate: text("expenseDate"),
      amountCents: text("amountCents") ? Number(text("amountCents")) : null,
      currency: text("currency")?.toUpperCase() ?? null,
      category: text("category"),
      supplierPartyId:
        payer === "SUPPLIER_UNPAID" ? text("supplierPartyId") : document.suggested.supplierPartyId,
    });
    if (!fields.success) {
      setError(t("financeRouting.fieldsInvalid"));
      return;
    }
    if (
      payer === "COMPANY_PAID" &&
      ["merchant", "expenseDate", "amountCents", "currency"].some((key) => !text(key))
    ) {
      setError(t("financeRouting.companyFieldsRequired"));
      return;
    }
    if (payer === "PERSONAL_PAID" && !fields.data.currency) {
      setError(t("financeRouting.claimCurrencyRequired"));
      return;
    }
    setError(null);
    const fingerprint = JSON.stringify([payer, fields.data]);
    const key = attempt?.fingerprint === fingerprint ? attempt.key : crypto.randomUUID();
    setAttempt({ fingerprint, key });
    confirm.mutate({ fields: fields.data, payer, key });
  }

  return (
    <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,2fr)_minmax(17rem,1fr)]">
      <form className="space-y-5 rounded-xl border bg-card p-4 sm:p-6" onSubmit={submit}>
        <fieldset className="space-y-3" disabled={!enabled || confirm.isPending}>
          <legend className="text-lg font-semibold">{t("financeRouting.whoPaid")}</legend>
          <div className="grid gap-2 sm:grid-cols-2">
            {payerChoices.map((choice) => {
              const available = document.availableRoutes.includes(choice);
              return (
                <label
                  key={choice}
                  className={
                    "flex cursor-pointer items-start gap-2 rounded-lg border px-3 py-2.5 text-sm has-[:checked]:border-primary has-[:checked]:bg-primary/5 " +
                    (available ? "" : "cursor-default text-muted-foreground")
                  }
                >
                  <input
                    type="radio"
                    className="mt-0.5 size-4 accent-primary"
                    name="payer"
                    value={choice}
                    disabled={!available}
                    checked={payer === choice}
                    onChange={() => setPayer(FinanceDocumentRouteSchema.parse(choice))}
                  />
                  <span>{t("financeRouting.payer." + choice)}</span>
                </label>
              );
            })}
          </div>
        </fieldset>
        <fieldset className="space-y-3" disabled={!enabled || confirm.isPending}>
          <legend className="text-base font-semibold">{t("financeRouting.suggestions")}</legend>
          <div className="grid gap-3 sm:grid-cols-2">
            {fieldNames.map((field) => (
              <div key={field} className="space-y-1">
                <Label htmlFor={"finance-routing-" + field}>
                  {t("financeRouting.fields." + field)}
                </Label>
                <Input
                  name={field}
                  id={"finance-routing-" + field}
                  defaultValue={document.suggested[field] ?? undefined}
                  type={
                    field === "expenseDate" ? "date" : field === "amountCents" ? "number" : "text"
                  }
                  min={field === "amountCents" ? 1 : undefined}
                  step={field === "amountCents" ? 1 : undefined}
                  maxLength={field === "currency" ? 3 : field === "category" ? 120 : 255}
                />
              </div>
            ))}
            {payer === "SUPPLIER_UNPAID" && (
              <div className="space-y-1">
                <Label htmlFor="finance-routing-supplier-search">
                  {t("purchasing.invoiceEmail.searchSuppliers")}
                </Label>
                <Input
                  id="finance-routing-supplier-search"
                  type="search"
                  value={supplierSearch}
                  onChange={(event) => setSupplierSearch(event.target.value)}
                />
                <Label htmlFor="finance-routing-supplier">
                  {t("financeRouting.fields.supplierPartyId")}
                </Label>
                <select
                  id="finance-routing-supplier"
                  name="supplierPartyId"
                  value={selectedSupplier.id}
                  onChange={({ currentTarget }) =>
                    setSelectedSupplier({
                      id: currentTarget.value,
                      label: currentTarget.selectedOptions[0]?.label ?? "",
                    })
                  }
                  className="h-10 w-full rounded-md border border-input bg-background px-2 text-sm"
                >
                  <option value="">{t("financeRouting.selectLater")}</option>
                  {selectedSupplier.id &&
                    !supplierQuery.data?.suppliers.some(({ id }) => id === selectedSupplier.id) && (
                      <option value={selectedSupplier.id}>{selectedSupplier.label}</option>
                    )}
                  {supplierQuery.data?.suppliers.map((supplier) => (
                    <option key={supplier.id} value={supplier.id}>
                      {supplier.displayName}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>
        </fieldset>
        {enabled && (
          <Button
            type="submit"
            disabled={!payer || !document.availableRoutes.includes(payer) || confirm.isPending}
          >
            {payer && held.has(payer) ? t("financeRouting.hold") : t("financeRouting.confirm")}
          </Button>
        )}
        {error && (
          <div role="alert" className="space-y-2 text-sm text-destructive">
            <p>{error}</p>
            <Button variant="outline" size="sm" type="button" onClick={() => void refresh()}>
              {t("financeRouting.reload")}
            </Button>
          </div>
        )}
      </form>
      <aside className="min-w-0 space-y-4 rounded-xl border bg-card p-4 sm:p-5">
        <h2 className="text-base font-semibold">{t("financeRouting.evidence")}</h2>
        <div className="flex items-start gap-2">
          <FileText aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          <div className="min-w-0">
            <div className="break-all text-sm font-medium">{document.evidence.filename}</div>
            <div className="text-xs text-muted-foreground">
              {document.evidence.mediaType} · {Math.ceil(document.evidence.sizeBytes / 1024)} KB
            </div>
          </div>
        </div>
        <FinanceOriginalLink path={path + "/original"} workspaceId={workspaceId} />
        {document.missingFields.length > 0 && (
          <div className="space-y-1 text-sm">
            <h3 className="font-medium">{t("financeRouting.missingFields")}</h3>
            <ul className="list-disc space-y-0.5 pl-4 text-muted-foreground">
              {document.missingFields.map((field) => (
                <li key={field}>{t("financeRouting.fields." + field)}</li>
              ))}
            </ul>
          </div>
        )}
        <p role="status" className="rounded-md bg-muted px-3 py-2 text-sm">
          {announcement ?? t("financeRouting.state." + currentState)}
        </p>
        {target && (
          <Button asChild variant="outline" size="sm">
            <Link to={financeInboxRecordPath({ source: target.kind, id: target.id })}>
              {currentState === "CORRECTION_REQUIRED"
                ? t("financeRouting.openCorrection")
                : t("financeRouting.openDraft")}
            </Link>
          </Button>
        )}
      </aside>
    </div>
  );
}

function encodeFile(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.addEventListener("load", () => {
      if (typeof reader.result === "string") {
        resolve(reader.result.split(",")[1] ?? "");
      } else {
        reject(new Error("Cannot read upload"));
      }
    });
    reader.addEventListener("error", () => reject(new Error("Cannot read upload")));
    reader.readAsDataURL(file);
  });
}

export function FinanceDocumentUploadPage() {
  const { t } = useTranslation();
  const { activeWorkspaceId } = useWorkspace();
  const location = useLocation();
  const navigate = useNavigate();
  const parent = inboxPath(location.pathname);
  const vendor = parent.startsWith("/purchasing/");
  const permissions = useEffectivePermissions();
  const canUpload = canUploadFinanceDocument(parent, permissions.data?.permissions);
  const accept = vendor
    ? "application/pdf,image/jpeg,image/png,application/xml,text/xml"
    : "application/pdf,image/jpeg,image/png";
  const upload = useMutation({
    mutationFn: async (file: File) => {
      if (!activeWorkspaceId) {
        throw new Error(t("financeRouting.loadFailed"));
      }
      if (vendor) {
        return {
          source: "VENDOR_BILL",
          id: (await purchasingApi.importVendorBill(file, activeWorkspaceId)).id,
        };
      }
      const mediaType = ExpenseReceiptContentTypeSchema.safeParse(file.type);
      if (!mediaType.success || file.size > EXPENSE_RECEIPT_UPLOAD_MAX_BYTES) {
        throw new Error(t("financeRouting.uploadFormat"));
      }
      const digest = new Uint8Array(
        await crypto.subtle.digest("SHA-256", await file.arrayBuffer())
      );
      const key = Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
      const draft = await apiClient.request<ExpenseReceiptDraft>(
        "/expense-receipts",
        {
          method: "POST",
          body: JSON.stringify({
            fileName: file.name,
            contentType: mediaType.data,
            base64: await encodeFile(file),
            idempotencyKey: key,
          }),
        },
        { workspaceId: activeWorkspaceId }
      );
      return { source: "RECEIPT_DRAFT", id: draft.id };
    },
    onSuccess: ({ source, id }) =>
      navigate(parent + "/documents/" + source + "/" + encodeURIComponent(id), { replace: true }),
  });
  return (
    <PageLayout>
      <PageHeader
        title={t("financeRouting.upload")}
        back={{ label: t("financeInbox.back"), to: parent }}
      />
      <form
        className="max-w-xl space-y-4 rounded-xl border bg-card p-4 sm:p-6"
        onSubmit={(event) => {
          event.preventDefault();
          const file = new FormData(event.currentTarget).get("document");
          if (file instanceof File && file.size && canUpload) {
            upload.mutate(file);
          }
        }}
      >
        <div className="space-y-1">
          <Label htmlFor="finance-document-upload">{t("financeRouting.selectFile")}</Label>
          <Input
            id="finance-document-upload"
            type="file"
            name="document"
            accept={accept}
            required
            disabled={!canUpload || upload.isPending}
          />
          <p className="text-xs text-muted-foreground">
            {t(vendor ? "financeRouting.invoiceUploadFormat" : "financeRouting.uploadFormat")}
          </p>
        </div>
        <Button type="submit" disabled={!canUpload || upload.isPending}>
          <Upload aria-hidden="true" className="size-4" />
          {t("financeRouting.upload")}
        </Button>
        {upload.isError && (
          <p role="alert" className="text-sm text-destructive">
            {upload.error.message}
          </p>
        )}
      </form>
    </PageLayout>
  );
}
