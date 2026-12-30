import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button, Input, Label } from "@corely/ui";
import { useAuth } from "@corely/web-shared/lib/auth-provider";
import { customersApi } from "@corely/web-shared/lib/customers-api";
import { hasPermission, useEffectivePermissions } from "@corely/web-shared/shared/lib/permissions";
import { useWorkspace } from "@corely/web-shared/shared/workspaces/workspace-provider";
import { useTranslation } from "react-i18next";

export function MealCustomerReference({
  value,
  onChange,
}: {
  value?: string;
  onChange: (id: string | undefined) => void;
}) {
  const { t } = useTranslation();
  const { activeWorkspaceId } = useWorkspace();
  const { user } = useAuth();
  const permissions = useEffectivePermissions();
  const canSearch = hasPermission(permissions.data?.permissions, "party.customers.read");
  const [query, setQuery] = useState("");
  const [selectedName, setSelectedName] = useState<string>();
  const results = useQuery({
    queryKey: [
      "expense-meal-customers",
      user?.activeTenantId,
      activeWorkspaceId,
      user?.userId,
      query.trim(),
    ],
    queryFn: () => customersApi.listCustomers({ q: query.trim(), pageSize: 10, role: "CUSTOMER" }),
    enabled: canSearch && Boolean(activeWorkspaceId) && !value && query.trim().length >= 2,
    retry: false,
    meta: { persist: false },
  });

  if (value) {
    return (
      <div className="flex flex-wrap items-center gap-2 text-sm">
        {selectedName ?? t("expenses.capture.customerSelected")}
        <Button type="button" size="sm" variant="ghost" onClick={() => onChange(undefined)}>
          {t("expenses.capture.removeCustomer")}
        </Button>
      </div>
    );
  }
  if (!canSearch) {
    return null;
  }
  return (
    <div className="space-y-2">
      <Label htmlFor="expense-meal-customer">{t("expenses.capture.customer")}</Label>
      <Input
        id="expense-meal-customer"
        maxLength={160}
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />
      {query.trim().length >= 2 && results.isPending && (
        <p role="status" className="text-sm text-muted-foreground">
          {t("common.loading")}
        </p>
      )}
      {results.isError && (
        <p role="status" className="text-sm text-muted-foreground">
          {t("expenses.capture.customerUnavailable")}
        </p>
      )}
      {results.data?.customers.map(({ id, displayName }) => (
        <Button
          className="block h-auto max-w-full whitespace-normal text-left"
          key={id}
          type="button"
          variant="ghost"
          onClick={() => {
            setQuery("");
            setSelectedName(displayName);
            onChange(id);
          }}
        >
          {displayName}
        </Button>
      ))}
    </div>
  );
}
