import { normalizeError } from "@corely/api-client";
import { useTranslation } from "react-i18next";
import { PageLoadingSkeleton } from "@corely/web-shared/shared/components/page-loading-skeleton";
import { useUiCopy } from "@corely/web-shared/shared/i18n/ui-copy";
import { parseMinorUnitDecimal } from "@corely/web-shared/shared/lib/money-amount";
import { hasPermission, useEffectivePermissions } from "@corely/web-shared/shared/lib/permissions";
import { useState } from "react";
import {
  BillPaymentMethodSchema,
  RecordBillPaymentInputSchema,
  type BillPaymentMethod,
  type VendorBillDto,
} from "@corely/contracts";
import { useNavigate, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft } from "lucide-react";
import { Card, CardContent } from "@corely/ui";
import { Button } from "@corely/ui";
import { Input } from "@corely/ui";
import { Label } from "@corely/ui";
import { useWorkspace } from "@/shared/workspaces/workspace-provider";
import { purchasingApi } from "@/lib/purchasing-api";
import { canRecordVendorBillPayment, formatVendorBillMoney } from "../vendor-bill-money";

export default function RecordBillPaymentPage() {
  const { t } = useTranslation();
  const { id } = useParams<{ id: string }>();
  const { activeWorkspaceId } = useWorkspace();
  const permissions = useEffectivePermissions();

  const { data, isLoading, isError } = useQuery({
    queryKey: ["vendorBills", activeWorkspaceId, id],
    queryFn: () => purchasingApi.getVendorBill(id || ""),
    enabled: Boolean(id && activeWorkspaceId),
  });

  if (isLoading || permissions.isLoading) {
    return <PageLoadingSkeleton variant="form" />;
  }

  if (isError || !data || !activeWorkspaceId) {
    return (
      <p role="alert" className="p-6 text-destructive">
        {t("common.error")}
      </p>
    );
  }

  if (!hasPermission(permissions.data?.permissions, "purchasing.write")) {
    return (
      <p role="alert" className="p-6 text-destructive">
        {t("purchasing.vendorBills.paymentDenied")}
      </p>
    );
  }

  return (
    <BillPaymentForm
      key={`${activeWorkspaceId}:${data.id}`}
      bill={data}
      workspaceId={activeWorkspaceId}
    />
  );
}

