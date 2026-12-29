import type { FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useLocation, useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import {
  FinanceInboxItemSchema,
  FinanceInboxSourceSchema,
  FinanceRegisterPaymentFilterSchema,
  ListFinanceRegisterInputSchema,
  ListFinanceRegisterOutputSchema,
  VendorBillStatusSchema,
  type FinanceRegisterRecord,
} from "@corely/contracts";
import {
  Badge,
  Button,
  Card,
  CardContent,
  Input,
  Label,
  LoadingSkeleton,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@corely/ui";
import { apiClient } from "@corely/web-shared/lib/api-client";
import { useAuth } from "@corely/web-shared/lib/auth-provider";
import { CrudListPageLayout } from "@corely/web-shared/shared/crud";
import { formatMinorUnitMoney } from "@corely/web-shared/shared/lib/formatters";
import { hasPermission, useEffectivePermissions } from "@corely/web-shared/shared/lib/permissions";
import { useWorkspace } from "@corely/web-shared/shared/workspaces/workspace-provider";
import { VendorBillExportDialog } from "../purchasing/components/vendor-bill-export-dialog";
import { financeInboxRecordPath, type FinanceInboxLocationState } from "./finance-inbox-links";

const filterKeys = [
  "q",
  "source",
  "status",
  "reviewStatus",
  "fromDate",
  "toDate",
  "dateField",
  "order",
] as const;
const recordKey = ({ source, id }: FinanceRegisterRecord) => source + ":" + id;
const recordLabel = (record: FinanceRegisterRecord) =>
  record.register.invoiceNumber ??
  record.register.reference ??
  record.label ??
  record.counterparty ??
  record.id;

function decimalDigits(value: string, scale: number) {
  const negative = value.startsWith("-");
  const digits = (negative ? value.slice(1) : value).padStart(scale + 1, "0");
  if (!scale) {
    return value;
  }
  return (negative ? "-" : "") + digits.slice(0, -scale) + "." + digits.slice(-scale);
}

export function FinanceRegisterPage() {
  const { user } = useAuth();
  const { activeWorkspaceId } = useWorkspace();
  const [params, setParams] = useSearchParams();
  const search = params.toString();
  return (
    <FinanceRegister
      key={JSON.stringify([user?.userId, activeWorkspaceId, search])}
      userId={user?.userId}
      workspaceId={activeWorkspaceId ?? ""}
      params={params}
      setParams={setParams}
    />
  );
}

function FinanceRegister({
  userId,
  workspaceId,
  params,
  setParams,
}: {
  userId: string | undefined;
  workspaceId: string;
  params: URLSearchParams;
  setParams: ReturnType<typeof useSearchParams>[1];
}) {
  const { t } = useTranslation();
  const location = useLocation();
  const queryClient = useQueryClient();
  const permissions = useEffectivePermissions().data?.permissions;
  const filters = Object.fromEntries(
    filterKeys.flatMap((name) => {
      const value = params.get(name)?.trim();
      return value ? [[name, value]] : [];
    })
  );
  const pagination = (location.state as FinanceInboxLocationState | null)?.pagination;
  const cursors =
    pagination?.workspaceId === workspaceId && pagination.userId === userId
      ? pagination.cursors
      : [];
  const cursor = cursors.at(-1);
  const input = ListFinanceRegisterInputSchema.safeParse({ ...filters, cursor });
  const result = useQuery({
    queryKey: ["finance-register", userId, workspaceId, filters, cursor],
    enabled: Boolean(userId && workspaceId && input.success),
    queryFn: async ({ signal }) => {
      const search = new URLSearchParams(filters);
      if (cursor) {
        search.set("cursor", cursor);
      }
      return ListFinanceRegisterOutputSchema.parse(
        await apiClient.request(
          "/finance-inbox/register?" + search,
          { method: "GET" },
          { workspaceId, signal }
        )
      );
    },
    retry: false,
    meta: { persist: false },
  });

  const rows = result.data?.items ?? [];
  const sources = FinanceInboxSourceSchema.options.filter(
    (source) => result.data?.sources[source] !== "UNAVAILABLE" || filters.source === source
  );
  const failed = sources.filter((source) => result.data?.sources[source] === "FAILED");
  const unavailable =
    input.success && input.data.source && result.data?.sources[input.data.source] === "UNAVAILABLE";
  const canWritePurchasing = hasPermission(permissions, "purchasing.write");
  const exportable = rows.flatMap((row) => {
    const status = VendorBillStatusSchema.safeParse(row.register.ownerStatus);
    if (
      row.source !== "VENDOR_BILL" ||
      !row.filingStatus ||
      !status.success ||
      (status.data === "VOID" && row.filingStatus === "NOT_EXPORTED")
    ) {
      return [];
    }
    return [
      {
        id: row.id,
        status: status.data,
        billNumber: row.register.invoiceNumber,
        sourceFilename: row.register.reference ?? recordLabel(row),
      },
    ];
  });
  const canExportClaims =
    result.data?.sources.CLAIM === "AVAILABLE" &&
    hasPermission(permissions, "expenses.claims.bookkeeping");
  const changePage = (next: string[]) => {
    if (userId) {
      setParams(params, { state: { pagination: { workspaceId, userId, cursors: next } } });
    }
  };
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    const search = new URLSearchParams({ view: "register" });
    for (const key of filterKeys) {
      const value = values.get(key)?.toString().trim();
      if (value) {
        search.set(key, value);
      }
    }
    setParams(search);
  };
  const navigationState: FinanceInboxLocationState = {
    financeInbox: { workspaceId, pathname: location.pathname, search: location.search, pagination },
  };
  const locale = t("common.locale");
  const date = (value: string | null) =>
    value
      ? new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "UTC" }).format(
          new Date(value)
        )
      : "—";

  return (
    <CrudListPageLayout
      title={t("financeRegister.title")}
      primaryAction={
        <div className="flex flex-wrap gap-2">
          <Button asChild variant="outline">
            <Link to={location.pathname}>{t("financeInbox.title")}</Link>
          </Button>
          {canWritePurchasing && result.data?.sources.VENDOR_BILL === "AVAILABLE" && (
            <VendorBillExportDialog
              key={cursor ?? "first-page"}
              workspaceId={workspaceId}
              bills={exportable}
              onPrepared={() =>
                void queryClient.invalidateQueries({
                  queryKey: ["finance-register", userId, workspaceId],
                })
              }
            />
          )}
          {canExportClaims && (
            <Button asChild variant="outline">
              <Link to="/expenses/claims/exports">{t("financeRegister.claimExports")}</Link>
            </Button>
          )}
        </div>
      }
      filters={
        <form onSubmit={submit} className="grid w-full gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <Label className="space-y-2">
            {t("financeInbox.search")}
            <Input name="q" defaultValue={filters.q} maxLength={120} />
          </Label>
          <RegisterSelect
            name="source"
            label={t("financeInbox.filterSource")}
            value={filters.source ?? ""}
            options={[
              ["", t("financeInbox.allSources")],
              ...sources.map((source) => [source, t("financeInbox.source." + source)] as const),
            ]}
          />
          <RegisterSelect
            name="status"
            label={t("financeRegister.paymentStatus")}
            value={filters.status ?? ""}
            options={[
              ["", t("financeRegister.allStatuses")],
              ...FinanceRegisterPaymentFilterSchema.options.map(
                (status) => [status, t("financeRegister.status." + status)] as const
              ),
            ]}
          />
          <RegisterSelect
            name="reviewStatus"
            label={t("financeRegister.review")}
            value={filters.reviewStatus ?? ""}
            options={[
              ["", t("financeRegister.allStatuses")],
              ...FinanceInboxItemSchema.shape.reviewStatus.options.map(
                (status) => [status, t("financeInbox.indicatorValue." + status)] as const
              ),
            ]}
          />
          <RegisterSelect
            name="dateField"
            label={t("financeRegister.dateField")}
            value={filters.dateField ?? "RECEIVED"}
            options={[
              ["RECEIVED", t("financeRegister.received")],
              ["DOCUMENT", t("financeRegister.invoiceDate")],
              ["DUE", t("financeRegister.due")],
            ]}
          />
          <Label className="space-y-2">
            {t("financeInbox.fromDate")}
            <Input name="fromDate" type="date" defaultValue={filters.fromDate} />
          </Label>
          <Label className="space-y-2">
            {t("financeInbox.toDate")}
            <Input name="toDate" type="date" defaultValue={filters.toDate} />
          </Label>
          <RegisterSelect
            name="order"
            label={t("financeRegister.order")}
            value={filters.order ?? "NEWEST"}
            options={[
              ["NEWEST", t("financeRegister.newest")],
              ["OLDEST", t("financeRegister.oldest")],
            ]}
          />
          <div className="flex flex-wrap gap-2">
            <Button type="submit">{t("financeInbox.apply")}</Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => setParams(new URLSearchParams({ view: "register" }))}
            >
              {t("financeInbox.clear")}
            </Button>
          </div>
        </form>
      }
    >
      <div className="space-y-4 p-4">
        {!input.success && <p role="alert">{t("financeInbox.invalid")}</p>}
        {result.isError && <p role="alert">{t("financeInbox.error")}</p>}
        {result.isError &&
          (cursor ? (
            <Button variant="outline" onClick={() => changePage([])}>
              {t("financeRegister.restart")}
            </Button>
          ) : (
            <Button variant="outline" onClick={() => void result.refetch()}>
              {t("financeInbox.retry")}
            </Button>
          ))}
        {failed.length > 0 && (
          <p role="alert">
            {t("financeInbox.partial", {
              sources: failed.map((source) => t("financeInbox.source." + source)).join(", "),
            })}
          </p>
        )}
        {unavailable && <p role="status">{t("financeInbox.sourceUnavailable")}</p>}
        {!workspaceId && <p>{t("financeInbox.selectWorkspace")}</p>}
        {result.isPending && input.success && workspaceId && (
          <LoadingSkeleton variant="list" label={t("common.loading")} />
        )}
        {result.data && !rows.length && !unavailable && (
          <p>{t(result.data.nextCursor ? "financeInbox.pageEmpty" : "financeRegister.empty")}</p>
        )}
        {rows.length > 0 && (
          <>
            <div className="hidden overflow-x-auto lg:block">
              <Table>
                <TableHeader>
                  <TableRow>
                    {[
                      "record",
                      "received",
                      "due",
                      "amount",
                      "outstanding",
                      "paymentStatus",
                      "details",
                    ].map((column) => (
                      <TableHead key={column}>{t("financeRegister." + column)}</TableHead>
                    ))}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.map((row) => {
                    const props = { row, locale, date, navigationState };
                    return (
                      <TableRow key={recordKey(row)}>
                        <TableCell className="min-w-40 align-top">
                          <RecordLink {...props} />
                        </TableCell>
                        <TableCell className="align-top whitespace-nowrap">
                          {date(row.register.receivedAt)}
                        </TableCell>
                        <TableCell className="align-top whitespace-nowrap">
                          {date(row.register.dueDate)}
                        </TableCell>
                        <TableCell className="align-top whitespace-nowrap tabular-nums">
                          {money(row, row.amountMinor, locale)}
                        </TableCell>
                        <TableCell className="align-top whitespace-nowrap tabular-nums">
                          {money(row, row.register.outstandingMinor, locale)}
                        </TableCell>
                        <TableCell className="align-top">
                          <PaymentStatus row={row} />
                        </TableCell>
                        <TableCell className="min-w-36 align-top">
                          <RecordDetails {...props} />
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
            <ul className="space-y-3 lg:hidden">
              {rows.map((row) => {
                const props = { row, locale, date, navigationState };
                return (
                  <li key={recordKey(row)}>
                    <Card>
                      <CardContent className="space-y-3 p-4">
                        <RecordLink {...props} />
                        <PaymentStatus row={row} />
                        <dl className="grid grid-cols-2 gap-3 text-sm">
                          <Detail
                            label={t("financeRegister.amount")}
                            value={money(row, row.amountMinor, locale)}
                          />
                          <Detail
                            label={t("financeRegister.outstanding")}
                            value={money(row, row.register.outstandingMinor, locale)}
                          />
                          <Detail
                            label={t("financeRegister.received")}
                            value={date(row.register.receivedAt)}
                          />
                          <Detail
                            label={t("financeRegister.due")}
                            value={date(row.register.dueDate)}
                          />
                        </dl>
                        <RecordDetails {...props} />
                      </CardContent>
                    </Card>
                  </li>
                );
              })}
            </ul>
          </>
        )}
        {Boolean(result.data?.pageTotals.length) && (
          <section aria-label={t("financeRegister.pageTotals")}>
            <h2 className="font-semibold">{t("financeRegister.pageTotals")}</h2>
            <ul className="flex flex-wrap gap-x-4 gap-y-2 text-sm tabular-nums">
              {result.data?.pageTotals.map(({ currency, scale, amountMinor, outstandingMinor }) => (
                <li key={currency}>
                  {currency} {decimalDigits(amountMinor, scale)} ·{" "}
                  {t("financeRegister.outstanding")} {decimalDigits(outstandingMinor, scale)}
                </li>
              ))}
            </ul>
          </section>
        )}
        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            disabled={!cursors.length}
            onClick={() => changePage(cursors.slice(0, -1))}
          >
            {t("financeInbox.previous")}
          </Button>
          <Button
            variant="outline"
            disabled={!result.data?.nextCursor}
            onClick={() => {
              const next = result.data?.nextCursor;
              if (next) {
                changePage([...cursors, next]);
              }
            }}
          >
            {t("financeInbox.next")}
          </Button>
        </div>
      </div>
    </CrudListPageLayout>
  );
}

function RegisterSelect({
  label,
  name,
  value,
  options,
}: {
  label: string;
  name: string;
  value: string;
  options: ReadonlyArray<readonly [string, string]>;
}) {
  return (
    <Label className="space-y-2">
      {label}
      <select
        className="h-10 w-full rounded-md border bg-background px-2"
        name={name}
        defaultValue={value}
      >
        {options.map(([value, name]) => (
          <option value={value} key={value}>
            {name}
          </option>
        ))}
      </select>
    </Label>
  );
}

function money(row: FinanceRegisterRecord, amount: number | null, locale: string) {
  return amount === null || !row.currency
    ? "—"
    : formatMinorUnitMoney(amount, locale, row.currency, row.amountScale);
}

function PaymentStatus({ row }: { row: FinanceRegisterRecord }) {
  const { t } = useTranslation();
  return row.paymentStatus ? (
    <Badge variant={row.overdue ? "destructive" : "outline"}>
      {t("financeInbox.indicatorValue." + row.paymentStatus)}
    </Badge>
  ) : (
    <span aria-label={t("financeRegister.paymentStatus")}>—</span>
  );
}

type RecordProps = {
  row: FinanceRegisterRecord;
  locale: string;
  date: (value: string | null) => string;
  navigationState: FinanceInboxLocationState;
};

function RecordLink({ row, navigationState }: RecordProps) {
  const { t } = useTranslation();
  return (
    <>
      <Link
        className="break-words font-medium underline"
        to={financeInboxRecordPath(row)}
        state={navigationState}
      >
        {recordLabel(row)}
      </Link>
      <p className="text-sm text-muted-foreground">
        {t("financeInbox.source." + row.source)}
        {row.counterparty && <> · {row.counterparty}</>}
      </p>
    </>
  );
}

function Detail({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="break-words">{value}</dd>
    </div>
  );
}

function RecordDetails({ row, date, navigationState }: RecordProps) {
  const { t } = useTranslation();
  const details = row.register;
  const facts = [
    ["category", details.category],
    ["description", details.description],
    ["invoiceDate", details.invoiceDate && date(details.invoiceDate)],
    ["reference", details.reference],
    ["review", t("financeInbox.indicatorValue." + row.reviewStatus)],
    [
      "paymentMethod",
      details.paymentMethod &&
        t("financeRegister.method." + details.paymentMethod, details.paymentMethod),
    ],
    ["paymentDate", details.paymentDate && date(details.paymentDate)],
    ["paymentReference", details.paymentReference],
    ["submittedBy", details.submittedBy],
    ["reviewer", details.assignedReviewer],
    ["nextAction", row.nextAction && t("financeInbox.action." + row.nextAction)],
  ];
  const owner = financeInboxRecordPath(row);
  return (
    <details>
      <summary className="cursor-pointer text-sm font-medium">
        {t("financeRegister.details")}
      </summary>
      <dl className="space-y-2 py-2 text-sm">
        {facts.map(
          ([key, value]) =>
            value && <Detail key={key} label={t("financeRegister." + key)} value={value} />
        )}
      </dl>
      <div className="flex flex-wrap gap-x-4 gap-y-2 text-sm">
        {details.hasDocuments && (
          <Link className="underline" to={owner} state={navigationState}>
            {t("financeRegister.documents")}
          </Link>
        )}
        {details.hasPaymentHistory && (
          <Link className="underline" to={owner + "#payment-history"} state={navigationState}>
            {t("financeRegister.paymentHistory")}
          </Link>
        )}
      </div>
    </details>
  );
}
