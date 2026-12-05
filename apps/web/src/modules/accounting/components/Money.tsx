import type { FC } from "react";
import { useTranslation } from "react-i18next";
import { formatMinorUnitMoney } from "@corely/web-shared/shared/lib/formatters";

interface MoneyProps {
  amountCents: number;
  currency: string;
  className?: string;
  showSign?: boolean;
}

/**
 * Displays monetary amounts formatted according to currency conventions
 */
export const Money: FC<MoneyProps> = ({
  amountCents,
  currency,
  className = "",
  showSign = false,
}) => {
  const { t } = useTranslation();
  const isNegative = amountCents < 0;
  const code = currency.toUpperCase();
  const formatted = formatMinorUnitMoney(
    Math.abs(amountCents),
    t("common.locale"),
    code,
    code === "VND" ? 0 : 2
  );

  const sign = isNegative ? "-" : showSign && amountCents > 0 ? "+" : "";

  return (
    <span
      className={`font-mono tabular-nums ${isNegative ? "text-red-600" : ""} ${className}`}
      id={`money-${currency}-${amountCents}`}
    >
      {sign}
      {formatted}
    </span>
  );
};
