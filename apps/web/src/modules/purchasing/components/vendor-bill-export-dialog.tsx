import {
  MAX_VENDOR_BILLS_PER_EXPORT,
  type VendorBillDto,
  type VendorBillExportBatch,
} from "@corely/contracts";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  LoadingSkeleton,
} from "@corely/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Download } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { purchasingApi } from "@/lib/purchasing-api";

export function VendorBillExportDialog({
  workspaceId,
  bills,
  onPrepared,
}: {
  workspaceId: string;
  bills: Pick<VendorBillDto, "id" | "status" | "billNumber" | "sourceFilename">[];
  onPrepared?: () => void;
}) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const queryKey = ["vendor-bill-exports", workspaceId];
  const recent = useQuery({
    queryKey,
    queryFn: () => purchasingApi.recentVendorBillExports(workspaceId),
    enabled: open,
    meta: { persist: false },
  });
  const prepare = useMutation({
    mutationFn: ({ ids, key }: { ids: string[]; key: string }) =>
      purchasingApi.prepareVendorBillExport(workspaceId, ids, key),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey });
      onPrepared?.();
    },
  });
  const download = useMutation({
    mutationFn: async (id: string) => {
      const blob = await purchasingApi.downloadVendorBillExport(workspaceId, id);
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `vendor-bills-${id.slice(0, 16)}.zip`;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    },
  });
  const exportable = bills.filter(
    ({ status, sourceFilename }) => status !== "DRAFT" && sourceFilename
  );
  const selection = selected.filter((id) => exportable.some((bill) => bill.id === id));
  const prepared = prepare.data;
  const rows =
    recent.data?.items?.filter((batch) => batch.id !== prepared?.id && batch.rows.length > 0) ?? [];
  const title = (batch: VendorBillExportBatch) =>
    t("purchasing.billExport.batch", {
      reference: batch.id.slice(0, 12),
      count: batch.rows.length,
    });
  const busy = prepare.isPending || download.isPending;

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline">
          <Download className="size-4" aria-hidden="true" />
          {t("purchasing.billExport.title")}
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto" closeLabel={t("common.close")}>
        <DialogHeader>
          <DialogTitle>{t("purchasing.billExport.title")}</DialogTitle>
          <DialogDescription>
            {t("purchasing.billExport.description", { limit: MAX_VENDOR_BILLS_PER_EXPORT })}
          </DialogDescription>
        </DialogHeader>
        <fieldset className="space-y-2">
          <legend className="text-sm font-semibold">
            {t("purchasing.billExport.visibleBills")}
          </legend>
          {!exportable.length && (
            <p className="text-sm text-muted-foreground">{t("purchasing.billExport.empty")}</p>
          )}
          {exportable.map((bill) => {
            const checked = selection.includes(bill.id);
            return (
              <label
                key={bill.id}
                className="flex items-center gap-2 rounded-md border p-2 text-sm"
              >
                <input
                  type="checkbox"
                  checked={checked}
                  disabled={busy || (!checked && selection.length >= MAX_VENDOR_BILLS_PER_EXPORT)}
                  onChange={() => {
                    setSelected(
                      checked ? selection.filter((id) => id !== bill.id) : [...selection, bill.id]
                    );
                    prepare.reset();
                  }}
                />
                <span className="min-w-0 break-words">
                  {bill.billNumber ?? bill.sourceFilename}
                </span>
                <span className="ml-auto text-muted-foreground">
                  {t(`purchasing.statuses.${bill.status.toLowerCase()}`)}
                </span>
              </label>
            );
          })}
        </fieldset>
        {prepared && (
          <div className="space-y-2 rounded-md border p-3 text-sm">
            <p role="status" className="font-medium">
              {title(prepared)}
            </p>
            {prepared.skipped.length > 0 && (
              <ul className="space-y-1">
                {prepared.skipped.map(({ billId, reason, batchId }) => (
                  <li key={billId} className="break-words">
                    {bills.find((bill) => bill.id === billId)?.billNumber ?? billId} ·{" "}
                    {t(`purchasing.billExport.skips.${reason}`)}
                    {batchId && (
                      <Button
                        variant="link"
                        size="sm"
                        disabled={busy}
                        onClick={() => download.mutate(batchId)}
                      >
                        {batchId.slice(0, 12)}
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {prepared.rows.length > 0 && (
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() => download.mutate(prepared.id)}
              >
                {t("purchasing.billExport.download")}
              </Button>
            )}
          </div>
        )}
        {recent.isPending && (
          <LoadingSkeleton variant="list" label={t("purchasing.billExport.loading")} />
        )}
        {recent.isError && (
          <p role="alert" className="text-sm text-destructive">
            {t("purchasing.billExport.loadFailed")}
          </p>
        )}
        {rows.length > 0 && (
          <div className="space-y-2">
            <h3 className="text-sm font-semibold">{t("purchasing.billExport.recent")}</h3>
            <ul className="space-y-1">
              {rows.map((batch) => (
                <li
                  key={batch.id}
                  className="flex flex-wrap items-center justify-between gap-2 text-sm"
                >
                  <span>{title(batch)}</span>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() => download.mutate(batch.id)}
                  >
                    {t("purchasing.billExport.download")}
                  </Button>
                </li>
              ))}
            </ul>
          </div>
        )}
        {(prepare.error ?? download.error) && (
          <p role="alert" className="text-sm text-destructive">
            {(prepare.error ?? download.error)?.message}
          </p>
        )}
        <DialogFooter>
          <Button
            disabled={!selection.length || busy}
            onClick={() => prepare.mutate({ ids: selection, key: crypto.randomUUID() })}
          >
            {t(
              prepare.isPending
                ? "purchasing.billExport.preparing"
                : "purchasing.billExport.prepare"
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
