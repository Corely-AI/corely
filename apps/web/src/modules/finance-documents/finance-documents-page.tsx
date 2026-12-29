import { useMemo, useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import {
  FinanceDocumentDetailSchema,
  FinanceDocumentDownloadSchema,
  FinanceDocumentListSchema,
  type FinanceDocumentFile,
  type FinanceDocumentItem,
  type FinanceDocumentSource,
} from "@corely/contracts";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
  LoadingSkeleton,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  TableLoadingSkeleton,
} from "@corely/ui";
import { CrudListPageLayout } from "@corely/web-shared/shared/crud";
import { apiClient } from "@corely/web-shared/lib/api-client";
import { purchasingApi } from "@corely/web-shared/lib/purchasing-api";
import { useWorkspace } from "@corely/web-shared/shared/workspaces/workspace-provider";
import { hasPermission, useEffectivePermissions } from "@corely/web-shared/shared/lib/permissions";

const sources = ["supplier", "expense", "claim", "invoice"] as const;
const sourcePerms = {
  supplier: "purchasing.read",
  expense: "expenses.read",
  invoice: "sales.invoices.read",
} as const;
const audiences = {
  mine: "expenses.claims.submit",
  review: "expenses.claims.review",
  bookkeeping: "expenses.claims.bookkeeping",
} as const;
const selectClass = "h-10 w-full rounded-md border border-input bg-background px-3 text-sm";
const blank = { search: "", supplierId: "", from: "", to: "", category: "" };

function api(workspaceId: string) {
  function request(path: string, method = "GET") {
    return apiClient.request(
      `/finance/documents${path}`,
      { method, headers: { "X-Workspace-Id": workspaceId } },
      { workspaceScope: "none" }
    );
  }
  const record = (source: FinanceDocumentSource, id: string) =>
    `/${source}/${encodeURIComponent(id)}`;
  return {
    list: async (params: string) => FinanceDocumentListSchema.parse(await request(`?${params}`)),
    detail: async (source: FinanceDocumentSource, id: string) =>
      FinanceDocumentDetailSchema.parse(await request(record(source, id))),
    download: async (source: FinanceDocumentSource, id: string, fileId: string) =>
      FinanceDocumentDownloadSchema.parse(
        await request(`${record(source, id)}/files/${encodeURIComponent(fileId)}`)
      ),
    payment: async (source: FinanceDocumentSource, id: string, paymentId: string) =>
      FinanceDocumentDownloadSchema.parse(
        await request(`${record(source, id)}/payments/${encodeURIComponent(paymentId)}/pdf`, "POST")
      ),
  };
}

function recordUrl(source: FinanceDocumentSource, item: FinanceDocumentItem) {
  const id = encodeURIComponent(item.recordId);
  switch (source) {
    case "supplier":
      return `/purchasing/vendor-bills/${id}`;
    case "expense":
      return item.recordId === item.id
        ? `/expenses/receipt-inbox?receipt=${encodeURIComponent(item.id)}`
        : `/expenses/${id}`;
    case "claim":
      return `/expenses/claims/${id}`;
    case "invoice":
      return `/invoices/${id}`;
  }
}

export function FinanceDocumentsPage() {
  const { activeWorkspaceId } = useWorkspace();
  return activeWorkspaceId ? (
    <WorkspaceDocuments key={activeWorkspaceId} workspaceId={activeWorkspaceId} />
  ) : null;
}

