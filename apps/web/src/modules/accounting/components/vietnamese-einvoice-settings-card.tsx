import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import {
  VietnameseEInvoiceSettingsInputSchema,
  type VietnameseEInvoiceSettings,
  type VietnameseEInvoiceSettingsInput,
} from "@corely/contracts";
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Input,
  Label,
} from "@corely/ui";
import { invoicesApi } from "@corely/web-shared/lib/invoices-api";
import { useWorkspace } from "@corely/web-shared/shared/workspaces/workspace-provider";
import { withWorkspace } from "@corely/web-shared/shared/workspaces/workspace-query-keys";

export function VietnameseEInvoiceSettingsCard({ legalEntityId }: { legalEntityId: string }) {
  const { t } = useTranslation();
  const { activeWorkspaceId } = useWorkspace();
  const queryClient = useQueryClient();
  const queryKey = withWorkspace(
    ["vietnamese-einvoice", "settings", legalEntityId],
    activeWorkspaceId
  );
  const settings = useQuery({
    queryKey,
    queryFn: ({ signal }) => invoicesApi.getVietnameseEInvoiceSettings(signal),
    enabled: Boolean(activeWorkspaceId),
    retry: false,
  });
  const update = useMutation({
    mutationFn: (input: VietnameseEInvoiceSettingsInput) =>
      invoicesApi.updateVietnameseEInvoiceSettings(input),
    onSuccess: async (updated) => {
      await queryClient.cancelQueries({ queryKey, exact: true });
      queryClient.setQueryData(queryKey, updated);
      void queryClient.invalidateQueries({
        queryKey: withWorkspace(["vietnamese-einvoice", "detail"], activeWorkspaceId),
      });
    },
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("invoices.vietnameseEInvoice.settingsTitle")}</CardTitle>
        <CardDescription>{t("invoices.vietnameseEInvoice.environment")}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {settings.isLoading && <p role="status">{t("invoices.vietnameseEInvoice.loading")}</p>}
        {settings.isError && !settings.data && (
          <div className="flex flex-wrap items-center gap-2">
            <p role="alert" className="text-sm">
              {t("invoices.vietnameseEInvoice.settingsLoadFailed")}
            </p>
            <Button
              size="sm"
              variant="outline"
              disabled={settings.isFetching}
              onClick={() => void settings.refetch()}
            >
              {t("common.retry")}
            </Button>
          </div>
        )}
        {settings.data && settings.data.legalEntityId === legalEntityId && (
          <VietnameseEInvoiceSettingsForm
            key={`${activeWorkspaceId}:${legalEntityId}:${settings.data.series ?? ""}:${settings.data.enabled}`}
            settings={settings.data}
            pending={update.isPending}
            onUpdate={(input) => update.mutate(input)}
          />
        )}
        {(update.isError || (settings.data && settings.data.legalEntityId !== legalEntityId)) && (
          <p role="alert" className="text-sm text-destructive">
            {t("invoices.vietnameseEInvoice.settingsFailed")}
          </p>
        )}
        {update.isSuccess && (
          <p role="status" className="text-sm">
            {t("invoices.vietnameseEInvoice.settingsSaved")}
          </p>
        )}
      </CardContent>
    </Card>
  );
}

function VietnameseEInvoiceSettingsForm({
  settings,
  pending,
  onUpdate,
}: {
  settings: VietnameseEInvoiceSettings;
  pending: boolean;
  onUpdate: (input: VietnameseEInvoiceSettingsInput) => void;
}) {
  const { t } = useTranslation();
  const [series, setSeries] = useState(settings.series ?? "");
  const [enabled, setEnabled] = useState(settings.enabled);
  const control = VietnameseEInvoiceSettingsInputSchema.safeParse({
    legalEntityId: settings.legalEntityId,
    enabled,
    series,
  });
  const canSave =
    control.success &&
    (series.trim() !== settings.series || enabled !== settings.enabled) &&
    (settings.providerAvailable || !enabled);
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (control.success && canSave && !pending) {
      onUpdate(control.data);
    }
  };

  return (
    <form className="space-y-4" onSubmit={submit}>
      {!settings.providerAvailable && (
        <p role="status" className="text-sm text-muted-foreground">
          {t("invoices.vietnameseEInvoice.providerUnavailable")}
        </p>
      )}
      <p className="text-sm text-muted-foreground">
        {t("invoices.vietnameseEInvoice.settingsRecovery")}
      </p>
      <fieldset className="space-y-4" disabled={pending}>
        <div className="max-w-xs space-y-2">
          <Label htmlFor="vietnamese-einvoice-series">
            {t("invoices.vietnameseEInvoice.series")}
          </Label>
          <Input
            id="vietnamese-einvoice-series"
            value={series}
            onChange={(event) => setSeries(event.target.value.toUpperCase())}
            maxLength={7}
            aria-describedby="vietnamese-einvoice-series-example"
          />
          <p id="vietnamese-einvoice-series-example" className="text-sm text-muted-foreground">
            {t("invoices.vietnameseEInvoice.seriesHelp")}
          </p>
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            className="size-4"
            checked={enabled}
            disabled={!settings.providerAvailable && !enabled}
            onChange={(event) => setEnabled(event.target.checked)}
          />
          <span>{t("invoices.vietnameseEInvoice.enableSubmissions")}</span>
        </label>
      </fieldset>
      <Button type="submit" disabled={pending || !canSave}>
        {pending ? t("common.saving") : t("common.saveChanges")}
      </Button>
    </form>
  );
}
