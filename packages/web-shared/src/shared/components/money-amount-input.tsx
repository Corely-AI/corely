import { forwardRef, useState, type ComponentPropsWithoutRef } from "react";
import { Input } from "@corely/ui";
import { formatMinorUnitDecimal, parseMinorUnitDecimal } from "../lib/money-amount";

type Props = Omit<ComponentPropsWithoutRef<typeof Input>, "value" | "onChange"> & {
  amount: number;
  digits: number;
  onAmountChange: (amount: number) => void;
};

export const MoneyAmountInput = forwardRef<HTMLInputElement, Props>(
  ({ amount, digits, onAmountChange, onBlur, ...props }, ref) => {
    const [edit, setEdit] = useState<{ digits: number; raw: string; amount: number }>();
    const hasCurrentEdit = edit?.digits === digits && Object.is(edit.amount, amount);
    const text = hasCurrentEdit
      ? edit.raw
      : Number.isSafeInteger(amount)
        ? formatMinorUnitDecimal(amount, digits)
        : "";

    return (
      <Input
        {...props}
        ref={ref}
        type="text"
        inputMode={digits === 0 ? "numeric" : "decimal"}
        value={text}
        onChange={(event) => {
          const raw = event.target.value;
          const nextAmount = parseMinorUnitDecimal(raw, digits) ?? Number.NaN;
          setEdit({ digits, raw, amount: nextAmount });
          onAmountChange(nextAmount);
        }}
        onBlur={(event) => {
          if (Number.isSafeInteger(amount)) {
            setEdit(undefined);
          }
          onBlur?.(event);
        }}
      />
    );
  }
);
