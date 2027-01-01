import { useId, useMemo, useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import {
  FinanceStatementPreviewSchema,
  FinanceStatementSettingsSchema,
  MAX_FINANCE_STATEMENT_BYTES,
  type ConfirmFinanceStatement,
  type FinanceStatementFile,
  type FinanceStatementMapping,
  type FinanceStatementMatch,
  type FinanceStatementRow,
  type FinanceStatementSettings,
  type FinanceStatementSource,
} from "@corely/contracts";
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Checkbox,
  Input,
  Label,
  LoadingSkeleton,
} from "@corely/ui";
import { apiClient } from "@corely/web-shared/lib/api-client";
import { purchasingApi } from "@corely/web-shared/lib/purchasing-api";
import { PageHeader, PageLayout } from "@corely/web-shared/shared/crud";
import { formatMinorUnitDecimal } from "@corely/web-shared/shared/lib/money-amount";
import { hasPermission, useEffectivePermissions } from "@corely/web-shared/shared/lib/permissions";
import { useWorkspace } from "@corely/web-shared/shared/workspaces/workspace-provider";
import { paymentBatchesClient } from "./payment-batches-api";

const endpoint = "/finance/statement-import";
const privateQuery = { persist: false };
const selectClass = "h-10 w-full rounded-md border border-input bg-background px-3 text-sm";
const columnFields = {
  externalId: "External ID",
  date: "Date",
  currency: "Currency",
  direction: "Direction",
  amount: "Amount",
  reference: "Reference",
} as const;
const initialMapping: FinanceStatementMapping = {
  delimiter: "COMMA",
  dateOrder: "ISO",
  decimalMark: ".",
  debitValue: "Debit",
  creditValue: "Credit",
  columns: {
    externalId: "ID",
    date: "Date",
    currency: "Currency",
    direction: "Direction",
    amount: "Amount",
    reference: "Reference",
  },
};
const labels: Record<FinanceStatementMatch["status"], string> = {
  MALFORMED_ROW: "Malformed row",
  UNSUPPORTED_CURRENCY: "Unsupported currency",
  DUPLICATE_ID: "Duplicate external ID",
  EXACT: "Exact amount",
  PARTIAL: "Partial amount",
  AMBIGUOUS: "Multiple matches",
  MISMATCH: "Amount, currency or record mismatch",
  UNMATCHED: "No match",
  RECORDED: "Already recorded",
  UNSUPPORTED_DIRECTION: "Direction outside this import",
  POSSIBLE_DUPLICATE: "Similar activity is already recorded",
  FUTURE_DATE: "Date is in the future",
};

