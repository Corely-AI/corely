import React from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@corely/ui";
import { Badge } from "@corely/ui";
import type { DealDto } from "@corely/contracts";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";

interface DealMetaSidebarProps {
  deal: DealDto;
  customerLink?: { label: string; href: string };
}

export const DealMetaSidebar: React.FC<DealMetaSidebarProps> = ({ deal, customerLink }) => {
  const { t } = useTranslation();
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("crm.deals.relationships")}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        {customerLink && (
          <div>
            <p className="text-muted-foreground">{t("crm.deals.party")}</p>
            <Link className="break-words font-medium text-primary underline" to={customerLink.href}>
              {customerLink.label}
            </Link>
          </div>
        )}
        <div>
          <p className="text-muted-foreground">{t("crm.deals.owner")}</p>
          <p className="font-medium">{deal.ownerUserId || t("crm.deals.unassigned")}</p>
        </div>
        <div>
          <p className="text-muted-foreground">{t("common.status")}</p>
          <p className="font-medium">{t(`crm.deals.statuses.${deal.status.toLowerCase()}`)}</p>
        </div>
        <div className="space-y-1">
          <p className="text-muted-foreground">{t("common.tags")}</p>
          {deal.tags?.length ? (
            <div className="flex flex-wrap gap-2">
              {deal.tags.map((tag) => (
                <Badge key={tag} variant="secondary">
                  {tag}
                </Badge>
              ))}
            </div>
          ) : (
            <p className="text-muted-foreground">{t("common.noTags")}</p>
          )}
        </div>
      </CardContent>
    </Card>
  );
};
