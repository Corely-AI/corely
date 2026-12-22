import { CrmFieldsDialog } from "./crm-fields-dialog";
import { useState } from "react";
import { Link } from "react-router-dom";
import type { DealDto, DealTableColumn, PipelineStage } from "@corely/contracts";
import {
  Button,
  Table,
  TableHeader,
  TableBody,
  TableRow,
  TableHead,
  TableCell,
  Checkbox,
  TableLoadingSkeleton,
} from "@corely/ui";
import { useTranslation } from "react-i18next";
import { DealEditableCell } from "./deal-editable-cell";
import { DealStatusBadge } from "./DealStatusBadge";
import { dealRoute } from "../deal-navigation";

export function DealsTable({
  deals,
  isLoading,
  columns,
  stages,
  canManage,
  nextCursor,
  cursor,
  onPage,
  detailSearch,
}: {
  deals: DealDto[];
  isLoading: boolean;
  columns: DealTableColumn[];
  stages: PipelineStage[];
  canManage: boolean;
  nextCursor?: string;
  cursor?: string;
  onPage: (cursor?: string) => void;
  detailSearch?: URLSearchParams;
}) {
  const { t, i18n } = useTranslation();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const selectedIds = deals.filter((deal) => selected.has(deal.id)).map(({ id }) => id);
  function cell(deal: DealDto, field: DealTableColumn) {
    const raw = deal[field];
    const value =
      field === "stageId"
        ? (stages.find(({ id }) => id === raw)?.name ?? raw)
        : field === "amountCents" && typeof raw === "number"
          ? (raw / 100).toLocaleString(i18n.language, { minimumFractionDigits: 2 })
          : field === "createdAt" && typeof raw === "string"
            ? new Date(raw).toLocaleDateString(i18n.language)
            : (raw ?? "—");
    const content =
      field === "title" ? (
        <div>
          <Link
            className="block max-w-64 truncate underline underline-offset-2"
            title={deal.title}
            to={dealRoute(`/crm/deals/${deal.id}`, detailSearch ?? new URLSearchParams())}
          >
            {deal.title}
          </Link>
          <CrmFieldsDialog target={{ type: "DEALS", id: deal.id }} title={deal.title} />
        </div>
      ) : field === "status" ? (
        <DealStatusBadge status={deal.status} />
      ) : (
        <span>{value}</span>
      );
    return field === "title" ||
      field === "amountCents" ||
      field === "probability" ||
      field === "expectedCloseDate" ? (
      <DealEditableCell deal={deal} field={field} enabled={canManage}>
        {content}
      </DealEditableCell>
    ) : (
      content
    );
  }
  return (
    <div className="space-y-3" data-testid="crm-deals-list">
      {!isLoading && (
        <p role="status" className="text-sm text-muted-foreground">
          {t("crm.table.selected", { count: selectedIds.length })}
        </p>
      )}
      <div className="rounded-lg border bg-card overflow-x-auto">
        <Table className="min-w-[760px]" tabIndex={0}>
          <caption className="sr-only">{t("crm.table.caption")}</caption>
          <TableHeader>
            <TableRow>
              <TableHead className="w-12">
                <Checkbox
                  className="h-4 w-4"
                  aria-label={t("crm.table.selectPage")}
                  disabled={isLoading}
                  checked={deals.length > 0 && selectedIds.length === deals.length}
                  onCheckedChange={(selectedValue) =>
                    setSelected(
                      selectedValue === true ? new Set(deals.map(({ id }) => id)) : new Set()
                    )
                  }
                />
              </TableHead>
              {columns.map((field) => (
                <TableHead key={field} scope="col" className="whitespace-nowrap">
                  {t(`crm.table.fields.${field}`)}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody data-testid={isLoading ? "crm-deals-list-skeleton" : undefined}>
            {isLoading ? (
              <TableLoadingSkeleton columns={columns.length + 1} label={t("common.loading")} />
            ) : (
              deals.map((deal) => (
                <TableRow key={deal.id}>
                  <TableCell>
                    <Checkbox
                      className="h-4 w-4"
                      aria-label={t("crm.table.selectRecord", { title: deal.title })}
                      checked={selected.has(deal.id)}
                      onCheckedChange={(selectedValue) =>
                        setSelected((previous) => {
                          const next = new Set(previous);
                          if (selectedValue === true) {
                            next.add(deal.id);
                          } else {
                            next.delete(deal.id);
                          }
                          return next;
                        })
                      }
                    />
                  </TableCell>
                  {columns.map((field) => (
                    <TableCell key={field} className="min-w-28">
                      {cell(deal, field)}
                    </TableCell>
                  ))}
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button
          variant="outline"
          disabled={isLoading || !cursor}
          onClick={() => {
            setSelected(new Set());
            onPage();
          }}
        >
          {t("crm.table.firstPage")}
        </Button>
        <Button
          variant="outline"
          disabled={isLoading || !nextCursor}
          onClick={() => {
            setSelected(new Set());
            onPage(nextCursor);
          }}
        >
          {t("crm.table.nextPage")}
        </Button>
      </div>
    </div>
  );
}