function BillPaymentForm({ bill, workspaceId }: { bill: VendorBillDto; workspaceId: string }) {
  const { t } = useTranslation();
  const uiCopy = useUiCopy("ui.purchasing-recordbillpaymentpage");
  const navigate = useNavigate();
  const wholeDong = bill.currency === "VND" && bill.amountScale === 0;
  const external = bill.allowsExternalSettlement === true;
  const actionLabel = external
    ? t("purchasing.billReview.confirmPayment")
    : uiCopy("record-payment");
  const queryClient = useQueryClient();
  const [amount, setAmount] = useState(() => String(bill.totals.dueCents));
  const [paymentDate, setPaymentDate] = useState(new Date().toISOString().slice(0, 10));
  const [method, setMethod] = useState<BillPaymentMethod>("BANK_TRANSFER");
  const [reference, setReference] = useState("");
  const [idempotencyKey, setIdempotencyKey] = useState(() => crypto.randomUUID());
  const amountCents = parseMinorUnitDecimal(amount, 0);
  const validAmount =
    amountCents !== undefined && amountCents > 0 && amountCents <= bill.totals.dueCents;
  const input = RecordBillPaymentInputSchema.safeParse({
    vendorBillId: bill.id,
    amountCents,
    currency: bill.currency,
    paymentDate,
    method,
    reference: reference.trim() || undefined,
    idempotencyKey,
    confirmedExternally: external ? true : undefined,
  });

  const recordPayment = useMutation({
    mutationFn: (payment: Parameters<typeof purchasingApi.recordBillPayment>[0]) =>
      purchasingApi.recordBillPayment(payment),
    onSuccess: (updatedBill) => {
      queryClient.setQueryData(["vendorBills", workspaceId, bill.id], updatedBill);
      void queryClient.invalidateQueries({ queryKey: ["vendorBills", workspaceId] });
      navigate(`/purchasing/vendor-bills/${bill.id}`);
    },
  });
  const canRecord = canRecordVendorBillPayment(bill);
  const refreshRequestKey = () => setIdempotencyKey(crypto.randomUUID());

  return (
    <div className="p-6 lg:p-8 space-y-6 animate-fade-in">
      <div className="flex items-center gap-3">
        <Button
          variant="ghost"
          size="icon"
          aria-label={t("purchasing.vendorBills.detailTitle")}
          onClick={() => navigate(`/purchasing/vendor-bills/${bill.id}`)}
        >
          <ArrowLeft className="h-5 w-5" />
        </Button>
        <h1 className="text-h1 text-foreground">{actionLabel}</h1>
      </div>

      <Card className="max-w-2xl">
        <CardContent className="p-6 space-y-4">
          <div className="flex justify-between gap-2 text-sm">
            <span>{t("purchasing.vendorBills.amounts.due")}</span>
            <strong>
              {formatVendorBillMoney(
                bill.totals.dueCents,
                bill.currency,
                t("common.locale"),
                bill.amountScale
              )}
            </strong>
          </div>
          {!canRecord ? (
            <p role="alert" className="text-sm text-destructive">
              {t("purchasing.vendorBills.paymentUnavailable")}
            </p>
          ) : (
            <form
              className="space-y-4"
              onSubmit={(event) => {
                event.preventDefault();
                if (
                  validAmount &&
                  input.success &&
                  (!external || reference.trim()) &&
                  !recordPayment.isPending
                ) {
                  recordPayment.mutate(input.data);
                }
              }}
            >
              {external && (
                <p className="text-sm text-muted-foreground">
                  {t("purchasing.billReview.confirmPaymentHelp")}
                </p>
              )}
              <fieldset className="grid grid-cols-1 gap-4" disabled={recordPayment.isPending}>
                <div className="space-y-2">
                  <Label htmlFor="supplier-payment-amount">
                    {wholeDong
                      ? t("purchasing.vendorBills.paymentAmountVnd")
                      : uiCopy("amount-cents")}
                  </Label>
                  <Input
                    id="supplier-payment-amount"
                    inputMode="numeric"
                    value={amount}
                    aria-invalid={!validAmount}
                    aria-describedby={validAmount ? undefined : "supplier-payment-error"}
                    onChange={(event) => {
                      setAmount(event.target.value);
                      refreshRequestKey();
                    }}
                  />
                  {!validAmount && (
                    <p id="supplier-payment-error" className="text-sm text-destructive">
                      {t("purchasing.vendorBills.invalidPaymentAmount")}
                    </p>
                  )}
                </div>
                <div className="space-y-2">
                  <Label htmlFor="supplier-payment-date">{uiCopy("payment-date")}</Label>
                  <Input
                    id="supplier-payment-date"
                    type="date"
                    value={paymentDate}
                    onChange={(event) => {
                      setPaymentDate(event.target.value);
                      refreshRequestKey();
                    }}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="supplier-payment-method">{uiCopy("method")}</Label>
                  <select
                    id="supplier-payment-method"
                    className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                    value={method}
                    onChange={(event) => {
                      setMethod(BillPaymentMethodSchema.parse(event.target.value));
                      refreshRequestKey();
                    }}
                  >
                    <option value="BANK_TRANSFER">{uiCopy("bank-transfer")}</option>
                    <option value="CASH">{uiCopy("cash")}</option>
                    {!wholeDong && <option value="CARD">{uiCopy("card")}</option>}
                    {!wholeDong && <option value="OTHER">{uiCopy("other")}</option>}
                  </select>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="supplier-payment-reference">
                    {external
                      ? t("purchasing.billReview.confirmationReference")
                      : uiCopy("reference")}
                  </Label>
                  <Input
                    id="supplier-payment-reference"
                    required={external}
                    maxLength={external ? 150 : undefined}
                    value={reference}
                    onChange={(event) => {
                      setReference(event.target.value);
                      refreshRequestKey();
                    }}
                  />
                </div>
              </fieldset>

              {recordPayment.isError && (
                <p role="alert" className="text-sm text-destructive">
                  {normalizeError(recordPayment.error).detail}
                </p>
              )}
              <Button
                type="submit"
                variant="accent"
                disabled={
                  recordPayment.isPending ||
                  !validAmount ||
                  !input.success ||
                  (external && !reference.trim())
                }
              >
                {recordPayment.isPending ? uiCopy("recording") : actionLabel}
              </Button>
            </form>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