function statementRequest(
  workspaceId: string,
  method: "GET" | "PUT" | "POST",
  path: string,
  body?: unknown
) {
  return apiClient.request(
    `${endpoint}/${path}`,
    {
      method,
      headers: {
        "X-Workspace-Id": workspaceId,
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    },
    { workspaceScope: "none" }
  );
}

function MappingEditor({
  mapping,
  onChange,
}: {
  mapping: FinanceStatementMapping;
  onChange: (value: FinanceStatementMapping) => void;
}) {
  const id = useId();
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      <div className="space-y-1">
        <Label htmlFor={id + "-delimiter"}>Delimiter</Label>
        <select
          id={id + "-delimiter"}
          className={selectClass}
          value={mapping.delimiter}
          onChange={(event) =>
            onChange({
              ...mapping,
              delimiter: event.target.value as FinanceStatementMapping["delimiter"],
            })
          }
        >
          <option value="COMMA">Comma</option>
          <option value="TAB">Tab</option>
          <option value="SEMICOLON">Semicolon</option>
        </select>
      </div>
      <div className="space-y-1">
        <Label htmlFor={id + "-date"}>Date format</Label>
        <select
          id={id + "-date"}
          className={selectClass}
          value={mapping.dateOrder}
          onChange={(event) =>
            onChange({
              ...mapping,
              dateOrder: event.target.value as FinanceStatementMapping["dateOrder"],
            })
          }
        >
          <option value="ISO">YYYY-MM-DD</option>
          <option value="DAY_FIRST">DD/MM/YYYY</option>
          <option value="MONTH_FIRST">MM/DD/YYYY</option>
        </select>
      </div>
      <div className="space-y-1">
        <Label htmlFor={id + "-decimal"}>Decimal separator</Label>
        <select
          id={id + "-decimal"}
          className={selectClass}
          value={mapping.decimalMark}
          onChange={(event) =>
            onChange({ ...mapping, decimalMark: event.target.value === "," ? "," : "." })
          }
        >
          <option value=".">Period</option>
          <option value=",">Comma</option>
        </select>
      </div>
      {(Object.keys(columnFields) as Array<keyof typeof columnFields>).map((name) => (
        <div className="space-y-1" key={name}>
          <Label htmlFor={id + name}>{columnFields[name]} column</Label>
          <Input
            id={id + name}
            required
            maxLength={64}
            value={mapping.columns[name]}
            onChange={(event) =>
              onChange({ ...mapping, columns: { ...mapping.columns, [name]: event.target.value } })
            }
          />
        </div>
      ))}
      <div className="space-y-1">
        <Label htmlFor={id + "-debit"}>Debit value</Label>
        <Input
          id={id + "-debit"}
          required
          maxLength={64}
          value={mapping.debitValue}
          onChange={(event) => onChange({ ...mapping, debitValue: event.target.value })}
        />
      </div>
      <div className="space-y-1">
        <Label htmlFor={id + "-credit"}>Credit value</Label>
        <Input
          id={id + "-credit"}
          required
          maxLength={64}
          value={mapping.creditValue}
          onChange={(event) => onChange({ ...mapping, creditValue: event.target.value })}
        />
      </div>
    </div>
  );
}

