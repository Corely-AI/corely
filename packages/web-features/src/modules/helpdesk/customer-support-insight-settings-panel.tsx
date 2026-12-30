import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button, Card, CardContent, CardHeader, CardTitle } from "@corely/ui";
import { privateCustomerQuery } from "./customer-support-client";
import { customerSupportCopy, customerSupportStatusCopy } from "./customer-support-copy";
import type { CustomerSupportViewProps } from "./customer-support-page";
import { supportInsightCopy } from "./support-insight-copy";

export function CustomerSupportInsightSettingsPanel({
  client,
  scope,
  locale,
}: Pick<CustomerSupportViewProps, "client" | "scope" | "locale">) {
  const c = supportInsightCopy(locale);
  const t = customerSupportStatusCopy(locale);
  const cache = useQueryClient();
  const settingsKey = ["customer-support-insight-settings", scope];
  const settings = useQuery({
    ...privateCustomerQuery,
    queryKey: settingsKey,
    queryFn: ({ signal }) => client.insightSettings(signal),
  });
  const [value, setValue] = useState<boolean>();
  const save = useMutation({
    mutationFn: client.saveInsightSettings,
    onSuccess: async (result) => {
      cache.setQueryData(settingsKey, result);
      setValue(undefined);
      await cache.invalidateQueries({ queryKey: ["customer-support-insights", scope] });
    },
  });
  return (
    <Card>
      <CardHeader>
        <CardTitle>{c.title}</CardTitle>
      </CardHeader>
      <CardContent>
        {settings.isPending && <p role="status">{t.loading}</p>}
        {settings.isError && <p role="alert">{t.loadFailed}</p>}
        {settings.data && (
          <form
            className="space-y-3"
            onSubmit={(event) => {
              event.preventDefault();
              if (value !== undefined) {
                save.mutate(value);
              }
            }}
          >
            <label className="flex min-h-10 items-center gap-2 text-sm font-medium">
              <input
                className="size-4"
                type="checkbox"
                checked={value ?? settings.data.enabled}
                disabled={save.isPending}
                onChange={(event) => {
                  save.reset();
                  setValue(event.currentTarget.checked);
                }}
              />
              {c.enable}
            </label>
            <Button
              type="submit"
              disabled={save.isPending || value === undefined || value === settings.data.enabled}
            >
              {c.save}
            </Button>
            {save.isSuccess && <p role="status">{customerSupportCopy(locale).saved}</p>}
            {save.isError && <p role="alert">{customerSupportCopy(locale).settingsFailed}</p>}
          </form>
        )}
      </CardContent>
    </Card>
  );
}
