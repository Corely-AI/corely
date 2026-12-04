import type { FC } from "react";
import { useTranslation } from "react-i18next";
import { Badge } from "@corely/ui";
import type { DealStatus } from "@corely/contracts";

interface DealStatusBadgeProps {
  status: DealStatus;
}

const statusColors: Record<DealStatus, string> = {
  OPEN: "border-accent/40 bg-accent/10 text-foreground hover:bg-accent/20",
  WON: "border-success/40 bg-success/10 text-foreground hover:bg-success/20",
  LOST: "border-border bg-muted text-foreground hover:bg-muted",
};

export const DealStatusBadge: FC<DealStatusBadgeProps> = ({ status }) => {
  const { t } = useTranslation();
  return (
    <Badge variant="secondary" className={statusColors[status]}>
      {t(`crm.deals.status.${status.toLowerCase()}`)}
    </Badge>
  );
};
