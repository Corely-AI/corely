import { Button } from "@corely/ui";
import { useTranslation } from "react-i18next";

export function VendorBillMoneyBasisStatus({
  failed,
  onRetry,
}: {
  failed: boolean;
  onRetry: () => void;
}) {
  const { t } = useTranslation();

  if (!failed) {
    return (
      <p role="status" className="text-sm text-muted-foreground">
        {t("purchasing.vendorBills.checkingMoneyBasis")}
      </p>
    );
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <p role="alert" className="text-sm text-destructive">
        {t("purchasing.vendorBills.moneyBasisUnavailable")}
      </p>
      <Button type="button" variant="outline" size="sm" onClick={onRetry}>
        {t("common.retry")}
      </Button>
    </div>
  );
}