function WorkspaceDocuments({ workspaceId }: { workspaceId: string }) {
  const { t } = useTranslation();
  const effective = useEffectivePermissions();
  const [location, setLocation] = useSearchParams();
  const can = (permission: string) => hasPermission(effective.data?.permissions, permission);
  const claimAudiences = (Object.keys(audiences) as Array<keyof typeof audiences>).filter((view) =>
    can(audiences[view])
  );
  const choices = sources.filter((source) =>
    source === "claim" ? claimAudiences.length > 0 : can(sourcePerms[source])
  );
  const [pickedSource, setPickedSource] = useState(() =>
    sources.find((source) => source === location.get("source"))
  );
  const [pickedAudience, setPickedAudience] = useState<keyof typeof audiences>();
  const [filters, setFilters] = useState(blank);
  const [supplierSearch, setSupplierSearch] = useState("");
  const [applied, setApplied] = useState(blank);
  const [pages, setPages] = useState<string[]>([]);
  const [picked, setPicked] = useState<string>();
  const linkedId = location.get("recordId");
  const closeDetail = () => {
    setPicked(undefined);
    if (linkedId) {
      setLocation(
        (current) => {
          const updated = new URLSearchParams(current);
          updated.delete("recordId");
          return updated;
        },
        { replace: true }
      );
    }
  };
  const source = pickedSource && choices.includes(pickedSource) ? pickedSource : choices[0];
  const selectedId = picked ?? (source === location.get("source") ? linkedId : null);
  const audience =
    pickedAudience && claimAudiences.includes(pickedAudience) ? pickedAudience : claimAudiences[0];
  const client = useMemo(() => api(workspaceId), [workspaceId]);
  const supplierQuery = useQuery({
    queryKey: ["finance-document-suppliers", workspaceId, supplierSearch.trim()],
    queryFn: () =>
      purchasingApi.listSuppliers({ pageSize: 100, search: supplierSearch.trim() || undefined }),
    enabled: source === "supplier",
    retry: false,
  });
  const params = new URLSearchParams(
    Object.entries({
      ...applied,
      source,
      audience: source === "claim" ? audience : undefined,
      cursor: pages.at(-1),
    }).flatMap(([key, value]) => (value ? [[key, value]] : []))
  );
  const results = useQuery({
    queryKey: ["finance-documents", workspaceId, params.toString()],
    queryFn: () => client.list(params.toString()),
    enabled: Boolean(source),
    retry: false,
    meta: { persist: false },
  });
  const apply = (event: FormEvent) => {
    event.preventDefault();
    setApplied(filters);
    setPages([]);
  };
  const reset = () => {
    setFilters(blank);
    setSupplierSearch("");
    setApplied(blank);
    setPages([]);
    closeDetail();
  };
  const isListLoading = effective.isPending || Boolean(source && results.isPending);
  const listError = effective.isError ? effective : results.isError ? results : null;
  return (
    <CrudListPageLayout
      title={t("financeDocuments.title")}
      filters={
        source && (
          <form className="grid w-full gap-3 md:grid-cols-3" onSubmit={apply}>
            <div className="space-y-1">
              <Label htmlFor="finance-document-source">{t("financeDocuments.source")}</Label>
              <select
                id="finance-document-source"
                className={selectClass}
                value={source}
                onChange={(event) => {
                  const next = sources.find((kind) => kind === event.target.value);
                  if (next) {
                    setPickedSource(next);
                    reset();
                  }
                }}
              >
                {choices.map((kind) => (
                  <option value={kind} key={kind}>
                    {t(`financeDocuments.sources.${kind}`)}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="finance-document-query">{t("financeDocuments.search")}</Label>
              <Input
                id="finance-document-query"
                maxLength={120}
                value={filters.search}
                onChange={(event) => setFilters({ ...filters, search: event.target.value })}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="finance-document-category">{t("financeDocuments.category")}</Label>
              <Input
                id="finance-document-category"
                maxLength={120}
                value={filters.category}
                onChange={(event) => setFilters({ ...filters, category: event.target.value })}
              />
            </div>
            {source === "supplier" && (
              <div className="space-y-1">
                <Label htmlFor="finance-document-supplier-search">
                  {t("purchasing.invoiceEmail.searchSuppliers")}
                </Label>
                <Input
                  id="finance-document-supplier-search"
                  maxLength={120}
                  value={supplierSearch}
                  onChange={(event) => {
                    setSupplierSearch(event.target.value);
                    setFilters({ ...filters, supplierId: "" });
                  }}
                />
                <Label htmlFor="finance-document-supplier">{t("financeDocuments.supplier")}</Label>
                <select
                  id="finance-document-supplier"
                  value={filters.supplierId}
                  className={selectClass}
                  aria-busy={supplierQuery.isFetching}
                  onChange={(event) => setFilters({ ...filters, supplierId: event.target.value })}
                >
                  <option value="">{t("financeDocuments.allSuppliers")}</option>
                  {supplierQuery.data?.suppliers?.map((supplier) => (
                    <option key={supplier.id} value={supplier.id}>
                      {supplier.displayName}
                    </option>
                  ))}
                </select>
                {supplierQuery.isError && (
                  <div className="flex flex-wrap items-center gap-2">
                    <p role="alert" className="text-sm text-destructive">
                      {t("common.error")}
                    </p>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={supplierQuery.isFetching}
                      onClick={() => void supplierQuery.refetch()}
                    >
                      {t("common.retry")}
                    </Button>
                  </div>
                )}
              </div>
            )}
            {source === "claim" && claimAudiences.length > 1 && (
              <div className="space-y-1">
                <Label htmlFor="finance-document-audience">{t("financeDocuments.audience")}</Label>
                <select
                  id="finance-document-audience"
                  value={audience}
                  className={selectClass}
                  onChange={(event) => {
                    const next = claimAudiences.find((view) => view === event.target.value);
                    if (next) {
                      setPickedAudience(next);
                      setPages([]);
                    }
                  }}
                >
                  {claimAudiences.map((view) => (
                    <option value={view} key={view}>
                      {t(`financeDocuments.audiences.${view}`)}
                    </option>
                  ))}
                </select>
              </div>
            )}
            <div className="space-y-1">
              <Label htmlFor="finance-document-from">{t("financeDocuments.from")}</Label>
              <Input
                id="finance-document-from"
                type="date"
                value={filters.from}
                max={filters.to || undefined}
                onChange={(event) => setFilters({ ...filters, from: event.target.value })}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="finance-document-to">{t("financeDocuments.to")}</Label>
              <Input
                id="finance-document-to"
                type="date"
                value={filters.to}
                min={filters.from || undefined}
                onChange={(event) => setFilters({ ...filters, to: event.target.value })}
              />
            </div>
            <div className="flex flex-wrap items-end gap-2">
              <Button type="submit">{t("financeDocuments.apply")}</Button>
              <Button type="button" variant="outline" onClick={reset}>
                {t("financeDocuments.clear")}
              </Button>
            </div>
          </form>
        )
      }
    >
      {listError && (
        <div className="flex flex-wrap items-center gap-3 p-4">
          <p role="alert">{t("financeDocuments.loadError")}</p>
          <Button
            variant="outline"
            size="sm"
            disabled={listError.isFetching}
            onClick={() => void listError.refetch()}
          >
            {t("common.retry")}
          </Button>
        </div>
      )}
      {!effective.isPending && !choices.length && !effective.isError && (
        <p className="p-4">{t("financeDocuments.noAccess")}</p>
      )}
      {results.data?.items.length === 0 && <p className="p-4">{t("financeDocuments.empty")}</p>}
      {(isListLoading || Boolean(results.data?.items.length)) && (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t("financeDocuments.document")}</TableHead>
              <TableHead className="hidden sm:table-cell">
                {t("financeDocuments.category")}
              </TableHead>
              <TableHead className="hidden sm:table-cell">{t("financeDocuments.date")}</TableHead>
              <TableHead>
                <span className="sr-only">{t("financeDocuments.view")}</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {isListLoading && <TableLoadingSkeleton columns={4} label={t("common.loading")} />}
            {results.data?.items.map((item) => (
              <TableRow key={item.id}>
                <TableCell className="max-w-[13rem] whitespace-normal break-words">
                  <p className="font-medium">{item.title}</p>
                  <p className="text-sm text-muted-foreground">
                    {[item.reference, item.counterparty].filter(Boolean).join(" · ")}
                  </p>
                </TableCell>
                <TableCell className="hidden sm:table-cell">{item.category}</TableCell>
                <TableCell className="hidden sm:table-cell">{item.date}</TableCell>
                <TableCell>
                  <Button variant="link" className="h-auto p-0" onClick={() => setPicked(item.id)}>
                    {t("financeDocuments.view")}
                  </Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      {(pages.length > 0 || results.data?.nextCursor) && (
        <div className="flex justify-end gap-2 p-3">
          <Button
            variant="outline"
            disabled={!pages.length}
            onClick={() => setPages((prev) => prev.slice(0, -1))}
          >
            {t("financeDocuments.previous")}
          </Button>
          <Button
            variant="outline"
            disabled={!results.data?.nextCursor}
            onClick={() => {
              const next = results.data?.nextCursor;
              if (next) {
                setPages((prev) => [...prev, next]);
              }
            }}
          >
            {t("financeDocuments.next")}
          </Button>
        </div>
      )}
      {source && selectedId && (
        <DocumentDetail
          key={`${source}:${selectedId}`}
          workspaceId={workspaceId}
          source={source}
          recordId={selectedId}
          onClose={closeDetail}
        />
      )}
    </CrudListPageLayout>
  );
}

function DocumentDetail({
  workspaceId,
  source,
  recordId,
  onClose,
}: {
  workspaceId: string;
  source: FinanceDocumentSource;
  recordId: string;
  onClose(): void;
}) {
  const { t } = useTranslation();
  const cache = useQueryClient();
  const client = useMemo(() => api(workspaceId), [workspaceId]);
  const key = ["finance-document", workspaceId, source, recordId];
  const detail = useQuery({
    queryKey: key,
    queryFn: () => client.detail(source, recordId),
    retry: false,
    meta: { persist: false },
  });
  const item = detail.data?.item;
  const [preview, setPreview] = useState<{ file: FinanceDocumentFile; url: string }>();
  const open = useMutation({
    mutationFn: async ({ file }: { file: FinanceDocumentFile; tab?: Window | null }) =>
      client.download(source, recordId, file.id),
    onSuccess: ({ url }, { file, tab }) => {
      if (tab) {
        tab.location.replace(url);
        return;
      }
      if (tab === null) {
        window.location.assign(url);
        return;
      }
      setPreview({ file, url });
    },
    onError: (_error, { tab }) => tab?.close(),
  });
  const payment = useMutation({
    mutationFn: async ({ id }: { id: string; tab: Window | null }) =>
      client.payment(source, recordId, id),
    onSuccess: ({ url }, { tab }) => {
      void cache.invalidateQueries({ queryKey: key });
      if (tab) {
        tab.location.replace(url);
      } else {
        window.location.assign(url);
      }
    },
    onError: (_error, { tab }) => tab?.close(),
  });
  const newTab = () => {
    const tab = window.open("about:blank", "_blank");
    if (tab) {
      tab.opener = null;
    }
    return tab;
  };
  return (
    <Dialog
      open
      onOpenChange={(value) => {
        if (!value) {
          onClose();
        }
      }}
    >
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="break-all">
            {item?.title ?? t("financeDocuments.title")}
          </DialogTitle>
          <DialogDescription>
            {item
              ? [item.reference, item.counterparty].filter(Boolean).join(" · ")
              : t("financeDocuments.document")}
          </DialogDescription>
        </DialogHeader>
        {item && (
          <Button asChild variant="link" className="h-auto w-fit p-0">
            <Link to={recordUrl(source, item)}>{t("financeDocuments.openRecord")}</Link>
          </Button>
        )}
        {detail.isPending && <LoadingSkeleton variant="list" label={t("common.loading")} />}
        {detail.isError && (
          <div className="flex flex-wrap items-center gap-3">
            <p role="alert">{t("financeDocuments.fileError")}</p>
            <Button
              variant="outline"
              size="sm"
              disabled={detail.isFetching}
              onClick={() => void detail.refetch()}
            >
              {t("common.retry")}
            </Button>
          </div>
        )}
        {(open.isError || payment.isError) && <p role="alert">{t("financeDocuments.fileError")}</p>}
        {detail.data?.files.length === 0 && <p>{t("financeDocuments.noFiles")}</p>}
        <ul className="space-y-2">
          {detail.data?.files.map((file) => (
            <li key={file.id} className="rounded-md border p-3">
              <p className="break-all font-medium">{file.title}</p>
              <p className="text-sm text-muted-foreground">
                {t(`financeDocuments.fileKinds.${file.kind}`)} ·{" "}
                {t("financeDocuments.revision", { revision: file.revision })}
                {file.current ? "" : ` · ${t("financeDocuments.earlier")}`}
              </p>
              <div className="mt-2 flex flex-wrap gap-2">
                {(file.contentType === "application/pdf" ||
                  ["image/jpeg", "image/png"].includes(file.contentType ?? "")) && (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={open.isPending}
                    onClick={() => {
                      if (file.contentType === "application/pdf") {
                        open.mutate({ file, tab: newTab() });
                      } else {
                        open.mutate({ file });
                      }
                    }}
                  >
                    {t("financeDocuments.preview")}
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="outline"
                  disabled={open.isPending}
                  onClick={() => {
                    open.mutate({ file, tab: newTab() });
                  }}
                >
                  {t("financeDocuments.download")}
                </Button>
              </div>
            </li>
          ))}
        </ul>
        {detail.data?.paymentPdfs.map((entry) => (
          <div
            key={entry.id}
            className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-3"
          >
            <span className="text-sm">
              {entry.paidOn}
              {entry.reversed ? ` · ${t("financeDocuments.reversed")}` : ""}
            </span>
            <Button
              size="sm"
              variant="outline"
              disabled={payment.isPending}
              onClick={() => payment.mutate({ id: entry.id, tab: newTab() })}
            >
              {t("financeDocuments.paymentPdf")}
            </Button>
          </div>
        ))}
        {preview && (
          <img
            alt={preview.file.title}
            src={preview.url}
            className="max-h-[52dvh] max-w-full rounded-md object-contain"
          />
        )}
      </DialogContent>
    </Dialog>
  );
}
