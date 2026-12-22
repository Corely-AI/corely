import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ArrowDown, ArrowUp } from "lucide-react";
import {
  Button,
  Checkbox,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Label,
} from "@corely/ui";
import type { DealDto } from "@corely/contracts";
import { DealKanbanCard } from "./deal-kanban-card";
import type { useDealBoardSignals } from "../hooks/use-deal-board-signals";
import {
  replaceAvailableCardFields,
  type DealBoardCardField,
} from "../hooks/use-deal-board-appearance";

export function DealBoardCardSettings({
  available,
  fields,
  deal,
  cardContext,
  onClose,
  onSave,
}: {
  available: readonly DealBoardCardField[];
  fields: readonly DealBoardCardField[];
  deal?: DealDto;
  cardContext: ReturnType<typeof useDealBoardSignals>;
  onClose: () => void;
  onSave: (fields: DealBoardCardField[]) => void;
}) {
  const { t } = useTranslation();
  const [selected, setSelected] = useState([...fields]);
  const visible = selected.filter((field) => available.includes(field));
  const options = [...visible, ...available.filter((field) => !visible.includes(field))];

  function changeVisible(next: readonly DealBoardCardField[]) {
    setSelected((current) => replaceAvailableCardFields(current, next, available));
  }

  function move(field: DealBoardCardField, offset: -1 | 1) {
    const next = [...visible];
    const index = next.indexOf(field);
    const other = index + offset;
    if (index >= 0 && other >= 0 && other < next.length) {
      [next[index], next[other]] = [next[other], next[index]];
      changeVisible(next);
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          document.getElementById("crm-deal-card-settings")?.focus();
        }}
        className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl"
      >
        <DialogHeader>
          <DialogTitle>{t("crm.board.appearance.customize")}</DialogTitle>
          <DialogDescription>{t("crm.board.appearance.help")}</DialogDescription>
        </DialogHeader>
        <div className="grid gap-5 sm:grid-cols-2">
          <div className="space-y-2">
            {options.map((field) => {
              const label = t(`crm.board.card.${field}`);
              const index = visible.indexOf(field);
              return (
                <div key={field} className="flex items-center gap-2 rounded-md border p-2">
                  <Checkbox
                    id={`deal-card-field-${field}`}
                    checked={index >= 0}
                    onCheckedChange={(checked) =>
                      changeVisible(
                        checked === true
                          ? [...visible, field]
                          : visible.filter((item) => item !== field)
                      )
                    }
                  />
                  <Label className="flex-1" htmlFor={`deal-card-field-${field}`}>
                    {label}
                  </Label>
                  {index >= 0 && (
                    <>
                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        disabled={index === 0}
                        aria-label={t("crm.board.appearance.moveUp", { field: label })}
                        onClick={() => move(field, -1)}
                      >
                        <ArrowUp className="size-4" />
                      </Button>
                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        disabled={index === visible.length - 1}
                        aria-label={t("crm.board.appearance.moveDown", { field: label })}
                        onClick={() => move(field, 1)}
                      >
                        <ArrowDown className="size-4" />
                      </Button>
                    </>
                  )}
                </div>
              );
            })}
          </div>
          <section aria-label={t("crm.board.appearance.preview")} className="space-y-2">
            <h3 className="text-sm font-medium">{t("crm.board.appearance.preview")}</h3>
            {deal ? (
              <DealKanbanCard deal={deal} cardContext={cardContext} fields={visible} preview />
            ) : (
              <div className="space-y-2 rounded-lg border p-3 text-sm">
                <p className="font-medium">{t("crm.table.fields.title")}</p>
                {visible.map((field) => (
                  <p key={field}>{t(`crm.board.card.${field}`)}</p>
                ))}
              </div>
            )}
          </section>
        </div>
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={() => changeVisible(available)}>
            {t("crm.board.appearance.reset")}
          </Button>
          <Button type="button" variant="outline" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button type="button" variant="accent" onClick={() => onSave(visible)}>
            {t("common.save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
