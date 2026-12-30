import { useState, type FormEvent, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useLocation } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { HttpError } from "@corely/api-client";
import {
  FinanceDocumentRouteSchema,
  FinanceRuleApprovalActionSchema,
  FinanceRuleDocumentKindSchema,
  FinanceRuleFollowUpSchema,
  FinanceRuleKnownPayerSchema,
  FinanceRuleOutcomeSchema,
  FinanceRulePreviewSchema,
  FinanceWorkspaceRulesSchema,
  ListFinanceRuleOutcomesSchema,
  ListSuppliersOutputSchema,
  SaveFinanceWorkspaceRulesSchema,
  type FinanceRuleSample,
  type FinanceWorkspaceRule,
  type FinanceWorkspaceRules,
} from "@corely/contracts";
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Input,
  LoadingSkeleton,
} from "@corely/ui";
import { apiClient } from "@corely/web-shared/lib/api-client";
import { useAuth } from "@corely/web-shared/lib/auth-provider";
import { PageHeader, PageLayout } from "@corely/web-shared/shared/crud";
import { useWorkspace } from "@corely/web-shared/shared/workspaces/workspace-provider";

const resource = "/finance-inbox/workspace-rules";
const selectClass = "h-10 w-full min-w-0 rounded-md border border-input bg-background px-3 text-sm";
const blankRule = (): FinanceWorkspaceRule => ({
  id: crypto.randomUUID(),
  name: "",
  enabled: true,
  condition: { documentKind: "CLAIM", payer: "PERSONAL_PAID" },
  onApproval: "MANUAL",
  followUps: [],
});

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="min-w-0 space-y-1 text-sm font-medium">
      <span className="block">{label}</span>
      {children}
    </label>
  );
}

function SupplierField({
  value,
  onChange,
  workspaceId,
}: {
  value?: string;
  onChange: (value?: string) => void;
  workspaceId: string;
}) {
  const { t } = useTranslation();
  const [search, setSearch] = useState("");
  const list = useQuery({
    queryKey: ["finance-rule-suppliers", workspaceId, search],
    queryFn: async () =>
      ListSuppliersOutputSchema.parse(
        await apiClient.get(
          `/purchasing/suppliers?${new URLSearchParams({ search, pageSize: "50" })}`
        )
      ),
  });
  const suppliers = list.data?.suppliers.filter(({ archivedAt }) => !archivedAt) ?? [];
  return (
    <div className="grid min-w-0 gap-2 sm:grid-cols-2">
      <Field label={t("financeRules.supplierSearch")}>
        <Input value={search} onChange={(event) => setSearch(event.target.value)} />
      </Field>
      <Field label={t("financeRules.supplier")}>
        <select
          className={selectClass}
          value={value ?? ""}
          onChange={(event) => onChange(event.target.value || undefined)}
        >
          <option value="">{t("financeRules.anySupplier")}</option>
          {value && !suppliers.some(({ id }) => id === value) && (
            <option value={value}>{value}</option>
          )}
          {suppliers.map(({ id, displayName }) => (
            <option key={id} value={id}>
              {displayName}
            </option>
          ))}
        </select>
      </Field>
    </div>
  );
}

