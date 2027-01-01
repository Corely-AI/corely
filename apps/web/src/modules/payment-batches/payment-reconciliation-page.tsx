import { useId, useMemo, useRef, useState, type FormEvent } from "react";
import { Link, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  EXPENSE_RECEIPT_UPLOAD_MAX_BYTES,
  PaymentEvidenceMethodSchema,
  PaymentSupportingFileSchema,
  type FinanceDocumentFile,
  type PaymentBatchSource,
  type PaymentEvidenceDownloadSchema,
  type PaymentEvidenceMethod,
  type PaymentReconciliationAction,
  type PaymentReconciliationLine,
  type ReconcilePaymentBatch,
} from "@corely/contracts";
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Input,
  Label,
  LoadingSkeleton,
  Textarea,
} from "@corely/ui";
import { PageHeader, PageLayout } from "@corely/web-shared/shared/crud";
import {
  formatMinorUnitDecimal,
  parseMinorUnitDecimal,
} from "@corely/web-shared/shared/lib/money-amount";
import { useWorkspace } from "@corely/web-shared/shared/workspaces/workspace-provider";
import { useAuth } from "@corely/web-shared/lib/auth-provider";
import { useClaimsScope } from "../expense-claims/use-claims";
import { paymentBatchesClient } from "./payment-batches-api";
import { usePaymentReconciliationCopy } from "./payment-reconciliation-copy";

const sourceKey = ({ kind, id }: PaymentReconciliationLine["source"]) => `${kind}:${id}`;
const selectClass =
  "flex h-10 w-full rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

