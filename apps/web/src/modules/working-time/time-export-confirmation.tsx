import { useTranslation } from "react-i18next";
import {
  Alert,
  AlertDescription,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@corely/ui";
import { formatMonth } from "./working-time-format";

export function TimeExportConfirmation({
  count,
  adjustments,
  offset,
  relatedMonths,
  month,
  pending,
  failed,
  stale,
  onClose,
  onConfirm,
}: {
  count: number;
  adjustments: number;
  offset: boolean;
  relatedMonths: string[];
  month: string;
  pending: boolean;
  failed: string | null;
  stale: boolean;
  onClose: () => void;
  onConfirm: () => void;
}) {
  const { t, i18n } = useTranslation();
  return (
    <Dialog open onOpenChange={(open) => !open && !pending && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {t(offset ? "workingTime.exports.offset" : "workingTime.exports.confirmTitle")}
          </DialogTitle>
          <DialogDescription>
            {offset
              ? t("workingTime.exports.offsetConfirm")
              : t("workingTime.exports.confirmHint", { total: count })}
          </DialogDescription>
        </DialogHeader>
        {adjustments > 0 && (
          <p className="text-sm">
            {t("workingTime.exports.confirmAdjustments", { total: adjustments })}
          </p>
        )}
        {relatedMonths.length > 0 && (
          <p className="text-sm">
            {t("workingTime.exports.reconcileTogether", {
              months: [month, ...relatedMonths]
                .sort()
                .map((value) => formatMonth(value, i18n.language))
                .join(", "),
            })}
          </p>
        )}
        {failed && (
          <Alert variant="destructive">
            <AlertDescription>{failed}</AlertDescription>
          </Alert>
        )}
        <DialogFooter className="gap-2">
          <Button variant="outline" disabled={pending} onClick={onClose}>
            {t("workingTime.cancel")}
          </Button>
          <Button disabled={pending || stale} onClick={onConfirm}>
            {t(offset ? "workingTime.exports.offset" : "workingTime.exports.create")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