function RuleFields({
  rule,
  onChange,
  workspaceId,
}: {
  rule: FinanceWorkspaceRule;
  onChange: (rule: FinanceWorkspaceRule) => void;
  workspaceId: string;
}) {
  const { t } = useTranslation();
  const { condition } = rule;
  const setCondition = (patch: Partial<FinanceWorkspaceRule["condition"]>) =>
    onChange({ ...rule, condition: { ...condition, ...patch } });
  const changeKind = (documentKind: FinanceWorkspaceRule["condition"]["documentKind"]) =>
    onChange({
      ...rule,
      condition: {
        ...condition,
        documentKind,
        payer:
          documentKind === "CLAIM"
            ? "PERSONAL_PAID"
            : documentKind === "VENDOR_BILL"
              ? "SUPPLIER_UNPAID"
              : condition.payer,
        supplierPartyId: documentKind === "VENDOR_BILL" ? condition.supplierPartyId : undefined,
      },
      onApproval: documentKind === "RECEIPT_DRAFT" ? "MANUAL" : rule.onApproval,
      followUps:
        documentKind === "VENDOR_BILL"
          ? rule.followUps
          : rule.followUps.filter((type) => type !== "SUPPLIER_CREDIT"),
    });
  return (
    <div className="space-y-4">
      <Field label={t("financeRules.ruleName")}>
        <Input
          maxLength={100}
          value={rule.name}
          onChange={(event) => onChange({ ...rule, name: event.target.value })}
        />
      </Field>
      <div className="grid min-w-0 gap-3 sm:grid-cols-2">
        <Field label={t("financeRules.documentKind")}>
          <select
            className={selectClass}
            value={condition.documentKind}
            onChange={(event) =>
              changeKind(FinanceRuleDocumentKindSchema.parse(event.target.value))
            }
          >
            {FinanceRuleDocumentKindSchema.options.map((kind) => (
              <option key={kind} value={kind}>
                {t(`financeInbox.source.${kind}`)}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t("financeRules.payer")}>
          <select
            className={selectClass}
            value={condition.payer}
            disabled={condition.documentKind === "CLAIM"}
            onChange={(event) => {
              const payer = FinanceRuleKnownPayerSchema.parse(event.target.value);
              onChange({
                ...rule,
                condition: { ...condition, payer },
                onApproval:
                  payer === "COMPANY_PAID" ||
                  (condition.documentKind === "VENDOR_BILL" && payer !== "SUPPLIER_UNPAID")
                    ? "MANUAL"
                    : rule.onApproval,
                followUps:
                  payer === "SUPPLIER_UNPAID"
                    ? rule.followUps
                    : rule.followUps.filter((type) => type !== "SUPPLIER_CREDIT"),
              });
            }}
          >
            {FinanceRuleKnownPayerSchema.options.map((payer) => (
              <option key={payer} value={payer}>
                {t(`financeRouting.payer.${payer}`, payer)}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t("financeRules.category")}>
          <Input
            value={condition.category ?? ""}
            maxLength={160}
            onChange={(event) => setCondition({ category: event.target.value || undefined })}
          />
        </Field>
        <Field label={t("financeRules.suggestCategory")}>
          <Input
            value={rule.suggestCategory ?? ""}
            maxLength={160}
            onChange={(event) =>
              onChange({ ...rule, suggestCategory: event.target.value || undefined })
            }
          />
        </Field>
      </div>
      {condition.documentKind === "VENDOR_BILL" && (
        <SupplierField
          value={condition.supplierPartyId}
          onChange={(supplierPartyId) => setCondition({ supplierPartyId })}
          workspaceId={workspaceId}
        />
      )}
      {(condition.documentKind === "CLAIM" ||
        (condition.documentKind === "VENDOR_BILL" && condition.payer === "SUPPLIER_UNPAID")) && (
        <Field label={t("financeRules.onApproval")}>
          <select
            className={selectClass}
            value={rule.onApproval}
            onChange={(event) =>
              onChange({
                ...rule,
                onApproval: FinanceRuleApprovalActionSchema.parse(event.target.value),
              })
            }
          >
            {FinanceRuleApprovalActionSchema.options.map((action) => (
              <option key={action} value={action}>
                {t(`financeRules.action.${action}`)}
              </option>
            ))}
          </select>
        </Field>
      )}
      <div className="flex flex-wrap gap-4">
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={rule.enabled}
            onChange={(event) => onChange({ ...rule, enabled: event.target.checked })}
          />
          {t("financeRules.ruleEnabled")}
        </label>
        {FinanceRuleFollowUpSchema.options
          .filter(
            (item) =>
              item !== "SUPPLIER_CREDIT" ||
              (condition.documentKind === "VENDOR_BILL" && condition.payer === "SUPPLIER_UNPAID")
          )
          .map((item) => (
            <label key={item} className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={rule.followUps.includes(item)}
                onChange={(event) =>
                  onChange({
                    ...rule,
                    followUps: event.target.checked
                      ? [...rule.followUps, item]
                      : rule.followUps.filter((type) => type !== item),
                  })
                }
              />
              {t(`financeRules.followUp.${item}`)}
            </label>
          ))}
      </div>
    </div>
  );
}

function RuleSettings({
  policy,
  workspaceId,
  policyKey,
}: {
  policy: FinanceWorkspaceRules;
  workspaceId: string;
  policyKey: readonly string[];
}) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const [enabled, setEnabled] = useState(policy.enabled);
  const [rules, setRules] = useState(policy.rules);
  const [sample, setSample] = useState<FinanceRuleSample>({
    documentKind: "CLAIM",
    payer: "PERSONAL_PAID",
  });
  const [validation, setValidation] = useState("");
  const draft = { expectedVersion: policy.version, rules, enabled };
  const preview = useMutation({
    mutationFn: async () =>
      FinanceRulePreviewSchema.parse(
        await apiClient.post(`${resource}/preview`, {
          draft: SaveFinanceWorkspaceRulesSchema.parse(draft),
          sample,
        })
      ),
  });
  const save = useMutation({
    mutationFn: async () =>
      FinanceWorkspaceRulesSchema.parse(
        await apiClient.put(resource, SaveFinanceWorkspaceRulesSchema.parse(draft))
      ),
    onSuccess: (value) => client.setQueryData(policyKey, value),
  });
  const outcomes = useQuery({
    queryKey: [...policyKey, "outcomes"],
    queryFn: async () =>
      ListFinanceRuleOutcomesSchema.parse(await apiClient.get(`${resource}/outcomes`)),
  });
  const retry = useMutation({
    mutationFn: async (id: string) =>
      FinanceRuleOutcomeSchema.parse(await apiClient.post(`${resource}/outcomes/${id}/retry`, {})),
    onSuccess: () => client.invalidateQueries({ queryKey: [...policyKey, "outcomes"] }),
  });
  const submit = (event: FormEvent, action: "save" | "preview") => {
    event.preventDefault();
    const parsed = SaveFinanceWorkspaceRulesSchema.safeParse(draft);
    if (!parsed.success) {
      setValidation(parsed.error.issues[0]?.message ?? t("financeRules.invalid"));
      return;
    }
    setValidation("");
    if (action === "save") save.mutate();
    else preview.mutate();
  };
  return (
    <>
      <form className="space-y-4" onSubmit={(event) => submit(event, "save")}>
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border p-4">
          <label className="flex items-center gap-2 text-sm font-medium">
            <input
              type="checkbox"
              checked={enabled}
              onChange={(event) => setEnabled(event.target.checked)}
            />
            {t("financeRules.policyEnabled")}
          </label>
          <Badge variant={policy.enabled ? "default" : "secondary"}>
            {t(policy.enabled ? "financeRules.active" : "financeRules.paused")}
          </Badge>
          <span className="text-sm text-muted-foreground">
            {t("financeRules.version", { version: policy.version })}
          </span>
        </div>
        {rules.map((rule) => (
          <Card key={rule.id}>
            <CardHeader className="flex flex-row items-start justify-between gap-2">
              <CardTitle className="break-words text-base">
                {rule.name || t("financeRules.newRule")}
              </CardTitle>
              <Button
                type="button"
                variant="ghost"
                onClick={() => setRules((items) => items.filter(({ id }) => id !== rule.id))}
              >
                {t("financeRules.remove")}
              </Button>
            </CardHeader>
            <CardContent>
              <RuleFields
                rule={rule}
                workspaceId={workspaceId}
                onChange={(value) =>
                  setRules((items) => items.map((item) => (item.id === value.id ? value : item)))
                }
              />
            </CardContent>
          </Card>
        ))}
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            disabled={rules.length >= 25}
            onClick={() => setRules((items) => [...items, blankRule()])}
          >
            {t("financeRules.add")}
          </Button>
          <Button type="submit" disabled={save.isPending}>
            {t("financeRules.save")}
          </Button>
        </div>
        {validation && (
          <p role="alert" className="text-sm text-destructive">
            {validation}
          </p>
        )}
        {save.isError && (
          <p role="alert" className="text-sm text-destructive">
            {t(
              save.error instanceof HttpError && save.error.status === 409
                ? "financeRules.conflict"
                : "financeRules.saveError"
            )}
          </p>
        )}
        {save.error instanceof HttpError && save.error.status === 409 && (
          <Button
            type="button"
            variant="outline"
            onClick={() => void client.invalidateQueries({ queryKey: policyKey })}
          >
            {t("financeRules.reload")}
          </Button>
        )}
      </form>

      <Card>
        <CardHeader>
          <CardTitle>{t("financeRules.preview")}</CardTitle>
        </CardHeader>
        <CardContent>
          <form onSubmit={(event) => submit(event, "preview")} className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label={t("financeRules.documentKind")}>
                <select
                  className={selectClass}
                  value={sample.documentKind}
                  onChange={(event) =>
                    setSample({
                      ...sample,
                      documentKind: FinanceRuleDocumentKindSchema.parse(event.target.value),
                      supplierPartyId: undefined,
                    })
                  }
                >
                  {FinanceRuleDocumentKindSchema.options.map((kind) => (
                    <option key={kind} value={kind}>
                      {t(`financeInbox.source.${kind}`)}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label={t("financeRules.payer")}>
                <select
                  className={selectClass}
                  value={sample.payer}
                  onChange={(event) =>
                    setSample({
                      ...sample,
                      payer: FinanceDocumentRouteSchema.parse(event.target.value),
                    })
                  }
                >
                  {FinanceDocumentRouteSchema.options.map((payer) => (
                    <option key={payer} value={payer}>
                      {t(`financeRouting.payer.${payer}`, payer)}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label={t("financeRules.category")}>
                <Input
                  value={sample.category ?? ""}
                  maxLength={160}
                  onChange={(event) =>
                    setSample({ ...sample, category: event.target.value || undefined })
                  }
                />
              </Field>
            </div>
            {sample.documentKind === "VENDOR_BILL" && (
              <SupplierField
                value={sample.supplierPartyId}
                onChange={(supplierPartyId) => setSample({ ...sample, supplierPartyId })}
                workspaceId={workspaceId}
              />
            )}
            <Button type="submit" variant="outline" disabled={preview.isPending}>
              {t("financeRules.test")}
            </Button>
          </form>
          {preview.isError && (
            <p role="alert" className="mt-3 text-sm text-destructive">
              {t("financeRules.previewError")}
            </p>
          )}
          {preview.data && (
            <div role="status" className="mt-4 space-y-1 rounded-md bg-muted p-3 text-sm">
              <p className="font-medium">
                {t(`financeRules.previewReason.${preview.data.reason}`)}
              </p>
              {preview.data.matches.length > 0 && (
                <p>{preview.data.matches.map(({ name }) => name).join(", ")}</p>
              )}
              {preview.data.suggestion && (
                <p>
                  {t(`financeInbox.source.${preview.data.suggestion.targetKind}`)}
                  {preview.data.suggestion.category && ` · ${preview.data.suggestion.category}`}
                </p>
              )}
              {preview.data.onApproval !== "MANUAL" && (
                <p>{t(`financeRules.action.${preview.data.onApproval}`)}</p>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t("financeRules.outcomes")}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {outcomes.isPending && (
            <LoadingSkeleton variant="list" label={t("financeRules.loadingOutcomes")} />
          )}
          {outcomes.isError && (
            <p role="alert" className="text-sm text-destructive">
              {t("financeRules.outcomeError")}
            </p>
          )}
          {outcomes.data?.items.length === 0 && (
            <p className="text-sm text-muted-foreground">{t("financeRules.noOutcomes")}</p>
          )}
          {outcomes.data?.items.map((outcome) => (
            <div
              key={outcome.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-3 text-sm"
            >
              <div className="min-w-0 break-words">
                <p className="font-medium">
                  {outcome.rule?.name ?? t(`financeRules.action.${outcome.action}`)}
                </p>
                <p>
                  {t(`financeRules.action.${outcome.action}`)} ·{" "}
                  {t(`financeRules.outcomeStatus.${outcome.status}`)}
                </p>
                {outcome.reason && (
                  <p className="text-muted-foreground">
                    {t(`financeRules.outcomeReason.${outcome.reason}`)}
                  </p>
                )}
              </div>
              {outcome.batchId && (
                <Button asChild size="sm" variant="outline">
                  <Link to={`/finance/payment-batches/${outcome.batchId}`}>
                    {t("financeRules.openBatch")}
                  </Link>
                </Button>
              )}
              {outcome.status === "FAILED" && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={retry.isPending}
                  onClick={() => retry.mutate(outcome.id)}
                >
                  {t("common.retry")}
                </Button>
              )}
            </div>
          ))}
          {retry.isError && (
            <p role="alert" className="text-sm text-destructive">
              {t("financeRules.retryError")}
            </p>
          )}
        </CardContent>
      </Card>
    </>
  );
}

export function FinanceWorkspaceRulesPage() {
  const { t } = useTranslation();
  const { state } = useLocation();
  const inboxPath =
    state?.inboxPath === "/expenses/finance-inbox" ? state.inboxPath : "/purchasing/finance-inbox";
  const { activeWorkspaceId } = useWorkspace();
  const { user } = useAuth();
  const policyKey = [
    "finance-workspace-rules",
    user?.userId ?? "",
    activeWorkspaceId ?? "",
  ] as const;
  const policy = useQuery({
    queryKey: policyKey,
    enabled: Boolean(activeWorkspaceId && user?.userId),
    queryFn: async () => FinanceWorkspaceRulesSchema.parse(await apiClient.get(resource)),
  });
  return (
    <PageLayout>
      <PageHeader
        title={t("financeRules.title")}
        back={{ to: inboxPath, label: t("financeInbox.title") }}
      />
      {!activeWorkspaceId && <p role="status">{t("financeInbox.selectWorkspace")}</p>}
      {activeWorkspaceId && policy.isPending && (
        <LoadingSkeleton variant="form" label={t("financeRules.loadingSettings")} />
      )}
      {policy.isError && (
        <p role="alert" className="text-sm text-destructive">
          {t(
            policy.error instanceof HttpError && policy.error.status === 403
              ? "financeRules.denied"
              : "financeRules.saveError"
          )}
        </p>
      )}
      {policy.data && activeWorkspaceId && (
        <RuleSettings
          key={`${activeWorkspaceId}:${policy.data.version}`}
          policy={policy.data}
          policyKey={policyKey}
          workspaceId={activeWorkspaceId}
        />
      )}
    </PageLayout>
  );
}
