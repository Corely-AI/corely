import { Button, Card, CardContent, Input, Label, LoadingSkeleton } from "@corely/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { purchasingApi } from "@/lib/purchasing-api";

export function VendorBillReviewSettings({ workspaceId }: { workspaceId: string }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const inputId = useId();
  const [changed, setChanged] = useState<string>();
  const queryKey = ["vendor-bill-review-route", workspaceId];
  const route = useQuery({
    queryKey,
    queryFn: () => purchasingApi.getVendorBillReviewRoute(workspaceId),
    retry: false,
  });
  const save = useMutation({
    mutationFn: (id: string | null) => purchasingApi.setVendorBillReviewRoute(workspaceId, id),
    onSuccess: (result) => {
      queryClient.setQueryData(queryKey, result);
      void queryClient.invalidateQueries({ queryKey: ["vendor-bill-review", workspaceId] });
      setChanged(undefined);
    },
  });
  if (route.isPending) {
    return <LoadingSkeleton variant="form" label={t("purchasing.billReview.route")} />;
  }
  if (!route.data) {
    return null;
  }
  const value = changed ?? route.data.policyId ?? "";
  return (
    <Card>
      <CardContent className="space-y-4 p-6">
        <h2 className="text-lg font-semibold">{t("purchasing.billReview.route")}</h2>
        <p className="text-sm text-muted-foreground">{t("purchasing.billReview.routeHelp")}</p>
        <form
          className="space-y-2 max-w-md"
          onSubmit={(event) => {
            event.preventDefault();
            save.mutate(value.trim() || null);
          }}
        >
          <Label htmlFor={inputId}>{t("purchasing.billReview.policy")}</Label>
          <Input
            id={inputId}
            value={value}
            maxLength={100}
            onChange={(event) => setChanged(event.target.value)}
          />
          <Button
            size="sm"
            disabled={save.isPending || (value.trim() || null) === route.data.policyId}
          >
            {t("common.save")}
          </Button>
        </form>
        {save.error && (
          <p className="text-sm text-destructive" role="alert">
            {save.error.message}
          </p>
        )}
      </CardContent>
    </Card>
  );
}
