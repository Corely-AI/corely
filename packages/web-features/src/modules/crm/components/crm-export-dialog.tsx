import { useEffect, useId, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Download } from "lucide-react";
import {
  CrmExportQuerySchema,
  type CrmExportField,
  type CrmExportQuery,
  type CrmDealExportSourceSchema,
} from "@corely/contracts";
import type { z } from "zod";
import {
  Button,
  Checkbox,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  Skeleton,
} from "@corely/ui";
import { crmExportsApi } from "@corely/web-shared/lib/crm-exports-api";
import { useCrmExports } from "../hooks/use-crm-exports";
import { ImportError } from "./crm-import-ui";
import { CrmSelect } from "./crm-select";
type WithoutFields<T> = T extends CrmExportQuery ? Omit<T, "fields"> : never;
export type CrmExportSource = WithoutFields<CrmExportQuery>;
export function CrmExportDialog({
  source,
  savedSource,
  primary = false,
}: {
  source: CrmExportSource;
  savedSource?: z.infer<typeof CrmDealExportSourceSchema>;
  primary?: boolean;
}) {
  const { objects, key } = useCrmExports();
  const [open, setOpen] = useState(false);
  const { t } = useTranslation();
  if (!objects.includes(source.object)) {
    return null;
  }
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant={primary ? "accent" : "outline"}>
          <Download className="size-4" aria-hidden="true" />
          {t("crm.exports.new")}
        </Button>
      </DialogTrigger>
      <DialogContent
        closeLabel={t("common.close")}
        className="max-h-[90dvh] overflow-y-auto sm:max-w-xl"
      >
        <DialogHeader className="px-12 sm:pl-0 sm:pr-12">
          <DialogTitle>{t("crm.exports.new")}</DialogTitle>
          <DialogDescription>{t("crm.exports.scopeHelp")}</DialogDescription>
        </DialogHeader>
        {open && (
          <ExportForm
            key={JSON.stringify(key("request"))}
            source={source}
            savedSource={savedSource}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}
function ExportForm({
  source,
  savedSource,
}: {
  source: CrmExportSource;
  savedSource?: z.infer<typeof CrmDealExportSourceSchema>;
}) {
  const { t } = useTranslation();
  const id = useId();
  const { key } = useCrmExports();
  const client = useQueryClient();
  const navigate = useNavigate();
  const [selected, setSelected] = useState<CrmExportField[] | null>(null);
  const [mode, setMode] = useState("CURRENT");
  const replay = useRef<{ signature: string; key: string }>();
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const metadata = useQuery({
    queryKey: key("metadata", source.object),
    queryFn: () => crmExportsApi.metadata(source.object),
    meta: { persist: false },
  });
  const fields = selected ?? metadata.data?.fields ?? [];
  const mutation = useMutation({
    mutationFn: async () => {
      const query = CrmExportQuerySchema.parse({
        ...source,
        fields,
        ...(source.object === "DEALS" && mode === "SAVED_VIEW" && savedSource
          ? { source: savedSource }
          : {}),
      });
      const signature = JSON.stringify(query);
      if (replay.current?.signature !== signature) {
        replay.current = { signature, key: crypto.randomUUID() };
      }
      return crmExportsApi.create({ query, idempotencyKey: replay.current.key });
    },
    onSuccess: async (job) => {
      if (!mounted.current) {
        return;
      }
      await client.invalidateQueries({ queryKey: key() });
      navigate("/crm/exports/" + job.id);
    },
  });
  return (
    <form
      className="space-y-5"
      onSubmit={(event) => {
        event.preventDefault();
        mutation.mutate();
      }}
    >
      {savedSource && (
        <div className="space-y-2">
          <label className="text-sm font-medium" htmlFor={id + "-source"}>
            {t("crm.exports.source")}
          </label>
          <CrmSelect
            id={id + "-source"}
            className="w-full"
            value={mode}
            onValueChange={setMode}
            disabled={mutation.isPending}
            options={[
              { value: "CURRENT", label: t("crm.exports.current") },
              { value: "SAVED_VIEW", label: t("crm.exports.saved") },
            ]}
          />
        </div>
      )}
      {metadata.isPending ? (
        <div role="status" aria-label={t("common.loading")} className="grid gap-x-4 sm:grid-cols-2">
          <span className="sr-only">{t("common.loading")}</span>
          {Array.from({ length: 10 }, (_, index) => (
            <div key={index} aria-hidden="true" className="flex min-h-11 items-center gap-2">
              <Skeleton className="size-4 shrink-0" />
              <Skeleton className="h-4 w-32" />
            </div>
          ))}
        </div>
      ) : metadata.isError ? (
        <ImportError error={metadata.error} retry={() => void metadata.refetch()} />
      ) : (
        <fieldset disabled={mutation.isPending} className="space-y-3">
          <legend className="text-sm font-semibold">{t("crm.exports.fields")}</legend>
          <div className="grid gap-x-4 sm:grid-cols-2">
            {metadata.data.fields.map((field) => (
              <label key={field} className="flex min-h-11 items-center gap-2 text-sm">
                <Checkbox
                  checked={fields.includes(field)}
                  onCheckedChange={(checked) =>
                    setSelected(
                      checked === true
                        ? [...fields, field]
                        : fields.filter((value) => value !== field)
                    )
                  }
                />
                <span className="break-words">{t("crm.exports.field." + field)}</span>
              </label>
            ))}
          </div>
        </fieldset>
      )}
      <p className="text-sm text-muted-foreground">{t("crm.exports.retention")}</p>
      {mutation.isError && <ImportError error={mutation.error} />}
      <DialogFooter>
        <Button
          type="submit"
          variant="accent"
          disabled={
            mutation.isPending || metadata.isPending || metadata.isError || fields.length === 0
          }
        >
          {t(mutation.isPending ? "common.loading" : "crm.exports.create")}
        </Button>
      </DialogFooter>
    </form>
  );
}
