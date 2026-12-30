import { useId, useMemo, useRef, useState, type FormEvent } from "react";
import { Link, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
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
import { paymentBatchesClient } from "./payment-batches-api";
import { usePaymentReconciliationCopy } from "./payment-reconciliation-copy";

const sourceKey = ({ kind, id }: PaymentReconciliationLine["source"]) => `${kind}:${id}`;
const selectClass =
  "flex h-10 w-full rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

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
  onQueue,
}: {
  line: PaymentReconciliationLine;
  options: PaymentReconciliationAction["action"][];
  onQueue: (action: PaymentReconciliationAction) => void;
}) {
  const { copy, locale } = usePaymentReconciliationCopy();
  const id = useId();
  const [action, setAction] = useState(options[0]);
  const [date, setDate] = useState(line.scheduledOn ?? "");
  const [reference, setReference] = useState("");
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [evidenceId, setEvidenceId] = useState("");
  const amountMinor = parseMinorUnitDecimal(amount, line.scale);
  const usesDate = action === "CONFIRM" || action === "SCHEDULE" || action === "INITIATE";
  const usesReason = action === "FAIL" || action === "REVERSE";
  const valid =
    action === "CONFIRM"
      ? !!amountMinor && amountMinor <= line.outstandingMinor && !!date && !!reference.trim()
      : usesDate
        ? !!date && !!reference.trim()
        : !!reason.trim() && (action !== "REVERSE" || !!evidenceId);

  function queue(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const source = { source: line.source, revision: line.revision };
    if (!valid) {
      return;
    }
    if (action === "CONFIRM" && amountMinor) {
      onQueue({
        ...source,
        action,
        date,
        reference: reference.trim(),
        currency: line.currency,
        amountMinor,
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
    <form className="space-y-4 rounded-md border bg-background p-4" onSubmit={queue}>
      <div className="grid gap-3 md:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor={`${id}-action`}>{copy.action}</Label>
          <select
            id={`${id}-action`}
            className={selectClass}
            value={action}
            onChange={(event) => {
              const next = options.find((option) => option === event.target.value);
              if (next) {
                setAction(next);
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

function ReconciliationItem({
  line,
  queued,
  result,
  busy,
  onQueue,
  onRemove,
}: {
  line: PaymentReconciliationLine;
  queued?: PaymentReconciliationAction;
  result?: { outcome: string; error: string | null };
  busy: boolean;
  onQueue: (command: PaymentReconciliationAction) => void;
  onRemove: () => void;
}) {
  const { copy, locale } = usePaymentReconciliationCopy();
  const [editing, setEditing] = useState(false);
  const options = busy ? [] : outcomeOptions(line);
  const ownerLink = line.source.kind === "BILL" ? "/purchasing/vendor-bills" : "/expenses/claims";
  const reversals = line.evidence.filter(({ reversedAt }) => reversedAt);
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
            {copy.statuses[line.state]}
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
        {reversals.length > 0 && (
          <ul aria-label={copy.reversals} className="list-disc space-y-1 pl-4 text-sm">
            {reversals.map((entry) => (
              <li className="break-words" key={entry.id}>
                {copy.statuses.REVERSED} ·{" "}
                {money(entry.amountMinor, entry.currency, line.scale, locale)} ·{" "}
                {entry.reversalReason}
              </li>
            ))}
          </ul>
        )}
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
    mutationFn(input: ReconcilePaymentBatch) {
      const serialized = JSON.stringify(input);
      if (request.current?.input !== serialized) {
        request.current = { input: serialized, key: crypto.randomUUID() };
      }
      return client.reconcile(id, input, request.current.key);
    },
    async onSuccess(response) {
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
      await Promise.all([
        queryClient.invalidateQueries({ queryKey }),
        queryClient.invalidateQueries({ queryKey: ["payment-batch", workspaceId, id] }),
      ]);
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
                  Import statement evidence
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