function StatementSettings({
  settings,
  save,
  pending,
  error,
}: {
  settings: FinanceStatementSettings;
  save: (value: FinanceStatementSettings) => void;
  pending: boolean;
  error?: string;
}) {
  const [values, setValues] = useState(settings);
  const valid = FinanceStatementSettingsSchema.safeParse(values);
  return (
    <Card>
      <CardHeader>
        <CardTitle>Workspace file mappings</CardTitle>
      </CardHeader>
      <CardContent>
        <form
          className="space-y-5"
          onSubmit={(event) => {
            event.preventDefault();
            if (valid.success) {
              save(valid.data);
            }
          }}
        >
          {(["bank", "supplier"] as const).map((type) => (
            <fieldset key={type} className="space-y-3">
              <Label className="flex items-center gap-2">
                <Checkbox
                  checked={Boolean(values[type])}
                  onCheckedChange={(checked) =>
                    setValues({ ...values, [type]: checked ? initialMapping : null })
                  }
                />
                {type === "bank" ? "Enable bank statements" : "Enable supplier activity"}
              </Label>
              {values[type] && (
                <MappingEditor
                  mapping={values[type]}
                  onChange={(mapping) => setValues({ ...values, [type]: mapping })}
                />
              )}
            </fieldset>
          ))}
          {!valid.success && (
            <p role="alert" className="text-sm text-destructive">
              {valid.error.issues[0]?.message}
            </p>
          )}
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <Button type="submit" disabled={!valid.success || pending}>
            Save mappings
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}

function StatementRow({
  match,
  canDraftFee,
  confirm,
  locked,
}: {
  match: FinanceStatementMatch;
  canDraftFee: boolean;
  confirm: (candidate: ConfirmFinanceStatement["candidate"]) => void;
  locked: boolean;
}) {
  const navigate = useNavigate();
  const [selected, setSelected] = useState("");
  const [approved, setApproved] = useState(false);
  const target = match.candidates.find(({ source }) => `${source.kind}:${source.id}` === selected);
  const row = match.row;
  function draftFee(row: FinanceStatementRow) {
    navigate("/expenses/new", {
      state: {
        expenseStatementFee: {
          expenseDate: row.date,
          currency: row.currency,
          amount: formatMinorUnitDecimal(row.amountMinor, row.scale),
        },
      },
    });
  }
  return (
    <li className="space-y-3 rounded-lg border p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-medium break-all">
          Row {match.line}
          {row && ` · ${row.externalId}`}
        </h3>
        <Badge
          variant={
            match.status === "RECORDED" || match.status === "EXACT" ? "secondary" : "outline"
          }
        >
          {labels[match.status]}
        </Badge>
      </div>
      {row && (
        <div className="text-sm text-muted-foreground break-words">
          {row.date} · {row.direction === "DEBIT" ? "Debit" : "Credit"} ·{" "}
          {formatMinorUnitDecimal(row.amountMinor, row.scale)} {row.currency}
          {row.reference && <p>Reference {row.reference}</p>}
        </div>
      )}
      {(match.status === "MISMATCH" || match.status === "POSSIBLE_DUPLICATE") && (
        <p className="text-sm text-muted-foreground">
          Compare the statement with the record history. Correct the source file or owner evidence
          before previewing again.
        </p>
      )}
      {match.candidates.length > 0 && (
        <fieldset className="space-y-2" disabled={locked}>
          <legend className="text-sm font-medium">Choose a matching record</legend>
          {match.candidates.map((candidate) => {
            const key = `${candidate.source.kind}:${candidate.source.id}`;
            return (
              <div className="rounded-md border p-2 text-sm" key={key}>
                <label className="flex items-start gap-2">
                  <input
                    type="radio"
                    name={`statement-row-${match.line}`}
                    className="mt-1"
                    value={key}
                    checked={selected === key}
                    disabled={!candidate.canRecord}
                    onChange={() => {
                      setSelected(key);
                      setApproved(false);
                    }}
                  />
                  <span className="min-w-0 break-words">
                    {candidate.payee ?? "Unknown payee"} · {candidate.reference}
                    <span className="block text-muted-foreground">
                      {formatMinorUnitDecimal(candidate.availableMinor, candidate.scale)}{" "}
                      {candidate.currency} available
                    </span>
                  </span>
                </label>
                {!candidate.canRecord && (
                  <Link
                    className="ml-5 mt-1 inline-block underline"
                    to={
                      candidate.source.kind === "BILL"
                        ? `/purchasing/vendor-bills/${encodeURIComponent(candidate.source.id)}`
                        : `/expenses/claims/${encodeURIComponent(candidate.source.id)}`
                    }
                  >
                    Open record history
                  </Link>
                )}
              </div>
            );
          })}
          {target?.canRecord && (
            <div className="space-y-2">
              <Label className="flex items-center gap-2">
                <Checkbox
                  checked={approved}
                  onCheckedChange={(checked) => setApproved(checked === true)}
                />
                I verified this completed activity against the original statement.
              </Label>
              <Button
                type="button"
                disabled={!approved || locked}
                onClick={() => confirm({ source: target.source, revision: target.revision })}
              >
                Record selected evidence
              </Button>
            </div>
          )}
        </fieldset>
      )}
      {row &&
        canDraftFee &&
        row.direction === "DEBIT" &&
        match.status === "UNMATCHED" &&
        (row.currency === "EUR" || row.currency === "USD") &&
        row.scale <= 2 && (
          <Button type="button" variant="outline" onClick={() => draftFee(row)}>
            Review as company-paid expense
          </Button>
        )}
    </li>
  );
}

function StatementWorkspace({ workspaceId }: { workspaceId: string }) {
  const [params] = useSearchParams();
  const initialBatch = params.get("batch") ?? "";
  const initialBill = params.get("bill");
  const [source, setSource] = useState<FinanceStatementSource>(initialBill ? "SUPPLIER" : "BANK");
  const [batchId, setBatchId] = useState(initialBatch);
  const [batchCursors, setBatchCursors] = useState<string[]>([]);
  const [billIds, setBillIds] = useState<string[]>(initialBill ? [initialBill] : []);
  const [file, setFile] = useState<File>();
  const [editing, setEditing] = useState(false);
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [notice, setNotice] = useState("");
  const client = useMemo(() => paymentBatchesClient(workspaceId), [workspaceId]);
  const queryClient = useQueryClient();
  const permissions = useEffectivePermissions().data?.permissions;
  const canDraftFee = hasPermission(permissions, "expenses.write");
  const settingsKey = ["finance-statement-settings", workspaceId];
  const settings = useQuery({
    queryKey: settingsKey,
    meta: privateQuery,
    queryFn: async () => {
      const response = (await statementRequest(workspaceId, "GET", "settings")) as {
        settings: unknown;
        canManage?: boolean;
      };
      return {
        settings: FinanceStatementSettingsSchema.parse(response.settings),
        canManage: response.canManage === true,
      };
    },
  });
  const activeMapping =
    source === "BANK" ? settings.data?.settings.bank : settings.data?.settings.supplier;
  const batches = useQuery({
    queryKey: ["finance-statement-batches", workspaceId, batchCursors.at(-1)],
    queryFn: ({ signal }) => client.history(batchCursors.at(-1), signal),
    meta: privateQuery,
    enabled: source === "BANK" && Boolean(activeMapping),
  });
  const bills = useQuery({
    queryKey: ["finance-statement-bills", workspaceId, query],
    queryFn: () => purchasingApi.listVendorBills({ search: query || undefined, pageSize: 25 }),
    meta: privateQuery,
    enabled: source === "SUPPLIER" && Boolean(activeMapping),
  });
  const save = useMutation({
    mutationFn: (value: FinanceStatementSettings) =>
      statementRequest(workspaceId, "PUT", "settings", value),
    onSuccess: async () => {
      setEditing(false);
      preview.reset();
      await queryClient.invalidateQueries({ queryKey: settingsKey });
    },
  });
  const preview = useMutation({
    networkMode: "always",
    retry: false,
    mutationFn: async (input: FinanceStatementFile) => ({
      input,
      detail: FinanceStatementPreviewSchema.parse(
        await statementRequest(workspaceId, "POST", "preview", input)
      ),
    }),
  });
  const confirmation = useMutation({
    networkMode: "always",
    retry: false,
    mutationFn: (input: ConfirmFinanceStatement) =>
      statementRequest(workspaceId, "POST", "confirm", input),
    onSuccess: async (_result, { source, batchId }) => {
      setNotice(
        source === "BANK" ? "Payment evidence recorded." : "Supplier credit evidence recorded."
      );
      const input = preview.data?.input;
      if (input) {
        await preview.mutateAsync(input);
      }
      if (batchId) {
        await queryClient.invalidateQueries({ queryKey: ["payment-batch", workspaceId, batchId] });
      }
    },
  });
  function reset() {
    preview.reset();
    confirmation.reset();
    setNotice("");
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    reset();
    if (!file) {
      return;
    }
    if (file.size > MAX_FINANCE_STATEMENT_BYTES) {
      setNotice("Choose a file at most 256 KiB.");
      return;
    }
    try {
      const content = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
      preview.mutate({
        source,
        fileName: file.name,
        content,
        ...(source === "BANK" ? { batchId: batchId || undefined } : { billIds }),
      });
    } catch {
      setNotice("The selected file could not be read as UTF-8.");
    }
  }
  const previewData = preview.data;
  const busy = preview.isPending || confirmation.isPending;
  const batchOptions = batches.data?.items.filter(({ status }) => status !== "CANCELLED");
  const nextBatchPage = batches.data?.nextCursor;
  return (
    <PageLayout>
      <PageHeader
        title="Import statement evidence"
        back={{
          label: initialBatch ? "Payment reconciliation" : "Payment batches",
          to: initialBatch
            ? `/finance/payment-batches/${encodeURIComponent(initialBatch)}/reconciliation`
            : "/finance/payment-batches",
        }}
        actions={
          settings.data?.canManage && (
            <Button variant="outline" onClick={() => setEditing(!editing)}>
              Workspace mappings
            </Button>
          )
        }
      />
      {settings.isPending && <LoadingSkeleton variant="detail" label="Loading import settings" />}
      {settings.isError && <p role="alert">Statement import is unavailable for this workspace.</p>}
      {settings.data && editing && (
        <StatementSettings
          settings={settings.data.settings}
          save={save.mutate}
          pending={save.isPending}
          error={save.error?.message}
        />
      )}
      {settings.data && (
        <Card>
          <CardHeader>
            <CardTitle>Preview imported activity</CardTitle>
          </CardHeader>
          <CardContent>
            <form className="space-y-4 max-w-3xl" onSubmit={submit}>
              <div className="space-y-1">
                <Label htmlFor="statement-source">File source</Label>
                <select
                  id="statement-source"
                  className={selectClass}
                  value={source}
                  disabled={busy}
                  onChange={(event) => {
                    reset();
                    setSource(event.target.value === "SUPPLIER" ? "SUPPLIER" : "BANK");
                  }}
                >
                  <option value="BANK">Bank statement</option>
                  <option value="SUPPLIER">Supplier activity</option>
                </select>
              </div>
              {!activeMapping ? (
                <p>This file source is disabled in this workspace.</p>
              ) : (
                <>
                  {source === "BANK" ? (
                    <div className="space-y-1">
                      <Label htmlFor="statement-batch">Payment batch to compare</Label>
                      <select
                        id="statement-batch"
                        className={selectClass}
                        value={batchId}
                        disabled={busy}
                        onChange={(event) => {
                          reset();
                          setBatchId(event.target.value);
                        }}
                      >
                        <option value="" disabled={!canDraftFee}>
                          {canDraftFee
                            ? "Review bank fees without a batch"
                            : "Choose a payment batch"}
                        </option>
                        {batchId && !batchOptions?.some(({ id }) => id === batchId) && (
                          <option value={batchId}>Selected batch · {batchId.slice(0, 8)}</option>
                        )}
                        {batchOptions?.map(({ id, lineCount, updatedAt }) => (
                          <option key={id} value={id}>
                            {updatedAt.slice(0, 10)} · {lineCount} records · {id.slice(0, 8)}
                          </option>
                        ))}
                      </select>
                      {(batchCursors.length > 0 || nextBatchPage) && (
                        <div className="flex flex-wrap gap-2">
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={busy || batches.isPending || batchCursors.length === 0}
                            onClick={() => setBatchCursors((pages) => pages.slice(0, -1))}
                          >
                            Previous batches
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={busy || batches.isPending || !nextBatchPage}
                            onClick={() => {
                              if (nextBatchPage) {
                                setBatchCursors((pages) => [...pages, nextBatchPage]);
                              }
                            }}
                          >
                            Next batches
                          </Button>
                        </div>
                      )}
                      {batches.isError && (
                        <p className="text-sm text-muted-foreground">
                          Payment batches could not be loaded.
                        </p>
                      )}
                    </div>
                  ) : (
                    <fieldset className="space-y-2" disabled={busy}>
                      <legend className="font-medium">
                        Supplier bills to compare ({billIds.length})
                      </legend>
                      <div className="flex flex-wrap gap-2">
                        <Input
                          className="flex-1"
                          aria-label="Search supplier bills"
                          value={search}
                          onChange={(event) => setSearch(event.target.value)}
                        />
                        <Button
                          type="button"
                          variant="outline"
                          onClick={() => setQuery(search.trim())}
                        >
                          Search bills
                        </Button>
                      </div>
                      {initialBill && !bills.data?.items.some(({ id }) => id === initialBill) && (
                        <Label className="flex items-center gap-2">
                          <Checkbox
                            checked={billIds.includes(initialBill)}
                            onCheckedChange={(checked) => {
                              reset();
                              setBillIds(
                                checked
                                  ? [...billIds, initialBill]
                                  : billIds.filter((id) => id !== initialBill)
                              );
                            }}
                          />
                          Current supplier bill
                        </Label>
                      )}
                      {bills.data?.items.map(({ id, billNumber }) => (
                        <Label key={id} className="flex items-center gap-2">
                          <Checkbox
                            checked={billIds.includes(id)}
                            disabled={!billIds.includes(id) && billIds.length >= 25}
                            onCheckedChange={(checked) => {
                              reset();
                              setBillIds(
                                checked ? [...billIds, id] : billIds.filter((value) => value !== id)
                              );
                            }}
                          />
                          {billNumber ?? id.slice(0, 8)}
                        </Label>
                      ))}
                      {bills.isError && <p role="alert">Supplier bills could not be loaded.</p>}
                    </fieldset>
                  )}
                  <div className="space-y-1">
                    <Label htmlFor="statement-file">Statement file</Label>
                    <Input
                      id="statement-file"
                      type="file"
                      accept=".csv,.tsv,.txt,text/csv,text/tab-separated-values"
                      required
                      disabled={busy}
                      onChange={(event) => {
                        reset();
                        setFile(event.target.files?.[0]);
                      }}
                    />
                    <p className="text-sm text-muted-foreground">
                      Use a UTF-8 delimited file with at most 250 entries. Corely reads only the
                      mapped fields.
                    </p>
                  </div>
                  <Button
                    type="submit"
                    disabled={
                      busy ||
                      !file ||
                      (source === "SUPPLIER" ? !billIds.length : !batchId && !canDraftFee)
                    }
                  >
                    {preview.isPending ? "Reading file…" : "Preview matches"}
                  </Button>
                </>
              )}
            </form>
            {notice && (
              <p role="status" className="mt-4">
                {notice}
              </p>
            )}
            {(preview.error || confirmation.error) && (
              <p role="alert" className="mt-4 text-destructive">
                {(preview.error ?? confirmation.error)?.message}
              </p>
            )}
          </CardContent>
        </Card>
      )}
      {previewData && activeMapping && (
        <Card>
          <CardHeader>
            <CardTitle className="break-all">{previewData.detail.fileName}</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="mb-4 text-sm text-muted-foreground">
              {source === "BANK"
                ? "A bank debit may confirm a payment already made."
                : "A supplier credit is recorded independently from the payment or later use of the balance."}
            </p>
            <ul className="space-y-3">
              {previewData.detail.rows.map((match) => (
                <StatementRow
                  key={`${previewData.detail.fileDigest}:${match.line}`}
                  match={match}
                  locked={busy}
                  canDraftFee={source === "BANK" && canDraftFee}
                  confirm={(candidate) =>
                    confirmation.mutate({
                      ...previewData.input,
                      batchVersion: previewData.detail.batchVersion,
                      fileDigest: previewData.detail.fileDigest,
                      line: match.line,
                      candidate,
                      confirmed: true,
                    })
                  }
                />
              ))}
            </ul>
          </CardContent>
        </Card>
      )}
    </PageLayout>
  );
}

export function FinanceStatementPage() {
  const { activeWorkspaceId } = useWorkspace();
  return activeWorkspaceId ? (
    <StatementWorkspace key={activeWorkspaceId} workspaceId={activeWorkspaceId} />
  ) : (
    <PageLayout>
      <PageHeader title="Import statement evidence" />
      <p>Select a workspace to continue.</p>
      <Link to="/finance/payment-batches">Payment batches</Link>
    </PageLayout>
  );
}
