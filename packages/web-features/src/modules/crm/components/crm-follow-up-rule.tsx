import { useState } from "react";
import { normalizeError } from "@corely/api-client";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import {
  Button,
  Card,
  CardContent,
  Input,
  Label,
  LoadingSkeleton,
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@corely/ui";
import type { CrmFollowUpRule } from "@corely/contracts";
import { crmReportsApi } from "@corely/web-shared/lib/crm-reports-api";
import { useCrmSearchScope, useCrmScopeSignal } from "../hooks/use-crm-favorites";
import { ImportError, useImportRequestKey } from "./crm-import-ui";
export function CrmFollowUpRuleSettings() {
  const { t } = useTranslation(),
    { key } = useCrmSearchScope();
  const query = useQuery({
    queryKey: key("won-follow-up-rule"),
    queryFn: ({ signal }) => crmReportsApi.rule(signal),
    meta: { persist: false },
  });
  if (query.isPending) {
    return <LoadingSkeleton variant="form" label={t("common.loading")} />;
  }
  if (query.isError) {
    return <ImportError error={query.error} retry={() => void query.refetch()} />;
  }
  return <RuleEditor key={query.data.version} rule={query.data} />;
}
function RuleEditor({ rule }: { rule: CrmFollowUpRule }) {
  const { t, i18n } = useTranslation(),
    { key } = useCrmSearchScope(),
    signal = useCrmScopeSignal(),
    requests = useImportRequestKey(),
    client = useQueryClient();
  const [subject, setSubject] = useState(rule.subject),
    [days, setDays] = useState(String(rule.dueDays));
  const [confirm, setConfirm] = useState<boolean>();
  const save = useMutation({
    mutationFn: () => {
      const fields = {
        enabled: confirm!,
        subject,
        dueDays: Number(days),
        expectedVersion: rule.version,
        confirmed: true as const,
      };
      return crmReportsApi.saveRule(
        { ...fields, idempotencyKey: requests.get(JSON.stringify(fields)) },
        signal()
      );
    },
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: key("won-follow-up-rule") });
    },
  });
  return (
    <Card>
      <CardContent className="space-y-4 p-5">
        <h2 className="text-lg font-semibold">{t("crm.reports.ruleTitle")}</h2>
        <p className="text-sm text-muted-foreground">{t("crm.reports.ruleHelp")}</p>
        <p className="text-sm font-medium" role="status">
          {t(rule.enabled ? "crm.reports.ruleEnabled" : "crm.reports.ruleDisabled")}
        </p>
        {rule.approvedAt && (
          <p className="text-xs text-muted-foreground">
            {t("crm.reports.ruleApproved", {
              date: new Intl.DateTimeFormat(i18n.language, {
                dateStyle: "medium",
                timeStyle: "short",
              }).format(new Date(rule.approvedAt)),
            })}
          </p>
        )}
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            save.reset();
            setConfirm(true);
          }}
        >
          <div className="space-y-2">
            <Label htmlFor="rule-subject">{t("crm.reports.subject")}</Label>
            <Input
              id="rule-subject"
              value={subject}
              onChange={(event) => setSubject(event.target.value)}
              maxLength={200}
              required
            />
          </div>
          <div className="max-w-xs space-y-2">
            <Label htmlFor="rule-days">{t("crm.reports.dueDays")}</Label>
            <Input
              id="rule-days"
              type="number"
              min={1}
              max={30}
              step={1}
              value={days}
              onChange={(event) => setDays(event.target.value)}
              required
            />
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="accent" type="submit">
              {t("crm.reports.enableRule")}
            </Button>
            {rule.enabled && (
              <Button
                variant="outline"
                type="button"
                onClick={() => {
                  save.reset();
                  setConfirm(false);
                }}
              >
                {t("crm.reports.pauseRule")}
              </Button>
            )}
          </div>
        </form>
        <Dialog
          open={confirm !== undefined}
          onOpenChange={(open) => {
            if (!open && !save.isPending) {
              setConfirm(undefined);
            }
          }}
        >
          <DialogContent closeLabel={t("common.close")}>
            <DialogHeader>
              <DialogTitle>
                {t(confirm ? "crm.reports.enableRule" : "crm.reports.pauseRule")}
              </DialogTitle>
              <DialogDescription>
                {t(confirm ? "crm.reports.ruleConfirm" : "crm.reports.pauseConfirm")}
              </DialogDescription>
            </DialogHeader>
            {confirm && (
              <p className="break-words text-sm">
                {t("crm.reports.rulePreview", { subject, days })}
              </p>
            )}
            {save.isError && (
              <ImportError
                error={save.error}
                detail={
                  normalizeError(save.error).status === 409 ? t("crm.reports.ruleStale") : undefined
                }
                retry={() => {
                  setConfirm(undefined);
                  void client.invalidateQueries({ queryKey: key("won-follow-up-rule") });
                }}
              />
            )}
            <div className="flex flex-wrap gap-2">
              <Button variant="accent" disabled={save.isPending} onClick={() => save.mutate()}>
                {t("common.confirm")}
              </Button>
              <Button
                variant="outline"
                disabled={save.isPending}
                onClick={() => setConfirm(undefined)}
              >
                {t("common.cancel")}
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      </CardContent>
    </Card>
  );
}
