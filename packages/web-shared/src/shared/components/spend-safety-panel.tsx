import { SpendSafetyReviewSchema, type ClearSpendHold } from "@corely/contracts";
import { Alert, AlertDescription, Button, Label, Textarea } from "@corely/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { apiClient } from "../../lib/api-client";

export function useSpendSafety(
  path: string | null,
  workspaceId: string | null | undefined,
  revision: string | undefined
) {
  const cache = useQueryClient();
  const endpoint = `${path}/spend-safety`;
  const queryKey = ["spend-safety", workspaceId, path, revision];
  const headers = { "X-Workspace-Id": workspaceId ?? "" };
  const query = useQuery({
    queryKey,
    queryFn: async () =>
      SpendSafetyReviewSchema.nullable().parse(
        await apiClient.request(endpoint, { headers }, { workspaceScope: "none" })
      ),
    enabled: Boolean(path && workspaceId),
    meta: { persist: false },
    retry: false,
  });
  const clear = useMutation({
    mutationFn: async (input: ClearSpendHold) =>
      SpendSafetyReviewSchema.parse(
        await apiClient.request(
          `${endpoint}/clear`,
          {
            method: "POST",
            headers: { ...headers, "Content-Type": "application/json" },
            body: JSON.stringify(input),
          },
          { workspaceScope: "none" }
        )
      ),
    onSettled: async () => cache.invalidateQueries({ queryKey }),
  });
  return { query, clear };
}

export function SpendSafetyPanel({ query, clear }: ReturnType<typeof useSpendSafety>) {
  const { t } = useTranslation();
  if (query.isError) {
    return (
      <Alert variant="destructive">
        <AlertDescription className="flex flex-wrap items-center justify-between gap-2 text-foreground">
          {t("spendSafety.unavailable")}
          <Button type="button" size="sm" variant="outline" onClick={() => void query.refetch()}>
            {t("spendSafety.retry")}
          </Button>
        </AlertDescription>
      </Alert>
    );
  }
  if (!query.data || query.data.status === "CLEAR") {
    return null;
  }
  const { status, canClear, revision, reasons, clearance } = query.data;
  return (
    <Alert variant={status === "HELD" ? "destructive" : "default"}>
      <AlertDescription className="space-y-3 break-words text-foreground">
        <p className="font-semibold">
          {t(status === "HELD" ? "spendSafety.held" : "spendSafety.cleared")}
        </p>
        <ul className="list-disc space-y-1 pl-5">
          {reasons.map((item) => (
            <li key={item}>{t(`spendSafety.reasons.${item}`)}</li>
          ))}
        </ul>
        {clearance && <p>{clearance.reason}</p>}
        {canClear && <ClearanceForm key={revision} revision={revision} clear={clear} />}
      </AlertDescription>
    </Alert>
  );
}

function ClearanceForm({
  revision,
  clear,
}: {
  revision: string;
  clear: ReturnType<typeof useSpendSafety>["clear"];
}) {
  const { t } = useTranslation();
  const reasonId = useId();
  const [reason, setReason] = useState("");
  return (
    <div className="space-y-2">
      <Label htmlFor={reasonId}>{t("spendSafety.reason")}</Label>
      <Textarea
        id={reasonId}
        maxLength={500}
        value={reason}
        onChange={(event) => setReason(event.target.value)}
      />
      <Button
        type="button"
        disabled={!reason.trim() || clear.isPending}
        onClick={() => clear.mutate({ revision, reason: reason.trim() })}
      >
        {t("spendSafety.clear")}
      </Button>
      {clear.isError && <p role="alert">{t("spendSafety.clearError")}</p>}
    </div>
  );
}
