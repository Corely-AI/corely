import type { VendorBillLineItemDto } from "@corely/contracts";
import { Button, Input, Label } from "@corely/ui";
import { Plus, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";

export type VendorBillDraftLine = Omit<VendorBillLineItemDto, "quantity" | "unitCostCents"> & {
  quantity: string;
  unitCost: string;
};

export function VendorBillLines({
  lines,
  editable,
  importedDraft,
  wholeDong,
  onChange,
}: {
  lines: VendorBillDraftLine[];
  editable: boolean;
  importedDraft: boolean;
  wholeDong: boolean;
  onChange: (lines: VendorBillDraftLine[]) => void;
}) {
  const { t } = useTranslation();
  const updateLine = (id: string, patch: Partial<VendorBillDraftLine>) =>
    onChange(lines.map((line) => (line.id === id ? { ...line, ...patch } : line)));

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-medium">{t("purchasing.fields.lineItems")}</h2>
        {importedDraft && (
          <Button
            size="sm"
            variant="outline"
            onClick={() =>
              onChange([
                ...lines,
                { id: crypto.randomUUID(), description: "", quantity: "1", unitCost: "0" },
              ])
            }
          >
            <Plus className="h-4 w-4" />
            {t("purchasing.invoiceEmail.addLine")}
          </Button>
        )}
      </div>
      {lines.map((item, index) => (
        <div
          key={item.id}
          className="grid grid-cols-[1fr_1fr_auto] items-end gap-2 sm:grid-cols-[2fr_1fr_1fr_auto]"
        >
          <div className="col-span-full space-y-1 sm:col-span-1">
            <Label htmlFor={`description-${item.id}`}>
              {t("purchasing.invoiceEmail.lineDescription")}
            </Label>
            <Input
              id={`description-${item.id}`}
              value={item.description}
              disabled={!importedDraft}
              onChange={(event) => updateLine(item.id, { description: event.target.value })}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor={`quantity-${item.id}`}>
              {t("purchasing.invoiceEmail.lineQuantity")}
            </Label>
            <Input
              id={`quantity-${item.id}`}
              type="number"
              min={1}
              step={wholeDong ? 1 : "any"}
              value={item.quantity}
              disabled={!editable}
              onChange={(event) => updateLine(item.id, { quantity: event.target.value })}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor={`amount-${item.id}`}>
              {t(
                wholeDong
                  ? "purchasing.vendorBills.unitCostVnd"
                  : "purchasing.invoiceEmail.lineUnitCents"
              )}
            </Label>
            <Input
              id={`amount-${item.id}`}
              inputMode="numeric"
              value={item.unitCost}
              disabled={!editable}
              onChange={(event) => updateLine(item.id, { unitCost: event.target.value })}
            />
          </div>
          {importedDraft && (
            <Button
              size="icon"
              variant="ghost"
              aria-label={t("purchasing.invoiceEmail.removeLine", { number: index + 1 })}
              onClick={() => onChange(lines.filter((line) => line.id !== item.id))}
            >
              <Trash2 className="h-4 w-4" />
            </Button>
          )}
        </div>
      ))}
    </div>
  );
}
