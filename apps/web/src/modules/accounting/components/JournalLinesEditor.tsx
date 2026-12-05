import React, { type FC } from "react";
import { useTranslation } from "react-i18next";
import { Controller, useFieldArray, useWatch, type Control } from "react-hook-form";
import { Plus, Trash2 } from "lucide-react";
import { Button } from "@corely/ui";
import { Input } from "@corely/ui";
import { Label } from "@corely/ui";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@corely/ui";
import { AccountSelect } from "./AccountSelect";
import { Money } from "./Money";
import { MoneyAmountInput } from "@corely/web-shared/shared/components/money-amount-input";
import type { JournalEntryFormData } from "../schemas/journal-entry.schema";

const directions = ["Debit", "Credit"] as const;

interface JournalLinesEditorProps {
  control: Control<JournalEntryFormData>;
  currency: string;
  disabled?: boolean;
}

/**
 * Editor for journal entry lines with debit/credit columns and automatic balance calculation
 */
export const JournalLinesEditor: FC<JournalLinesEditorProps> = ({
  control,
  currency,
  disabled = false,
}) => {
  const { t } = useTranslation();
  const { fields, append, remove } = useFieldArray({ control, name: "lines" });
  const lines = useWatch({ control, name: "lines" }) ?? fields;
  const digits = currency.toUpperCase() === "VND" ? 0 : 2;

  // Calculate totals
  const totalDebits = lines
    .filter((line) => line.direction === "Debit")
    .reduce((sum, line) => sum + line.amountCents, 0);

  const totalCredits = lines
    .filter((line) => line.direction === "Credit")
    .reduce((sum, line) => sum + line.amountCents, 0);

  const imbalance = totalDebits - totalCredits;
  const isBalanced = imbalance === 0 && totalDebits > 0 && Number.isSafeInteger(totalDebits);

  const addLine = () => {
    append({
      ledgerAccountId: "",
      direction: "Debit",
      amountCents: 0,
      currency,
      lineMemo: undefined,
    });
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <Label>{t("accounting.journalLines.title")}</Label>
        <Button type="button" variant="outline" size="sm" onClick={addLine} disabled={disabled}>
          <Plus className="h-4 w-4 mr-1" />
          {t("accounting.journalLines.addLine")}
        </Button>
      </div>

      {lines.length === 0 ? (
        <div className="text-center py-8 text-muted-foreground border-2 border-dashed rounded-md">
          <p>
            {t("accounting.journalLines.emptyMessage", {
              action: t("accounting.journalLines.addLine"),
            })}
          </p>
        </div>
      ) : (
        <div className="border rounded-md overflow-x-auto">
          <table className="w-full">
            <thead className="bg-muted">
              <tr>
                <th className="text-left p-2 text-sm font-medium">
                  {t("accounting.journalLines.account")}
                </th>
                <th className="text-left p-2 text-sm font-medium w-32">
                  {t("accounting.journalLines.type")}
                </th>
                <th className="text-right p-2 text-sm font-medium w-40">
                  {t("accounting.journalLines.debit")}
                </th>
                <th className="text-right p-2 text-sm font-medium w-40">
                  {t("accounting.journalLines.credit")}
                </th>
                <th className="text-left p-2 text-sm font-medium">
                  {t("accounting.journalLines.memo")}
                </th>
                <th className="w-12"></th>
              </tr>
            </thead>
            <tbody>
              {fields.map((line, index) => (
                <tr key={line.id} className="border-t">
                  <td className="p-2">
                    <Controller
                      control={control}
                      name={`lines.${index}.ledgerAccountId`}
                      render={({ field }) => (
                        <AccountSelect
                          value={field.value}
                          onValueChange={field.onChange}
                          disabled={disabled}
                          placeholder={t("accounting.accountSelect.placeholder")}
                        />
                      )}
                    />
                  </td>
                  <td className="p-2">
                    <Controller
                      control={control}
                      name={`lines.${index}.direction`}
                      render={({ field }) => (
                        <Select
                          value={field.value}
                          onValueChange={field.onChange}
                          disabled={disabled}
                        >
                          <SelectTrigger aria-label={t("accounting.journalLines.type")}>
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="Debit">
                              {t("accounting.journalLines.debit")}
                            </SelectItem>
                            <SelectItem value="Credit">
                              {t("accounting.journalLines.credit")}
                            </SelectItem>
                          </SelectContent>
                        </Select>
                      )}
                    />
                  </td>
                  {directions.map((direction) => (
                    <td key={direction} className="p-2 text-right">
                      {(lines[index]?.direction ?? line.direction) === direction ? (
                        <Controller
                          control={control}
                          name={`lines.${index}.amountCents`}
                          render={({ field, fieldState }) => (
                            <MoneyAmountInput
                              ref={field.ref}
                              name={field.name}
                              amount={field.value}
                              digits={digits}
                              onAmountChange={field.onChange}
                              onBlur={field.onBlur}
                              disabled={disabled}
                              aria-invalid={Boolean(fieldState.error)}
                              aria-label={t(
                                direction === "Debit"
                                  ? "accounting.journalLines.debit"
                                  : "accounting.journalLines.credit"
                              )}
                              className="text-right font-mono"
                            />
                          )}
                        />
                      ) : (
                        <span className="text-muted-foreground">-</span>
                      )}
                    </td>
                  ))}
                  <td className="p-2">
                    <Controller
                      control={control}
                      name={`lines.${index}.lineMemo`}
                      render={({ field }) => (
                        <Input
                          {...field}
                          value={field.value ?? ""}
                          disabled={disabled}
                          placeholder={t("accounting.journalLines.memoOptional")}
                        />
                      )}
                    />
                  </td>
                  <td className="p-2">
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      onClick={() => remove(index)}
                      disabled={disabled || lines.length <= 2}
                      title={
                        lines.length <= 2
                          ? t("accounting.journalLines.minimumLines")
                          : t("accounting.journalLines.removeLine")
                      }
                    >
                      <Trash2 className="h-4 w-4 text-destructive" />
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot className="bg-muted border-t-2">
              <tr>
                <td colSpan={2} className="p-2 font-semibold">
                  {t("accounting.journalLines.totals")}
                </td>
                <td className="p-2 text-right">
                  <Money amountCents={totalDebits} currency={currency} />
                </td>
                <td className="p-2 text-right">
                  <Money amountCents={totalCredits} currency={currency} />
                </td>
                <td colSpan={2} className="p-2">
                  {!isBalanced && lines.length > 0 && (
                    <span className="text-sm text-destructive">
                      {t("accounting.journalLines.imbalance")}:{" "}
                      <Money amountCents={Math.abs(imbalance)} currency={currency} showSign />
                    </span>
                  )}
                  {isBalanced && (
                    <span className="text-sm text-green-600 font-medium">
                      {t("accounting.journalLines.balanced")}
                    </span>
                  )}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </div>
  );
};
