import React, { useMemo } from "react";
import { Button } from "@corely/ui";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@corely/ui";
import { MoreHorizontal, Copy, Pencil, Trophy, XOctagon } from "lucide-react";
import { formatMoney, formatDate } from "@corely/web-shared/shared/lib/formatters";
import type { DealDto } from "@corely/contracts";
import { DealStatusBadge } from "./DealStatusBadge";
import { DealEditableCell } from "./deal-editable-cell";
import { DealStageSelect } from "./DealStageSelect";
import { useTranslation } from "react-i18next";

interface DealHeaderProps {
  deal: DealDto;
  stages: { id: string; name: string; isClosed?: boolean }[];
  healthBadge?: React.ReactNode;
  onEdit?: () => void;
  onChangeStage?: (stageId: string) => void;
  onMarkWon?: () => void;
  onMarkLost?: () => void;
  onDelete?: () => void;
}

export const DealHeader: React.FC<DealHeaderProps> = ({
  deal,
  stages,
  healthBadge,
  onEdit,
  onChangeStage,
  onMarkWon,
  onMarkLost,
  onDelete,
}) => {
  const { t, i18n } = useTranslation();
  const amount = useMemo(() => {
    if (deal.amountCents === null) {
      return t("crm.deals.noAmount");
    }
    try {
      return formatMoney(deal.amountCents, i18n.t("common.locale"), deal.currency);
    } catch {
      return `${deal.amountCents / 100} ${deal.currency}`;
    }
  }, [deal.amountCents, deal.currency, i18n.language]);

  const copyLink = async () => {
    const url = window.location.href;
    await navigator.clipboard.writeText(url);
  };

  return (
    <div className="flex min-w-0 flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
      <div className="min-w-0 space-y-2 lg:flex-1">
        <div className="flex flex-wrap items-center gap-3">
          <DealEditableCell key={deal.id} deal={deal} field="title" enabled={!!onEdit}>
            <h1 className="text-h1 text-foreground break-words min-w-0">{deal.title}</h1>
          </DealEditableCell>
          <DealStatusBadge status={deal.status} />
        </div>
        <div className="flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
          <span>{amount}</span>
          <div className="w-full min-w-0 sm:w-48">
            <DealStageSelect
              value={deal.stageId}
              stages={stages}
              onChange={(value) => onChangeStage?.(value)}
              disabled={!onChangeStage}
              showBadge
            />
          </div>
          {healthBadge}
          {deal.probability !== null && (
            <span>{t("crm.deals.probability", { probability: deal.probability })}</span>
          )}
          {deal.expectedCloseDate && (
            <span>
              {t("crm.deals.expectedClose", {
                date: formatDate(deal.expectedCloseDate, i18n.t("common.locale")),
              })}
            </span>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" onClick={copyLink} size="sm">
          <Copy className="h-4 w-4 mr-1" />
          {t("common.copyLink")}
        </Button>
        {onMarkWon && (
          <Button variant="accent" size="sm" onClick={onMarkWon}>
            <Trophy className="h-4 w-4 mr-1" />
            {t("crm.deals.markWon")}
          </Button>
        )}
        {(onEdit || onMarkLost || onDelete) && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" size="icon" aria-label={t("common.actions")}>
                <MoreHorizontal className="h-4 w-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-52">
              <DropdownMenuLabel>{t("common.actions")}</DropdownMenuLabel>
              <DropdownMenuSeparator />
              {onEdit && (
                <DropdownMenuItem onClick={onEdit}>
                  <Pencil className="mr-2 h-4 w-4" />
                  {t("crm.deals.edit")}
                </DropdownMenuItem>
              )}
              {onMarkLost && (
                <DropdownMenuItem onClick={onMarkLost}>
                  <XOctagon className="mr-2 h-4 w-4" />
                  {t("crm.deals.markLost")}
                </DropdownMenuItem>
              )}
              {onDelete && (
                <DropdownMenuItem className="text-destructive" onClick={onDelete}>
                  {t("crm.deals.delete")}
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
    </div>
  );
};
