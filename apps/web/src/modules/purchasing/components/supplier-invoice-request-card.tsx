import { useState } from "react";
import { skipToken, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  SendSupplierInvoiceRequestSchema,
  type PurchaseOrderStatus,
  type SendSupplierInvoiceRequestInput,
} from "@corely/contracts";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import {
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
  LoadingSkeleton,
  Textarea,
} from "@corely/ui";
import { useWorkspace } from "@/shared/workspaces/workspace-provider";
import { hasPermission, useEffectivePermissions } from "@/shared/lib/permissions";
import { purchasingApi } from "@/lib/purchasing-api";

export function SupplierInvoiceRequestCard({
  orderId,
  orderStatus,
  orderReference,
}: {
  orderId: string;
  orderStatus: PurchaseOrderStatus;
  orderReference: string;
}) {
  const { t, i18n } = useTranslation();
  const { activeWorkspaceId } = useWorkspace();
  const { data: access } = useEffectivePermissions();
  const canRead = hasPermission(access?.permissions, "purchasing.read");
  const canWrite = hasPermission(access?.permissions, "purchasing.write");
  const queryClient = useQueryClient();
  const [composerOpen, setComposerOpen] = useState(false);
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
    mutationFn: ({
      workspaceId,
      input,
    }: {
      workspaceId: string;
      input: SendSupplierInvoiceRequestInput;
    }) => purchasingApi.sendSupplierInvoiceRequest(orderId, workspaceId, input),
    onSuccess: (_, { workspaceId }) => {
      setComposerOpen(false);
      return queryClient.invalidateQueries({
        queryKey: ["supplier-invoice-request", workspaceId, orderId],
      });
    },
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
                onClick={() => {
                  send.reset();
                  setComposerOpen(true);
                }}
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
            {composerOpen && recipient && (
              <Dialog
                open
                onOpenChange={(open) => {
                  if (!send.isPending) {
                    setComposerOpen(open);
                  }
                }}
              >
                <DialogContent>
                  <DialogHeader>
                    <DialogTitle>{t("purchasing.supplierInvoice.send")}</DialogTitle>
                    <DialogDescription>
                      {t("purchasing.supplierInvoice.details.linkExpiry")}
                    </DialogDescription>
                  </DialogHeader>
                  <form
                    className="space-y-4"
                    onSubmit={(event) => {
                      event.preventDefault();
                      const form = new FormData(event.currentTarget);
                      const input = SendSupplierInvoiceRequestSchema.safeParse({
                        recipient,
                        subject: form.get("subject"),
                        message: form.get("message"),
                      });
                      if (input.success && !send.isPending) {
                        send.mutate({ workspaceId: activeWorkspaceId, input: input.data });
                      }
                    }}
                  >
                    <div className="space-y-1">
                      <Label htmlFor="supplier-request-recipient">
                        {t("purchasing.supplierInvoice.details.to")}
                      </Label>
                      <Input
                        id="supplier-request-recipient"
                        type="email"
                        value={recipient}
                        readOnly
                      />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="supplier-request-subject">{t("common.subject")}</Label>
                      <Input
                        id="supplier-request-subject"
                        name="subject"
                        required
                        maxLength={200}
                        defaultValue={t("purchasing.supplierInvoice.details.emailSubject", {
                          reference: orderReference,
                        })}
                      />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="supplier-request-message">{t("common.message")}</Label>
                      <Textarea
                        id="supplier-request-message"
                        name="message"
                        required
                        maxLength={2000}
                        defaultValue={t("purchasing.supplierInvoice.details.emailMessage")}
                      />
                    </div>
                    {send.isError && (
                      <div className="space-y-2">
                        <p role="alert" className="text-sm text-destructive">
                          {t("purchasing.supplierInvoice.sendError")}
                        </p>
                        <Button
                          type="button"
                          variant="outline"
                          disabled={status.isFetching}
                          onClick={() =>
                            void status.refetch().then((result) => {
                              if (result.isSuccess) {
                                send.reset();
                              }
                            })
                          }
                        >
                          {t("purchasing.supplierInvoice.retry")}
                        </Button>
                      </div>
                    )}
                    <DialogFooter>
                      <Button
                        type="button"
                        variant="outline"
                        disabled={send.isPending}
                        onClick={() => setComposerOpen(false)}
                      >
                        {t("common.cancel")}
                      </Button>
                      <Button
                        type="submit"
                        disabled={send.isPending || status.isFetching || !status.data.canRequest}
                      >
                        {t(
                          send.isPending
                            ? "purchasing.supplierInvoice.sending"
                            : "purchasing.supplierInvoice.send"
                        )}
                      </Button>
                    </DialogFooter>
                  </form>
                </DialogContent>
              </Dialog>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
