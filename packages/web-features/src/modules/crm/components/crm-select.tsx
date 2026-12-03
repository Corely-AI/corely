import type { ReactNode } from "react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@corely/ui";

export type CrmSelectOption = { value: string; label: ReactNode; disabled?: boolean };
type Props = {
  value: string;
  onValueChange: (value: string) => void;
  id?: string;
  disabled?: boolean;
  className?: string;
  placeholder?: string;
  "aria-label"?: string;
  "aria-describedby"?: string;
  "data-testid"?: string;
} & (
  | { options: readonly CrmSelectOption[]; children?: never }
  | { options?: never; children: ReactNode }
);
export function CrmSelect({
  value,
  options,
  children,
  onValueChange,
  placeholder,
  ...trigger
}: Props) {
  // Prefix every controlled value so an explicit empty choice remains valid in Radix.
  return (
    <Select
      value={"item:" + value}
      onValueChange={(value) => onValueChange(value.slice(5))}
      disabled={trigger.disabled}
    >
      <SelectTrigger {...trigger}>
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent className="max-w-[calc(100vw-2rem)]">
        {options
          ? options.map((option) => (
              <CrmSelectItem key={option.value} value={option.value} disabled={option.disabled}>
                {option.label}
              </CrmSelectItem>
            ))
          : children}
      </SelectContent>
    </Select>
  );
}
export function CrmSelectItem({
  value,
  children,
  disabled,
}: {
  value: string;
  children?: ReactNode;
  disabled?: boolean;
}) {
  return (
    <SelectItem value={"item:" + value} disabled={disabled}>
      {children}
    </SelectItem>
  );
}
