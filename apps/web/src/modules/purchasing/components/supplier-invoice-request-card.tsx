import { skipToken, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { PurchaseOrderStatus } from "@corely/contracts";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { Button, Card, CardContent, CardHeader, CardTitle, LoadingSkeleton } from "@corely/ui";
import { useWorkspace } from "@/shared/workspaces/workspace-provider";
import { hasPermission, useEffectivePermissions } from "@/shared/lib/permissions";
import { purchasingApi } from "@/lib/purchasing-api";

export function SupplierInvoiceRequestCard({
  orderId,
  orderStatus,
}: {
  orderId: string;
  orderStatus: PurchaseOrderStatus;
}) {
  const { t, i18n } = useTranslation();
  const { activeWorkspaceId } = useWorkspace();
  const { data: access } = useEffectivePermissions();
  const canRead = hasPermission(access?.permissions, "purchasing.read");
  const canWrite = hasPermission(access?.permissions, "purchasing.write");
  const queryClient = useQueryClient();
  const queryKey = ["supplier-invoice-request", activeWorkspaceId, orderId, orderStatus];
  const status = useQuery({
    queryKey,
    queryFn:
      canRead && activeWorkspaceId
        ? ({ signal }) =>
            purchasingApi.getSupplierInvoiceRequest(orderId, activeWorkspaceId, signal)
        : skipToken,
    refetchInterval: (query) => {
      const state = query.state.data?.request?.state;
      if (state === "QUEUED" || state === "DELIVERY_RETRY") {
        return 5_000;
      }
      return state === "SENT" ? 30_000 : false;
    },
  });
  const send = useMutation({
    mutationFn: (workspaceId: string) =>
      purchasingApi.sendSupplierInvoiceRequest(orderId, workspaceId),
    onSuccess: (_, workspaceId) =>
      queryClient.invalidateQueries({
        queryKey: ["supplier-invoice-request", workspaceId, orderId],
      }),
  });

  if (!canRead || !activeWorkspaceId) {
    return null;
  }

  const request = status.data?.request;
  const recipient = status.data?.canRequest ? status.data.supplierEmail : request?.recipient;
  const expiry = request
    ? new Intl.DateTimeFormat(i18n.resolvedLanguage, { dateStyle: "medium" }).format(
        new Date(request.expiresAt)
      )
    : undefined;

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("purchasing.supplierInvoice.buyerTitle")}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        {status.isLoading && (
          <LoadingSkeleton variant="list" label={t("purchasing.supplierInvoice.loading")} />
        )}
        {status.isError && (
          <div className="space-y-2">
            <p role="alert" className="text-sm text-destructive">
              {t("purchasing.supplierInvoice.statusError")}
            </p>
            <Button variant="outline" type="button" onClick={() => void status.refetch()}>
              {t("purchasing.supplierInvoice.retry")}
            </Button>
          </div>
        )}
        {status.data && (
          <>
            {request ? (
              <p role="status" className="text-sm">
                {t(`purchasing.supplierInvoice.states.${request.state}`, { expiry })}
              </p>
            ) : status.data.canRequest ? (
              <p className="text-sm text-muted-foreground">
                {t("purchasing.supplierInvoice.sendHint")}
              </p>
            ) : (
              <p className="text-sm text-muted-foreground">
                {t("purchasing.supplierInvoice.unavailable")}
              </p>
            )}
            {recipient && (
              <p className="break-all text-sm text-muted-foreground">
                {t("purchasing.supplierInvoice.recipient", { email: recipient })}
              </p>
            )}
            {request?.vendorBillId && (
              <Button variant="outline" asChild>
                <Link to={`/purchasing/vendor-bills/${request.vendorBillId}`}>
                  {t("purchasing.supplierInvoice.reviewBill")}
                </Link>
              </Button>
            )}
            {status.data.canRequest && canWrite && (
              <Button
                type="button"
                disabled={send.isPending}
                onClick={() => send.mutate(activeWorkspaceId)}
              >
                {t(
                  send.isPending
                    ? "purchasing.supplierInvoice.sending"
                    : request
                      ? "purchasing.supplierInvoice.resend"
                      : "purchasing.supplierInvoice.send"
                )}
              </Button>
            )}
            {send.isError && (
              <p role="alert" className="text-sm text-destructive">
                {t("purchasing.supplierInvoice.sendError")}
              </p>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
