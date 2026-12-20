import { useDeferredValue, useState } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Ban } from "lucide-react";
import {
  Button,
  EmptyState,
  Input,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableLoadingSkeleton,
  TableRow,
} from "@corely/ui";
import {
  CrmSuppressionReasonSchema,
  type CrmSuppression,
  type CrmSuppressionReason,
} from "@corely/contracts";
import { CrudListPageLayout, CrudRowActions } from "@corely/web-shared/shared/crud";
import { crmAudienceApi } from "@corely/web-shared/lib/crm-audience-api";
import { useCrmAudience } from "../hooks/use-crm-audience";
import {
  CrmAudienceGuard,
  CrmSuppressionReasonBadge,
  useFormatDate,
} from "../components/crm-audience-ui";
import {
  CrmAddSuppressionDialog,
  CrmRemoveSuppressionDialog,
} from "../components/crm-suppression-dialogs";
import { CrmSelect } from "../components/crm-select";
import { ImportError } from "../components/crm-import-ui";

export default function CrmSuppressionsPage() {
  return (
    <CrmAudienceGuard
      allow={(audience) => audience.canManageAudience}
      denied="crm.suppressions.denied"
    >
      <SuppressionList />
    </CrmAudienceGuard>
  );
}

function SuppressionList() {
  const { t } = useTranslation();
  const formatDate = useFormatDate();
  const { key } = useCrmAudience();
  const [q, setQ] = useState("");
  const [reason, setReason] = useState<CrmSuppressionReason | "">("");
  const [removing, setRemoving] = useState<CrmSuppression>();
  const search = useDeferredValue(q.trim());
  const query = useInfiniteQuery({
    queryKey: key("suppressions", search, reason),
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      crmAudienceApi.suppressions({
        q: search,
        ...(reason ? { reason } : {}),
        cursor: pageParam,
        pageSize: 50,
      }),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    meta: { persist: false },
  });
  const items = query.data?.pages.flatMap((page) => page.items) ?? [];
  return (
    <CrudListPageLayout
      title={t("crm.suppressions.title")}
      subtitle={t("crm.suppressions.subtitle")}
      primaryAction={<CrmAddSuppressionDialog />}
      toolbar={
        <>
          <Input
            aria-label={t("crm.suppressions.search")}
            placeholder={t("crm.suppressions.search")}
            className="sm:max-w-sm"
            value={q}
            onChange={(event) => setQ(event.target.value)}
          />
          <CrmSelect
            aria-label={t("crm.suppressions.reasonFilter")}
            className="w-full sm:w-56"
            value={reason}
            onValueChange={(value) => {
              const parsed = CrmSuppressionReasonSchema.safeParse(value);
              setReason(parsed.success ? parsed.data : "");
            }}
            options={[
              { value: "", label: t("crm.suppressions.allReasons") },
              ...CrmSuppressionReasonSchema.options.map((option) => ({
                value: option,
                label: t("crm.suppressions.reason." + option),
              })),
            ]}
          />
        </>
      }
    >
      {query.isError && !query.data ? (
        <div className="p-4">
          <ImportError error={query.error} retry={() => void query.refetch()} />
        </div>
      ) : !query.isPending && items.length === 0 ? (
        <EmptyState
          icon={Ban}
          title={t("crm.suppressions.empty")}
          description={t("crm.suppressions.emptyHelp")}
        />
      ) : (
        <Table>
          <caption className="sr-only">{t("crm.suppressions.title")}</caption>
          <TableHeader>
            <TableRow>
              <TableHead>{t("common.email")}</TableHead>
              <TableHead>{t("common.reason")}</TableHead>
              <TableHead className="hidden md:table-cell">{t("crm.suppressions.note")}</TableHead>
              <TableHead className="hidden lg:table-cell">{t("common.created")}</TableHead>
              <TableHead className="text-right">{t("common.actions")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody className="[&_tr>td:nth-child(3)]:hidden md:[&_tr>td:nth-child(3)]:table-cell [&_tr>td:nth-child(4)]:hidden lg:[&_tr>td:nth-child(4)]:table-cell">
            {query.isPending ? (
              <TableLoadingSkeleton columns={5} label={t("common.loading")} />
            ) : (
              items.map((item) => (
                <TableRow key={item.id}>
                  <TableCell className="max-w-64 break-all font-medium sm:min-w-48">
                    {item.email}
                  </TableCell>
                  <TableCell>
                    <CrmSuppressionReasonBadge reason={item.reason} />
                  </TableCell>
                  <TableCell className="hidden max-w-72 break-words text-muted-foreground md:table-cell">
                    {item.note || item.source || "—"}
                  </TableCell>
                  <TableCell className="hidden lg:table-cell">
                    {formatDate(item.createdAt)}
                  </TableCell>
                  <TableCell>
                    <CrudRowActions
                      primaryAction={{
                        label: t("crm.suppressions.remove"),
                        onClick: () => setRemoving(item),
                      }}
                    />
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      )}
      {(query.hasNextPage || query.isFetchNextPageError) && (
        <div className="space-y-3 p-4">
          {query.isFetchNextPageError && <p role="alert">{t("common.error")}</p>}
          <Button
            variant="outline"
            disabled={query.isFetchingNextPage}
            onClick={() => void query.fetchNextPage()}
          >
            {t(
              query.isFetchingNextPage
                ? "common.loading"
                : query.isFetchNextPageError
                  ? "common.retry"
                  : "common.loadMore"
            )}
          </Button>
        </div>
      )}
      {removing && (
        <CrmRemoveSuppressionDialog
          key={removing.id}
          suppression={removing}
          onClose={() => setRemoving(undefined)}
        />
      )}
    </CrudListPageLayout>
  );
}
