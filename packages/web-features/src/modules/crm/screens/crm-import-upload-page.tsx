import { useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Button, Input, Label } from "@corely/ui";
import {
  CrmImportDestinationSchema,
  type CrmImportDestination,
  type CrmImportUpload,
} from "@corely/contracts";
import { PageHeader, PageLayout } from "@corely/web-shared/shared/crud";
import { crmImportsApi } from "@corely/web-shared/lib/crm-imports-api";
import { useCrmImports } from "../hooks/use-crm-imports";
import {
  ImportGuard,
  ImportError,
  ImportSelect,
  useImportRequestKey,
} from "../components/crm-import-ui";

export default function CrmImportUploadPage() {
  return (
    <ImportGuard>
      <UploadForm />
    </ImportGuard>
  );
}
function UploadForm() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const client = useQueryClient();
  const { destinations, key } = useCrmImports();
  const keys = useImportRequestKey();
  const [destination, setDestination] = useState<CrmImportDestination>(destinations[0] ?? "PEOPLE");
  const [delimiter, setDelimiter] = useState<CrmImportUpload["delimiter"]>("AUTO");
  const [file, setFile] = useState<File | null>(null);
  const mutation = useMutation({
    mutationFn: async () => {
      if (!file || file.size === 0 || file.size > 1024 * 1024) {
        throw new Error(t("crm.imports.fileLimit"));
      }
      const bytes = new Uint8Array(await file.arrayBuffer());
      let binary = "";
      for (const byte of bytes) {
        binary += String.fromCharCode(byte);
      }
      return crmImportsApi.upload({
        destination,
        delimiter,
        fileName: file.name,
        base64: btoa(binary),
        idempotencyKey: keys.get(
          JSON.stringify([destination, delimiter, file.name, file.size, file.lastModified, binary])
        ),
      });
    },
    onSuccess: (job) => {
      keys.clear();
      void client.invalidateQueries({ queryKey: key("list") });
      navigate("/crm/imports/" + job.id);
    },
  });
  function submit(event: FormEvent) {
    event.preventDefault();
    mutation.mutate();
  }
  return (
    <PageLayout>
      <PageHeader
        title={t("crm.imports.new")}
        subtitle={t("crm.imports.uploadHelp")}
        back={{ to: "/crm/imports", label: t("crm.imports.back") }}
        actions={
          destinations.length > 0 && (
            <Button
              variant="accent"
              type="submit"
              form="crm-import-upload"
              disabled={mutation.isPending || !file}
            >
              {t(mutation.isPending ? "crm.imports.uploading" : "crm.imports.upload")}
            </Button>
          )
        }
      />
      {destinations.length === 0 ? (
        <p role="alert">{t("crm.imports.denied")}</p>
      ) : (
        <form
          id="crm-import-upload"
          onSubmit={submit}
          className="max-w-3xl space-y-5 rounded-lg border border-border bg-card p-5"
        >
          <ImportSelect
            id="import-destination"
            label={t("crm.imports.destination")}
            value={destination}
            options={destinations.map((value) => ({
              value,
              label: t("crm.imports.destinations." + value),
            }))}
            onChange={(value) => setDestination(CrmImportDestinationSchema.parse(value))}
            disabled={mutation.isPending}
          />
          <div className="space-y-2">
            <Label htmlFor="import-file">{t("crm.imports.file")}</Label>
            <Input
              id="import-file"
              type="file"
              accept=".csv,text/csv"
              required
              disabled={mutation.isPending}
              onChange={(event) => setFile(event.target.files?.[0] ?? null)}
              aria-describedby="import-file-help"
            />
            <p id="import-file-help" className="text-sm text-muted-foreground">
              {t("crm.imports.fileLimit")}
            </p>
          </div>
          <ImportSelect
            id="import-delimiter"
            label={t("crm.imports.delimiter")}
            value={delimiter === "\t" ? "TAB" : delimiter}
            options={["AUTO", ",", ";", "TAB"].map((value) => ({
              value,
              label: t(
                "crm.imports.delimiters." +
                  { AUTO: "auto", ",": "comma", ";": "semicolon", TAB: "tab" }[value]
              ),
            }))}
            onChange={(value) =>
              setDelimiter(value === "TAB" ? "\t" : (value as CrmImportUpload["delimiter"]))
            }
            disabled={mutation.isPending}
          />
          {mutation.isError && <ImportError error={mutation.error} />}
        </form>
      )}
      <p className="text-sm text-muted-foreground">{t("crm.imports.retention")}</p>
    </PageLayout>
  );
}
