import { useState, useRef } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { Button, LoadingSkeleton } from "@corely/ui";
import { CustomFieldsSection } from "@corely/web-shared/shared/custom-attributes";
import { crmFieldsApi } from "@corely/web-shared/lib/crm-fields-api";
import { useWorkspace } from "@corely/web-shared/shared/workspaces/workspace-provider";
import { hasPermission } from "@corely/web-shared/shared/lib/permissions";
import { type CrmFieldTarget, type CrmFieldSnapshot } from "@corely/contracts";
import { useCrmSearchScope, useCrmScopeSignal } from "../hooks/use-crm-favorites";
import { ImportError } from "./crm-import-ui";
export function CrmCustomFields({ target }: { target: CrmFieldTarget }) {
  const { key } = useCrmSearchScope();
  return <Fields key={JSON.stringify([key(), target])} target={target} />;
}
function Fields({ target }: { target: CrmFieldTarget }) {
  const { t } = useTranslation();
  const { key, permissions } = useCrmSearchScope();
  const { activeWorkspace } = useWorkspace();
  const client = useQueryClient();
  const queryKey = key("fields", target);
  const query = useQuery({
    queryKey,
    queryFn: ({ signal }) => crmFieldsApi.get(target, signal),
    meta: { persist: false },
  });
  const [draft, setDraft] = useState<{
    snapshot: CrmFieldSnapshot;
    values: Record<string, unknown>;
  }>();
  const pending = useRef<{ signature: string; key: string }>();
  const signal = useCrmScopeSignal();
  const access = permissions.data?.permissions;
  const manage =
    hasPermission(access, "crm.deals.manage") &&
    (target.type === "LEADS" ||
      target.type === "DEALS" ||
      hasPermission(access, "party.customers.manage"));
  const save = useMutation({
    mutationFn: async () => {
      if (!draft) {
        return;
      }
      const signature = JSON.stringify(draft);
      if (pending.current?.signature !== signature) {
        pending.current = { signature, key: crypto.randomUUID() };
      }
      return crmFieldsApi.set(
        target,
        {
          expectedVersion: draft.snapshot.version,
          values: draft.values,
          idempotencyKey: pending.current.key,
        },
        signal()
      );
    },
    onSuccess: (snapshot) => {
      if (snapshot) {
        client.setQueryData(queryKey, snapshot);
      }
      pending.current = undefined;
      setDraft(undefined);
    },
  });
  if (query.isPending) {
    return <LoadingSkeleton variant="form" label={t("common.loading")} />;
  }
  if (query.isError) {
    return <ImportError error={query.error} retry={() => void query.refetch()} />;
  }
  const snapshot = draft?.snapshot ?? query.data;
  if (!snapshot.definitions.length) {
    return <p className="p-4 text-sm text-muted-foreground">{t("crm.fields.empty")}</p>;
  }
  const entityType =
    target.type === "LEADS" ? "crm_lead" : target.type === "DEALS" ? "crm_deal" : "party";
  return (
    <section id="custom-fields" className="space-y-4" aria-label={t("common.customFields")}>
      <CustomFieldsSection
        entityType={entityType}
        entityId={target.id}
        definitionSource={snapshot.definitions}
        moneyCurrency={activeWorkspace?.currency}
        mode={draft ? "edit" : "read"}
        value={draft?.values ?? snapshot.values}
        onChange={(values) => setDraft({ snapshot, values })}
      />
      {save.isError && <ImportError error={save.error} />}
      {manage && (
        <div className="flex flex-wrap gap-2">
          {draft ? (
            <>
              <Button disabled={save.isPending} onClick={() => save.mutate()}>
                {t(save.isPending ? "common.saving" : "common.save")}
              </Button>
              <Button
                variant="outline"
                disabled={save.isPending}
                onClick={() => {
                  setDraft(undefined);
                  save.reset();
                  void query.refetch();
                }}
              >
                {t("common.cancel")}
              </Button>
            </>
          ) : (
            <Button
              variant="outline"
              onClick={() => {
                save.reset();
                setDraft({ snapshot, values: { ...snapshot.values } });
              }}
            >
              {t("common.edit")}
            </Button>
          )}
          {hasPermission(access, "settings.customization.manage") && (
            <Button asChild variant="ghost">
              <Link to={"/settings/custom-attributes/custom-fields?entityType=" + entityType}>
                {t("crm.fields.manage")}
              </Link>
            </Button>
          )}
        </div>
      )}
    </section>
  );
}
