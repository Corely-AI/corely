import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { normalizeError } from "@corely/api-client";
import { Button, Card, CardContent, Input, Label, Skeleton, Textarea } from "@corely/ui";
import {
  RecordVendorBillVatReviewInputSchema,
  type RecordVendorBillVatReviewInput,
  type VendorBillDto,
  type VendorBillVatReview,
} from "@corely/contracts";
import { hasPermission, useEffectivePermissions } from "@corely/web-shared/shared/lib/permissions";
import { parseMinorUnitDecimal } from "@corely/web-shared/shared/lib/money-amount";
import { purchasingApi } from "@/lib/purchasing-api";

const fields = [
  ["invoiceEvidenceRef", "invoiceEvidence"],
  ["invoiceGrossMinor", "invoiceGross"],
  ["inputVatMinor", "inputVat"],
  ["supplierDayGrossMinor", "supplierDayGross"],
  ["deductibleVatMinor", "deductibleVat"],
  ["nonCashEvidenceRef", "paymentEvidence"],
] as const;

export function VietnameseVatReviewCard({
  bill,
  workspaceId,
}: {
  bill: VendorBillDto;
  workspaceId: string;
}) {
  const { t, i18n } = useTranslation();
  const permissions = useEffectivePermissions();
  const canReview =
    bill.amountScale === 0 &&
    (bill.status === "DRAFT" || bill.status === "APPROVED") &&
    hasPermission(permissions.data?.permissions, "purchasing.vat.review");
  const queryClient = useQueryClient();
  const queryKey = ["vendor-bill-vietnamese-vat", workspaceId, bill.id, bill.updatedAt];
  const { data, isLoading, isError } = useQuery({
    queryKey,
    queryFn: () => purchasingApi.getVietnameseVatReview(bill.id),
  });
  const [edit, setEdit] = useState<{
    review: VendorBillVatReview | null;
    billRevision: string;
  } | null>(null);
  const [error, setError] = useState(false);
  const save = useMutation({
    mutationFn: (input: RecordVendorBillVatReviewInput) =>
      purchasingApi.recordVietnameseVatReview(bill.id, input),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey, exact: true });
      setEdit(null);
    },
    onError: async (cause) => {
      if (normalizeError(cause).isConflict()) {
        await queryClient.invalidateQueries({ queryKey, exact: true });
      }
    },
  });

  const review = data?.review;
  if (bill.amountScale !== 0 && !review) {
    return null;
  }
  const money = new Intl.NumberFormat(i18n.language, { style: "currency", currency: "VND" });
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!edit) {
      return;
    }
    const form = new FormData(event.currentTarget);
    const value = (key: string) => String(form.get(key) ?? "").trim();
    const result = RecordVendorBillVatReviewInputSchema.safeParse({
      expectedVersion: edit.review?.version ?? 0,
      expectedBillRevision: edit.billRevision,
      invoiceEvidenceRef: value("invoiceEvidenceRef"),
      invoiceGrossMinor: parseMinorUnitDecimal(value("invoiceGrossMinor"), 0),
      inputVatMinor: parseMinorUnitDecimal(value("inputVatMinor"), 0),
      supplierDayGrossMinor: parseMinorUnitDecimal(value("supplierDayGrossMinor"), 0),
      deductibleVatMinor: value("deductibleVatMinor")
        ? parseMinorUnitDecimal(value("deductibleVatMinor"), 0)
        : null,
      nonCashEvidenceRef: value("nonCashEvidenceRef") || undefined,
      reason: value("reason"),
    });
    setError(!result.success);
    if (result.success) {
      save.mutate(result.data);
    }
  };

  return (
    <Card className="order-2 lg:order-none">
      <CardContent className="space-y-3 p-6">
        <h2 className="text-lg font-semibold">{t("purchasing.vnVatReview.title")}</h2>
        {isLoading && (
          <div className="space-y-2" role="status">
            <span className="sr-only">{t("purchasing.vnVatReview.loading")}</span>
            <Skeleton className="h-4 w-32 motion-reduce:animate-none" />
            <Skeleton className="h-4 w-48 max-w-full motion-reduce:animate-none" />
          </div>
        )}
        {isError && <p role="status">{t("purchasing.vnVatReview.unavailable")}</p>}
        {data?.stale && <p role="status">{t("purchasing.vnVatReview.stale")}</p>}
        {review && !edit && (
          <dl className="space-y-2 text-sm">
            <div>
              <dt>{t("purchasing.vnVatReview.inputVat")}</dt>
              <dd>{money.format(review.inputVatMinor)}</dd>
            </div>
            <div>
              <dt>{t("purchasing.vnVatReview.deductibleVat")}</dt>
              <dd>
                {review.deductibleVatMinor === null
                  ? t("purchasing.vnVatReview.pending")
                  : money.format(review.deductibleVatMinor)}
              </dd>
            </div>
            {review.nonDeductibleVatMinor !== null && (
              <div>
                <dt>{t("purchasing.vnVatReview.nonDeductibleVat")}</dt>
                <dd>{money.format(review.nonDeductibleVatMinor)}</dd>
              </div>
            )}
            <div>
              <dt>{t("purchasing.vnVatReview.invoiceEvidence")}</dt>
              <dd className="break-words">{review.invoiceEvidenceRef}</dd>
            </div>
            {review.nonCashEvidenceRef && (
              <div>
                <dt>{t("purchasing.vnVatReview.paymentEvidence")}</dt>
                <dd className="break-words">{review.nonCashEvidenceRef}</dd>
              </div>
            )}
          </dl>
        )}
        {data && canReview && !edit && (
          <Button
            variant="outline"
            onClick={() => setEdit({ review: data.review, billRevision: bill.updatedAt })}
          >
            {t("purchasing.vnVatReview.review")}
          </Button>
        )}
        {data && canReview && edit && (
          <form onSubmit={submit} className="space-y-3">
            {fields.map(([name, label]) => (
              <div className="space-y-1" key={name}>
                <Label htmlFor={`vn-vat-${name}`}>{t(`purchasing.vnVatReview.${label}`)}</Label>
                <Input
                  id={`vn-vat-${name}`}
                  name={name}
                  inputMode={name.endsWith("Minor") ? "numeric" : "text"}
                  defaultValue={edit.review?.[name] ?? ""}
                />
              </div>
            ))}
            <div className="space-y-1">
              <Label htmlFor="vn-vat-reason">{t("purchasing.vnVatReview.reason")}</Label>
              <Textarea id="vn-vat-reason" name="reason" defaultValue={edit.review?.reason ?? ""} />
            </div>
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {t("purchasing.vnVatReview.invalid")}
              </p>
            )}
            {save.isError && (
              <p role="alert" className="text-sm text-destructive">
                {t(
                  normalizeError(save.error).isConflict()
                    ? "purchasing.vnVatReview.saveConflict"
                    : "purchasing.vnVatReview.saveFailed"
                )}
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              <Button type="submit" disabled={save.isPending}>
                {t("purchasing.vnVatReview.save")}
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={save.isPending}
                onClick={() => {
                  setEdit(null);
                  setError(false);
                  save.reset();
                }}
              >
                {t("common.cancel")}
              </Button>
            </div>
          </form>
        )}
      </CardContent>
    </Card>
  );
}