function readSupportingFile(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () =>
      resolve(typeof reader.result === "string" ? (reader.result.split(",")[1] ?? "") : "");
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

function money(amount: number, currency: string, scale: number, locale: string) {
  const [whole, fraction] = formatMinorUnitDecimal(amount, scale).split(".");
  const separator =
    new Intl.NumberFormat(locale).formatToParts(1.1).find(({ type }) => type === "decimal")
      ?.value ?? ".";
  return `${new Intl.NumberFormat(locale).format(BigInt(whole))}${fraction ? separator + fraction : ""} ${currency}`;
}

function outcomeOptions(line: PaymentReconciliationLine) {
  const allowed: PaymentReconciliationAction["action"][] = [];
  if (line.canConfirm) {
    allowed.push("CONFIRM");
  }
  if (line.canSchedule) {
    allowed.push("SCHEDULE", "INITIATE");
  }
  if (line.outstandingMinor > 0) {
    allowed.push("FAIL");
  }
  if (line.evidence.some(({ reversedAt }) => !reversedAt)) {
    allowed.push("REVERSE");
  }
  return allowed;
}

function OutcomeForm({
  line,
  options,
  allowUpload,
  onQueue,
}: {
  line: PaymentReconciliationLine;
  options: PaymentReconciliationAction["action"][];
  allowUpload: boolean;
  onQueue: (action: PaymentReconciliationAction) => void;
}) {
  const { copy, locale } = usePaymentReconciliationCopy();
  const id = useId();
  const [action, setAction] = useState(options[0]);
  const [date, setDate] = useState(line.scheduledOn ?? "");
  const [reference, setReference] = useState("");
  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState<PaymentEvidenceMethod | "">("");
  const [note, setNote] = useState("");
  const supportingFileInput = useRef<HTMLInputElement>(null);
  const [reading, setReading] = useState(false);
  const [fileError, setFileError] = useState(false);
  const [reason, setReason] = useState("");
  const [evidenceId, setEvidenceId] = useState("");
  const amountMinor = parseMinorUnitDecimal(amount, line.scale);
  const usesDate = action === "CONFIRM" || action === "SCHEDULE" || action === "INITIATE";
  const usesReason = action === "FAIL" || action === "REVERSE";
  const valid =
    action === "CONFIRM"
      ? !!amountMinor &&
        amountMinor <= line.outstandingMinor &&
        !!date &&
        !!reference.trim() &&
        Boolean(method) &&
        !fileError &&
        !reading
      : usesDate
        ? !!date && !!reference.trim()
        : !!reason.trim() && (action !== "REVERSE" || !!evidenceId);

  async function queue(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const source = { source: line.source, revision: line.revision };
    if (!valid) {
      return;
    }
    if (action === "CONFIRM" && amountMinor && method) {
      const supportingFile = supportingFileInput.current?.files?.[0];
      let file: ReturnType<typeof PaymentSupportingFileSchema.parse> | undefined;
      if (supportingFile) {
        setReading(true);
        try {
          file = PaymentSupportingFileSchema.parse({
            fileName: supportingFile.name,
            contentType: supportingFile.type,
            base64: await readSupportingFile(supportingFile),
          });
        } catch {
          setFileError(true);
          return;
        } finally {
          setReading(false);
        }
      }
      onQueue({
        ...source,
        action,
        date,
        reference: reference.trim(),
        currency: line.currency,
        amountMinor,
        method,
        ...(note.trim() ? { note: note.trim() } : {}),
        ...(file ? { supportingFile: file } : {}),
      });
    } else if (action === "SCHEDULE" || action === "INITIATE") {
      onQueue({ ...source, action, date, reference: reference.trim() });
    } else if (action === "FAIL") {
      onQueue({ ...source, action, reason: reason.trim() });
    } else if (action === "REVERSE") {
      onQueue({ ...source, action, reason: reason.trim(), evidenceId });
    }
  }

  return (
    <form
      className="space-y-4 rounded-md border bg-background p-4"
      onSubmit={(event) => void queue(event)}
    >
      <div className="grid gap-3 md:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor={`${id}-action`}>{copy.action}</Label>
          <select
            id={`${id}-action`}
            className={selectClass}
            value={action}
            disabled={reading}
            onChange={(event) => {
              const next = options.find((option) => option === event.target.value);
              if (next) {
                setAction(next);
                setFileError(false);
              }
            }}
          >
            {options.map((option) => (
              <option key={option} value={option}>
                {copy.actions[option]}
              </option>
            ))}
          </select>
        </div>
        {usesDate && (
          <>
            <div className="space-y-1.5">
              <Label htmlFor={`${id}-date`}>{copy.date}</Label>
              <Input
                required
                type="date"
                id={`${id}-date`}
                value={date}
                onChange={(event) => setDate(event.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={`${id}-ref`}>{copy.reference}</Label>
              <Input
                required
                id={`${id}-ref`}
                value={reference}
                maxLength={150}
                onChange={(event) => setReference(event.target.value)}
              />
            </div>
          </>
        )}
        {action === "CONFIRM" && (
          <>
            <div className="space-y-1.5">
              <Label htmlFor={`${id}-amount`}>
                {copy.amount} ({line.currency})
              </Label>
              <Input
                id={`${id}-amount`}
                inputMode="decimal"
                required
                value={amount}
                onChange={(event) => setAmount(event.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={`${id}-method`}>{copy.method}</Label>
              <select
                id={`${id}-method`}
                className={selectClass}
                value={method}
                required
                onChange={(event) => {
                  const parsed = PaymentEvidenceMethodSchema.safeParse(event.target.value);
                  setMethod(parsed.success ? parsed.data : "");
                }}
              >
                <option value="">{copy.chooseMethod}</option>
                {PaymentEvidenceMethodSchema.options.map((value) => (
                  <option key={value} value={value}>
                    {copy.methods[value]}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5 md:col-span-2">
              <Label htmlFor={`${id}-note`}>{copy.note}</Label>
              <Textarea
                id={`${id}-note`}
                value={note}
                maxLength={500}
                onChange={(event) => setNote(event.target.value)}
              />
            </div>
            {allowUpload && (
              <div className="space-y-1.5 md:col-span-2">
                <Label htmlFor={`${id}-document`}>{copy.supportingFile}</Label>
                <Input
                  ref={supportingFileInput}
                  id={`${id}-document`}
                  type="file"
                  accept="application/pdf,image/jpeg,image/png"
                  disabled={reading}
                  aria-describedby={`${id}-file-help`}
                  onChange={(event) => {
                    const file = event.target.files?.[0] ?? null;
                    setFileError(Boolean(file && file.size > EXPENSE_RECEIPT_UPLOAD_MAX_BYTES));
                  }}
                />
                <p id={`${id}-file-help`} className="text-sm text-muted-foreground">
                  {copy.fileHelp}
                </p>
                {fileError && (
                  <p role="alert" className="text-sm text-destructive">
                    {copy.fileError}
                  </p>
                )}
              </div>
            )}
          </>
        )}
        {action === "REVERSE" && (
          <div className="space-y-1.5">
            <Label htmlFor={`${id}-evidence`}>{copy.evidence}</Label>
            <select
              id={`${id}-evidence`}
              className={selectClass}
              required
              value={evidenceId}
              onChange={(event) => setEvidenceId(event.target.value)}
            >
              <option value="">{copy.none}</option>
              {line.evidence
                .filter(({ reversedAt }) => !reversedAt)
                .map((payment) => (
                  <option key={payment.id} value={payment.id}>
                    {payment.paidOn} ·{" "}
                    {money(payment.amountMinor, payment.currency, line.scale, locale)} ·{" "}
                    {payment.id.slice(0, 8)}
                  </option>
                ))}
            </select>
          </div>
        )}
        {usesReason && (
          <div className="space-y-1.5 md:col-span-2">
            <Label htmlFor={`${id}-reason`}>{copy.reason}</Label>
            <Textarea
              id={`${id}-reason`}
              required
              maxLength={action === "REVERSE" ? 300 : 500}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
            />
          </div>
        )}
      </div>
      <Button type="submit" size="sm" disabled={!valid}>
        {copy.queue}
      </Button>
    </form>
  );
}

type OpenEvidence = (
  source: PaymentBatchSource,
  paymentId: string,
  file: FinanceDocumentFile
) => Promise<ReturnType<typeof PaymentEvidenceDownloadSchema.parse>>;

function PaymentHistory({
  line,
  openEvidence,
}: {
  line: PaymentReconciliationLine;
  openEvidence: OpenEvidence;
}) {
  const { copy, locale } = usePaymentReconciliationCopy();
  const download = useMutation({
    mutationFn: ({ paymentId, file }: { paymentId: string; file: FinanceDocumentFile }) =>
      openEvidence(line.source, paymentId, file),
    onSuccess: ({ url }) => {
      if (url) {
        window.location.assign(url);
      }
    },
    retry: false,
    meta: { persist: false },
  });
  if (!line.evidence.length) {
    return null;
  }
  return (
    <details
      className="space-y-3 rounded-md border p-3"
      open={line.evidence.some(({ reversedAt }) => reversedAt) || undefined}
    >
      <summary className="cursor-pointer text-sm font-medium">{copy.history}</summary>
      <ol className="divide-y text-sm">
        {line.evidence
          .slice()
          .reverse()
          .map((entry) => (
            <li key={entry.id} className="space-y-2 py-3 last:pb-0">
              <p className="font-medium">
                {entry.paidOn} · {money(entry.amountMinor, entry.currency, line.scale, locale)}
              </p>
              <dl className="grid gap-2 sm:grid-cols-2">
                {entry.method && (
                  <div>
                    <dt className="text-muted-foreground">{copy.method}</dt>
                    <dd>{copy.methods[entry.method]}</dd>
                  </div>
                )}
                {entry.reference && (
                  <div>
                    <dt className="text-muted-foreground">{copy.reference}</dt>
                    <dd className="break-all">{entry.reference}</dd>
                  </div>
                )}
                {(entry.recordedByName || entry.recordedByUserId) && (
                  <div>
                    <dt className="text-muted-foreground">{copy.recordedBy}</dt>
                    <dd className="break-all">{entry.recordedByName ?? entry.recordedByUserId}</dd>
                  </div>
                )}
                {entry.recordedAt && (
                  <div>
                    <dt className="text-muted-foreground">{copy.recordedAt}</dt>
                    <dd>{new Date(entry.recordedAt).toLocaleString(locale)}</dd>
                  </div>
                )}
                {entry.note && (
                  <div className="sm:col-span-2">
                    <dt className="text-muted-foreground">{copy.note}</dt>
                    <dd className="whitespace-pre-wrap break-words">{entry.note}</dd>
                  </div>
                )}
              </dl>
              {entry.reversedAt && (
                <p aria-label={copy.reversals} className="break-words text-muted-foreground">
                  {copy.statuses.REVERSED} · {new Date(entry.reversedAt).toLocaleString(locale)} ·{" "}
                  {entry.reversalReason}
                </p>
              )}
              {entry.documents?.map((file) => (
                <Button
                  key={file.id}
                  variant="outline"
                  size="sm"
                  className="mr-2 h-auto max-w-full whitespace-normal break-all"
                  disabled={download.isPending}
                  onClick={() => download.mutate({ paymentId: entry.id, file })}
                >
                  {file.title}
                </Button>
              ))}
            </li>
          ))}
      </ol>
      {download.isError && (
        <p role="alert" className="text-sm text-destructive">
          {copy.downloadError}
        </p>
      )}
    </details>
  );
}

function ReconciliationItem({
  line,
  queued,
  result,
  busy,
  allowUpload,
  openEvidence,
  onQueue,
  onRemove,
}: {
  line: PaymentReconciliationLine;
  queued?: PaymentReconciliationAction;
  result?: { outcome: string; error: string | null };
  busy: boolean;
  allowUpload: boolean;
  openEvidence: OpenEvidence;
  onQueue: (command: PaymentReconciliationAction) => void;
  onRemove: () => void;
}) {
  const { copy, locale } = usePaymentReconciliationCopy();
  const [editing, setEditing] = useState(false);
  const options = busy ? [] : outcomeOptions(line);
  const ownerLink = line.source.kind === "BILL" ? "/purchasing/vendor-bills" : "/expenses/claims";
  return (
    <Card className="min-w-0" aria-label={line.payee ?? line.documentRef}>
      <CardHeader className="space-y-2">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <CardTitle className="break-words text-base">
              {line.payee ?? line.documentRef}
            </CardTitle>
            <Link
              to={`${ownerLink}/${encodeURIComponent(line.source.id)}`}
              className="break-all text-sm text-muted-foreground underline-offset-2 hover:underline"
            >
              {line.documentRef}
            </Link>
          </div>
          <Badge variant={line.state === "FAILED" ? "destructive" : "outline"}>
            {line.ownerClosure ? copy.closures[line.ownerClosure] : copy.statuses[line.state]}
          </Badge>
        </div>
      </CardHeader>
      <CardContent className="space-y-3">
        <dl className="grid grid-cols-2 gap-3 text-sm">
          <div>
            <dt className="text-muted-foreground">{copy.pending}</dt>
            <dd className="break-words font-medium tabular-nums">
              {money(line.outstandingMinor, line.currency, line.scale, locale)}
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground">{copy.settled}</dt>
            <dd className="break-words font-medium tabular-nums">
              {money(line.settledMinor, line.currency, line.scale, locale)}
            </dd>
          </div>
          {line.scheduledOn && (
            <div>
              <dt className="text-muted-foreground">{copy.scheduleDate}</dt>
              <dd>{line.scheduledOn}</dd>
            </div>
          )}
          {line.initiatedOn && (
            <div>
              <dt className="text-muted-foreground">{copy.initiatedDate}</dt>
              <dd>{line.initiatedOn}</dd>
            </div>
          )}
          {line.creditVerification && (
            <div className="col-span-2">
              <dt className="text-muted-foreground">{copy.supplierCredit}</dt>
              <dd>{copy.credits[line.creditVerification]}</dd>
            </div>
          )}
        </dl>
        {line.failureReason && (
          <p className="break-words text-sm text-destructive">{line.failureReason}</p>
        )}
        <PaymentHistory line={line} openEvidence={openEvidence} />
        {result && (
          <p
            role={result.error ? "alert" : "status"}
            className={`break-words text-sm ${result.error ? "text-destructive" : "text-muted-foreground"}`}
          >
            {result.error ? `${copy.unresolved} · ${result.error}` : copy.recorded}
          </p>
        )}
        {queued && (
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <Badge variant="secondary">
              {copy.queued} · {copy.actions[queued.action]}
            </Badge>
            <Button type="button" size="sm" variant="ghost" onClick={onRemove} disabled={busy}>
              {copy.remove}
            </Button>
          </div>
        )}
        {options.length > 0 && !editing && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => setEditing(true)}
          >
            {copy.edit}
          </Button>
        )}
        {options.length > 0 && editing && (
          <OutcomeForm
            key={line.revision}
            line={line}
            options={options}
            allowUpload={allowUpload}
            onQueue={(action) => {
              onQueue(action);
              setEditing(false);
            }}
          />
        )}
      </CardContent>
    </Card>
  );
}

function Reconciliation({ workspaceId, id }: { workspaceId: string; id: string }) {
  const { copy } = usePaymentReconciliationCopy();
  const { user } = useAuth();
  const { queryKey: claimQueryKey } = useClaimsScope();
  const client = useMemo(() => paymentBatchesClient(workspaceId), [workspaceId]);
  const queryClient = useQueryClient();
  const queryKey = ["payment-reconciliation", workspaceId, id];
  const request = useRef<{ input: string; key: string } | null>(null);
  const [queue, setQueue] = useState<Record<string, PaymentReconciliationAction>>({});
  const [results, setResults] = useState<Record<string, { outcome: string; error: string | null }>>(
    {}
  );
  const query = useQuery({
    queryKey,
    queryFn: ({ signal }) => client.reconciliation(id, signal),
    meta: { persist: false },
  });
  const submit = useMutation({
    networkMode: "always",
    retry: false,
    meta: { persist: false },
    mutationFn(input: ReconcilePaymentBatch) {
      const serialized = JSON.stringify(input);
      if (request.current?.input !== serialized) {
        request.current = { input: serialized, key: crypto.randomUUID() };
      }
      return client.reconcile(id, input, request.current.key);
    },
    async onSuccess(response) {
      request.current = null;
      const bySource = Object.fromEntries(
        response.results.map(({ source, outcome, error }) => [
          sourceKey(source),
          { outcome: outcome ?? "REJECTED", error: error ?? null },
        ])
      );
      setResults((previous) => ({ ...previous, ...bySource }));
      setQueue((previous) =>
        Object.fromEntries(
          Object.entries(previous).filter(([key]) => bySource[key]?.outcome === "REJECTED")
        )
      );
      const changed = response.results.filter(({ outcome }) => outcome && outcome !== "REJECTED");
      const keys: (readonly unknown[])[] = [queryKey, ["payment-batch", workspaceId, id]];
      if (changed.length) {
        keys.push(
          ["payment-batch-candidates", workspaceId],
          ["finance-inbox", user?.userId, workspaceId],
          ["finance-register", user?.userId, workspaceId]
        );
      }
      if (changed.some(({ source }) => source.kind === "BILL")) {
        keys.push(["vendorBills", workspaceId], ["vendor-bill-review", workspaceId]);
      }
      if (changed.some(({ source }) => source.kind === "CLAIM")) {
        keys.push(claimQueryKey);
      }
      await Promise.all(keys.map((key) => queryClient.invalidateQueries({ queryKey: key })));
    },
  });
  const batch = query.data;
  const queued = Object.values(queue);
  const retried = queued.some(({ source }) => results[sourceKey(source)]?.error);
  const states = batch?.lines.reduce((counts, line) => {
    counts.set(line.state, (counts.get(line.state) ?? 0) + 1);
    return counts;
  }, new Map<PaymentReconciliationLine["state"], number>());
  return (
    <PageLayout>
      <PageHeader
        title={copy.title}
        back={{ label: copy.back, to: `/finance/payment-batches/${encodeURIComponent(id)}` }}
        actions={
          batch &&
          !batch.cancelled && (
            <div className="flex flex-wrap gap-2">
              <Button asChild variant="outline">
                <Link to={`/finance/statement-import?batch=${encodeURIComponent(id)}`}>
                  {copy.importStatementEvidence}
                </Link>
              </Button>
              {queued.length > 0 && (
                <Button
                  type="button"
                  disabled={submit.isPending}
                  onClick={() => submit.mutate({ version: batch.version, actions: queued })}
                >
                  {retried ? copy.retryItems : copy.submit} ({queued.length})
                </Button>
              )}
            </div>
          )
        }
      />
      {query.isPending && <LoadingSkeleton variant="detail" label={copy.loading} />}
      {query.isError && (
        <p role="alert" className="text-sm text-destructive">
          {copy.failed}{" "}
          <Button size="sm" variant="ghost" onClick={() => void query.refetch()}>
            {copy.retry}
          </Button>
        </p>
      )}
      {submit.isError && (
        <p role="alert" className="text-sm text-destructive">
          {copy.transportError}
        </p>
      )}
      {batch && (
        <div className="space-y-4" aria-label={copy.documents}>
          <p className="text-sm text-muted-foreground">
            {batch.cancelled ? copy.cancelled : copy.description}
          </p>
          {batch.cancellationReason && (
            <p className="break-words text-sm">{batch.cancellationReason}</p>
          )}
          {states && states.size > 0 && (
            <div aria-live="polite" className="flex flex-wrap gap-2">
              {[...states].map(([state, count]) => (
                <Badge variant="secondary" key={state}>
                  {copy.statuses[state]} · {count}
                </Badge>
              ))}
            </div>
          )}
          {!batch.lines.length && (
            <p className="rounded-md border p-4 text-sm text-muted-foreground">{copy.noItems}</p>
          )}
          <div className="grid gap-4 xl:grid-cols-2">
            {batch.lines.map((line) => {
              const key = sourceKey(line.source);
              return (
                <ReconciliationItem
                  key={key}
                  line={line}
                  queued={queue[key]}
                  result={results[key]}
                  busy={submit.isPending || batch.cancelled}
                  allowUpload={Boolean(batch.evidenceDocumentsAvailable)}
                  openEvidence={(source, paymentId, file) =>
                    client.evidenceDownload(id, source, paymentId, file.id)
                  }
                  onQueue={(action) => {
                    setQueue((previous) => ({ ...previous, [key]: action }));
                  }}
                  onRemove={() =>
                    setQueue((previous) =>
                      Object.fromEntries(Object.entries(previous).filter(([item]) => item !== key))
                    )
                  }
                />
              );
            })}
          </div>
        </div>
      )}
    </PageLayout>
  );
}

export function PaymentReconciliationPage() {
  const { id } = useParams<{ id: string }>();
  const { activeWorkspaceId } = useWorkspace();
  const { copy } = usePaymentReconciliationCopy();
  return activeWorkspaceId && id ? (
    <Reconciliation key={`${activeWorkspaceId}:${id}`} workspaceId={activeWorkspaceId} id={id} />
  ) : (
    <PageLayout>
      <LoadingSkeleton variant="detail" label={copy.loading} />
    </PageLayout>
  );
}
