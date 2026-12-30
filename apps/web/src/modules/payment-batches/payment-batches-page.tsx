import { useId, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import {
  type PaymentBatchDetail,
  type PaymentBatchLine,
  type PaymentBatchPreview,
  type PaymentBatchSelection,
  type PaymentBatchSource,
  type PaymentBatchSourceKind,
} from "@corely/contracts";
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Checkbox,
  Label,
  LoadingSkeleton,
  Textarea,
} from "@corely/ui";
import { normalizeError } from "@corely/api-client";
import { CrudListPageLayout, PageHeader, PageLayout } from "@corely/web-shared/shared/crud";
import { useWorkspace } from "@corely/web-shared/shared/workspaces/workspace-provider";
import { formatMinorUnitDecimal } from "@corely/web-shared/shared/lib/money-amount";
import { paymentBatchesClient, type PaymentBatchesClient } from "./payment-batches-api";
import { usePaymentBatchCopy, type PaymentBatchCopy } from "./payment-batches-copy";
import { usePaymentReconciliationCopy } from "./payment-reconciliation-copy";

const route = "/finance/payment-batches";
const sourceKey = ({ kind, id }: PaymentBatchSource) => `${kind}:${id}`;
const sourceEqual = (left: PaymentBatchSource, right: PaymentBatchSource) =>
  sourceKey(left) === sourceKey(right);
const privateQuery = { persist: false };
const labels = {
  READY: "ready",
  HELD: "held",
  RESERVED: "reserved",
  INELIGIBLE: "ineligible",
  STALE: "stale",
} as const;

function useRequestKeys() {
  const keys = useRef(new Map<string, string>());
  return (input: unknown) => {
    const identity = JSON.stringify(input);
    let key = keys.current.get(identity);
    if (!key) {
      key = crypto.randomUUID();
      keys.current.set(identity, key);
    }
    return key;
  };
}

const currencyIntl = Intl as typeof Intl & {
  supportedValuesOf?: (key: "currency") => string[];
};
const supportedCurrencies = currencyIntl.supportedValuesOf
  ? new Set(currencyIntl.supportedValuesOf("currency"))
  : undefined;

function isSupportedCurrency(currency: string): boolean {
  if (!/^[A-Z]{3}$/.test(currency)) {
    return false;
  }
  if (supportedCurrencies) {
    return supportedCurrencies.has(currency);
  }
  const currencyName = new Intl.NumberFormat("en", {
    style: "currency",
    currency,
    currencyDisplay: "name",
  })
    .formatToParts(2)
    .find(({ type }) => type === "currency");
  return Boolean(currencyName && currencyName.value !== currency);
}

export function PaymentBatchMoney({
  amount,
  scale,
  currency,
}: {
  amount: number;
  scale: number;
  currency: string;
}) {
  const { copy, locale } = usePaymentBatchCopy();
  if (!isSupportedCurrency(currency)) {
    return <span>{copy.unsupportedCurrency}</span>;
  }
  const decimal = formatMinorUnitDecimal(amount, scale);
  const decimalSeparator =
    new Intl.NumberFormat(locale).formatToParts(1.1).find(({ type }) => type === "decimal")
      ?.value ?? ".";
  const [whole, fraction] = decimal.split(".");
  const wholeValue = whole === "-0" ? -0 : BigInt(whole);
  const thousands = new Intl.NumberFormat(locale).format(wholeValue);
  return (
    <span className="whitespace-nowrap tabular-nums">
      {thousands}
      {fraction && decimalSeparator + fraction} {currency}
    </span>
  );
}

function lineLink(line: PaymentBatchLine) {
  return line.source.kind === "BILL"
    ? `/purchasing/vendor-bills/${encodeURIComponent(line.source.id)}`
    : `/expenses/claims/${encodeURIComponent(line.source.id)}`;
}

function Line({ line, action }: { line: PaymentBatchLine; action?: React.ReactNode }) {
  const { copy, locale, t } = usePaymentBatchCopy();
  const due = line.dueDate
    ? new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "UTC" }).format(
        new Date(line.dueDate)
      )
    : copy.noDue;
  return (
    <li className="min-w-0 space-y-3 px-4 py-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 space-y-1">
          <div className="break-words font-medium">{line.payee ?? copy.unavailable}</div>
          {line.documentRef && (
            <Link
              className="block break-all text-sm text-primary hover:underline"
              state={line.source.kind === "CLAIM" ? { from: "bookkeeping" } : undefined}
              to={lineLink(line)}
            >
              {line.documentRef}
            </Link>
          )}
        </div>
        <Badge variant={line.state === "READY" ? "default" : "outline"}>
          {copy[labels[line.state]]}
        </Badge>
      </div>
      <dl className="grid gap-2 text-sm sm:grid-cols-2">
        <div>
          <dt className="text-muted-foreground">{copy.amount}</dt>
          <dd>
            {line.amountMinor !== null && line.currency && line.scale !== null ? (
              <PaymentBatchMoney
                amount={line.amountMinor}
                currency={line.currency}
                scale={line.scale}
              />
            ) : (
              "—"
            )}
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground">{copy.due}</dt>
          <dd>{due}</dd>
        </div>
      </dl>
      {line.holdReason && <p className="text-sm">{copy.holdReasons[line.holdReason]}</p>}
      {line.spendReasons.length > 0 && (
        <ul className="list-disc space-y-1 pl-5 text-sm">
          {line.spendReasons.map((reason) => (
            <li key={reason}>{t(`spendSafety.reasons.${reason}`)}</li>
          ))}
        </ul>
      )}
      {action}
    </li>
  );
}

function Failure({ error, retry }: { error: unknown; retry?: () => void }) {
  const { copy } = usePaymentBatchCopy();
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-destructive/50 px-4 py-3"
    >
      <p>{normalizeError(error).detail || copy.unavailable}</p>
      {retry && (
        <Button variant="outline" type="button" onClick={retry}>
          {copy.retry}
        </Button>
      )}
    </div>
  );
}

function Pager({
  previous,
  next,
  labels: copy,
}: {
  previous?: () => void;
  next?: () => void;
  labels: PaymentBatchCopy;
}) {
  if (!previous && !next) {
    return null;
  }
  return (
    <div className="flex flex-wrap justify-between gap-2 border-t px-4 py-3">
      <Button type="button" size="sm" variant="outline" onClick={previous} disabled={!previous}>
        {copy.previous}
      </Button>
      <Button type="button" size="sm" variant="outline" onClick={next} disabled={!next}>
        {copy.next}
      </Button>
    </div>
  );
}

function CandidatePicker({
  client,
  workspaceId,
  available,
  initial,
  selected,
  onToggle,
}: {
  client: PaymentBatchesClient;
  workspaceId: string;
  available: PaymentBatchSourceKind[];
  initial: PaymentBatchSourceKind;
  selected: PaymentBatchSelection[];
  onToggle: (item: PaymentBatchSelection) => void;
}) {
  const { copy } = usePaymentBatchCopy();
  const [kind, setKind] = useState(initial);
  const [cursors, setCursors] = useState<string[]>([]);
  const current = available.includes(kind) ? kind : available[0];
  const query = useQuery({
    queryKey: ["payment-batch-candidates", workspaceId, current, cursors.at(-1)],
    queryFn: ({ signal }) => client.candidates(current, cursors.at(-1), signal),
    enabled: Boolean(current),
    meta: privateQuery,
  });
  const nextCursor = query.data?.nextCursor;
  const switchKind = (next: PaymentBatchSourceKind) => {
    setCursors([]);
    setKind(next);
  };
  return (
    <Card className="min-w-0">
      <CardHeader>
        <CardTitle>{copy.eligible}</CardTitle>
        <div className="flex flex-wrap gap-2">
          {available.map((source) => (
            <Button
              key={source}
              variant={source === current ? "default" : "outline"}
              aria-pressed={source === current}
              onClick={() => switchKind(source)}
            >
              {source === "BILL" ? copy.bill : copy.claim}
            </Button>
          ))}
        </div>
      </CardHeader>
      {query.isPending && (
        <div className="px-4 pb-4">
          <LoadingSkeleton variant="list" label={copy.loading} />
        </div>
      )}
      {query.isError && (
        <div className="px-4 pb-4">
          <Failure error={query.error} retry={() => void query.refetch()} />
        </div>
      )}
      {query.isSuccess &&
        (!query.data.items.length ? (
          <p className="px-4 pb-4 text-sm text-muted-foreground">{copy.noEligible}</p>
        ) : (
          <ul className="divide-y">
            {query.data.items.map((line) => {
              const checked = selected.some((item) => sourceEqual(item.source, line.source));
              const inputId = `payment-item-${line.source.kind}-${line.source.id}`;
              const selectable = line.state === "READY" && Boolean(line.revision);
              return (
                <Line
                  key={sourceKey(line.source)}
                  line={line}
                  action={
                    selectable && (
                      <div className="flex items-center gap-2">
                        <Checkbox
                          id={inputId}
                          checked={checked}
                          disabled={!checked && selected.length >= 30}
                          onCheckedChange={() => {
                            if (line.revision) {
                              onToggle({ source: line.source, revision: line.revision });
                            }
                          }}
                        />
                        <Label htmlFor={inputId}>
                          {copy.select} <span className="sr-only">{line.documentRef}</span>
                        </Label>
                      </div>
                    )
                  }
                />
              );
            })}
          </ul>
        ))}
      <Pager
        labels={copy}
        previous={cursors.length ? () => setCursors((value) => value.slice(0, -1)) : undefined}
        next={nextCursor ? () => setCursors((value) => [...value, nextCursor]) : undefined}
      />
    </Card>
  );
}

function Totals({ preview }: { preview: PaymentBatchPreview }) {
  const { copy } = usePaymentBatchCopy();
  return (
    <div className="space-y-2 rounded-md border bg-muted/40 p-3">
      <h3 className="font-medium">{copy.totals}</h3>
      <ul className="space-y-1">
        {preview.subtotals.map(({ currency, amountMinor, scale }) => (
          <li key={currency}>
            <PaymentBatchMoney currency={currency} amount={amountMinor} scale={scale} />
          </li>
        ))}
      </ul>
    </div>
  );
}

function DraftPicker({
  client,
  workspaceId,
  available,
  initial,
  onSave,
}: {
  client: PaymentBatchesClient;
  workspaceId: string;
  available: PaymentBatchSourceKind[];
  initial: PaymentBatchSourceKind;
  onSave: (batch: PaymentBatchDetail) => void;
}) {
  const { copy } = usePaymentBatchCopy();
  const [selected, setSelected] = useState<PaymentBatchSelection[]>([]);
  const requestKey = useRequestKeys();
  const preview = useMutation({
    mutationFn: (sources: PaymentBatchSource[]) => client.preview(sources),
  });
  const save = useMutation({
    mutationFn: (lines: PaymentBatchSelection[]) =>
      client.create(lines, requestKey(["create", lines])),
    onSuccess: onSave,
  });
  const selection = selected.map(({ source }) => source);
  const shown =
    JSON.stringify(preview.variables) === JSON.stringify(selection) ? preview.data : undefined;
  const ready =
    shown && shown.lines.every(({ state, revision }) => state === "READY" && revision !== null);
  const toggle = (line: PaymentBatchSelection) => {
    setSelected((items) =>
      items.some(({ source }) => sourceEqual(source, line.source))
        ? items.filter(({ source }) => !sourceEqual(source, line.source))
        : [...items, line]
    );
  };

  return (
    <div className="grid min-w-0 gap-4 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
      <CandidatePicker
        {...{ client, workspaceId, available, initial, selected }}
        onToggle={toggle}
      />
      <Card className="min-w-0 self-start">
        <CardHeader>
          <CardTitle>{copy.review}</CardTitle>
          <p className="text-sm text-muted-foreground">
            {copy.selected} ({selected.length})
          </p>
          {selected.length === 30 && <p className="text-sm">{copy.limit}</p>}
        </CardHeader>
        <CardContent className="space-y-4">
          <Button
            type="button"
            variant="outline"
            disabled={!selected.length || preview.isPending}
            onClick={() => preview.mutate(selection)}
          >
            {copy.preview}
          </Button>
          {preview.isError && <Failure error={preview.error} />}
          {save.isError && <Failure error={save.error} />}
          {shown && (
            <>
              <ul className="divide-y rounded-md border">
                {shown.lines.map((line) => (
                  <Line
                    key={sourceKey(line.source)}
                    line={line}
                    action={
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setSelected((items) =>
                            items.filter(({ source }) => !sourceEqual(source, line.source))
                          );
                        }}
                      >
                        {copy.remove}
                      </Button>
                    }
                  />
                ))}
              </ul>
              <Totals preview={shown} />
              <Button
                type="button"
                disabled={!ready || save.isPending}
                onClick={() => {
                  const lines = shown.lines.flatMap(({ source, revision }) =>
                    revision ? [{ source, revision }] : []
                  );
                  save.mutate(lines);
                }}
              >
                {copy.save}
              </Button>
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function BatchesIndex({ workspaceId }: { workspaceId: string }) {
  const { copy, locale } = usePaymentBatchCopy();
  const [params] = useSearchParams();
  const initial = params.get("source") === "CLAIM" ? "CLAIM" : "BILL";
  const navigate = useNavigate();
  const client = useMemo(() => paymentBatchesClient(workspaceId), [workspaceId]);
  const [cursors, setCursors] = useState<string[]>([]);
  const [preparing, setPreparing] = useState(params.has("source"));
  const history = useQuery({
    queryKey: ["payment-batches", workspaceId, cursors.at(-1)],
    queryFn: ({ signal }) => client.history(cursors.at(-1), signal),
    meta: privateQuery,
  });
  const nextCursor = history.data?.nextCursor;
  return (
    <CrudListPageLayout
      title={copy.title}
      primaryAction={
        <div className="flex flex-wrap gap-2">
          <Button asChild variant="outline">
            <Link to="/finance/statement-import">{copy.statementImport}</Link>
          </Button>
          <Button
            type="button"
            disabled={!history.data?.availableSources.length}
            onClick={() => setPreparing((value) => !value)}
          >
            {copy.newDraft}
          </Button>
        </div>
      }
      afterHeading={
        preparing &&
        history.data && (
          <DraftPicker
            client={client}
            workspaceId={workspaceId}
            available={history.data.availableSources}
            initial={initial}
            onSave={({ manifest }) => navigate(`${route}/${manifest.id}`)}
          />
        )
      }
    >
      <div className="space-y-4 p-4">
        <h2 className="font-semibold">{copy.history}</h2>
        {history.isPending && <LoadingSkeleton variant="list" label={copy.loading} />}
        {history.isError && <Failure error={history.error} retry={() => void history.refetch()} />}
        {history.data &&
          (!history.data.items.length ? (
            <p className="text-sm text-muted-foreground">{copy.noHistory}</p>
          ) : (
            <ul className="divide-y">
              {history.data.items.map((batch) => (
                <li
                  key={batch.id}
                  className="flex flex-wrap items-center justify-between gap-2 py-3"
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <time className="font-medium" dateTime={batch.updatedAt}>
                        {new Intl.DateTimeFormat(locale, {
                          dateStyle: "medium",
                          timeStyle: "short",
                        }).format(new Date(batch.updatedAt))}
                      </time>
                      <Badge variant="outline">
                        {batch.status === "DRAFT" ? copy.draft : copy.cancelled}
                      </Badge>
                    </div>
                    <p className="text-sm text-muted-foreground">
                      {copy.selected} ({batch.lineCount})
                    </p>
                  </div>
                  <Button asChild size="sm" variant="outline">
                    <Link to={`${route}/${batch.id}`}>{copy.open}</Link>
                  </Button>
                </li>
              ))}
            </ul>
          ))}
      </div>
      <Pager
        labels={copy}
        previous={cursors.length ? () => setCursors((value) => value.slice(0, -1)) : undefined}
        next={nextCursor ? () => setCursors((value) => [...value, nextCursor]) : undefined}
      />
    </CrudListPageLayout>
  );
}

function BatchDetail({ workspaceId, id }: { workspaceId: string; id: string }) {
  const { t } = useTranslation();
  const { copy: reconciliationCopy } = usePaymentReconciliationCopy();
  const { copy } = usePaymentBatchCopy();
  const cache = useQueryClient();
  const queryKey = ["payment-batch", workspaceId, id];
  const client = useMemo(() => paymentBatchesClient(workspaceId), [workspaceId]);
  const requestKey = useRequestKeys();
  const [edit, setEdit] = useState<{ version: number; lines: PaymentBatchSelection[] } | null>(
    null
  );
  const [askCancel, setAskCancel] = useState(false);
  const [reason, setReason] = useState("");
  const reasonId = useId();
  const query = useQuery({
    queryKey,
    queryFn: ({ signal }) => client.get(id, signal),
    meta: privateQuery,
  });
  const refresh = (data: PaymentBatchDetail) => {
    cache.setQueryData(queryKey, data);
    void cache.invalidateQueries({ queryKey: ["payment-batches", workspaceId] });
    void cache.invalidateQueries({ queryKey: ["payment-batch-candidates", workspaceId] });
  };
  const reopen = useMutation({
    mutationFn: (version: number) => client.reopen(id, version, requestKey(["reopen", version])),
    onSuccess: (data) => {
      refresh(data);
      setEdit({ version: data.manifest.version, lines: data.manifest.lines });
    },
  });
  const save = useMutation({
    mutationFn: ({ version, lines }: { version: number; lines: PaymentBatchSelection[] }) =>
      client.update(id, version, lines, requestKey(["update", version, lines])),
    onSuccess: (data) => {
      refresh(data);
      setEdit(null);
    },
  });
  const cancel = useMutation({
    mutationFn: ({ version, reason: explanation }: { version: number; reason: string }) =>
      client.cancel(id, version, explanation, requestKey(["cancel", version, explanation])),
    onSuccess: (data) => {
      refresh(data);
      setAskCancel(false);
      setEdit(null);
      setReason("");
    },
  });

  const data = query.data;
  const active = data?.manifest.status === "DRAFT";
  const toggle = (line: PaymentBatchSelection) =>
    setEdit(
      (current) =>
        current && {
          ...current,
          lines: current.lines.some(({ source }) => sourceEqual(source, line.source))
            ? current.lines.filter(({ source }) => !sourceEqual(source, line.source))
            : [...current.lines, line],
        }
    );
  const actionError = reopen.error ?? save.error ?? cancel.error;
  const editChanged =
    edit && data && JSON.stringify(edit.lines) !== JSON.stringify(data.manifest.lines);
  const busy = reopen.isPending || save.isPending || cancel.isPending;

  return (
    <PageLayout>
      <PageHeader
        title={copy.title}
        back={{ label: copy.back, to: route }}
        actions={
          data && (
            <div className="flex flex-wrap gap-2">
              {data.lines.length > 0 &&
                data.lines.every(({ holdReason }) => holdReason !== "SOURCE_UNAVAILABLE") && (
                  <Button asChild variant="outline">
                    <Link to={`${route}/${id}/handoff`}>{copy.handoff}</Link>
                  </Button>
                )}
              {active && (
                <>
                  {edit ? (
                    <Button
                      type="button"
                      disabled={!editChanged || busy}
                      onClick={() => save.mutate(edit)}
                    >
                      {copy.save}
                    </Button>
                  ) : (
                    <Button
                      type="button"
                      variant="outline"
                      disabled={busy}
                      onClick={() => reopen.mutate(data.manifest.version)}
                    >
                      {copy.reopen}
                    </Button>
                  )}
                  <Button
                    type="button"
                    variant="outline"
                    disabled={busy}
                    onClick={() => setAskCancel(true)}
                  >
                    {copy.cancel}
                  </Button>
                </>
              )}
            </div>
          )
        }
      />
      {query.isPending && <LoadingSkeleton variant="detail" label={copy.loading} />}
      {query.isError && <Failure error={query.error} retry={() => void query.refetch()} />}
      {actionError && (
        <Failure
          error={actionError}
          retry={() => {
            setEdit(null);
            void query.refetch();
          }}
        />
      )}
      {data && (
        <div className="grid min-w-0 gap-4 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
          <Card className="min-w-0">
            <CardHeader>
              <CardTitle>{copy.selected}</CardTitle>
              <Badge className="w-fit" variant="outline">
                {active ? copy.draft : copy.cancelled}
              </Badge>
            </CardHeader>
            <CardContent className="space-y-4">
              {data.manifest.cancellation && (
                <p className="break-words text-sm">{data.manifest.cancellation.reason}</p>
              )}
              {data.lines.length ? (
                <ul className="divide-y rounded-md border">
                  {data.lines.map((line, index) => {
                    const selection = data.manifest.lines[index];
                    const retained = edit?.lines.some(({ source }) =>
                      sourceEqual(source, line.source)
                    );
                    return (
                      <Line
                        key={sourceKey(line.source)}
                        line={line}
                        action={
                          edit && (
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={() => toggle(selection)}
                            >
                              {retained ? copy.remove : copy.restore}
                            </Button>
                          )
                        }
                      />
                    );
                  })}
                </ul>
              ) : (
                <p className="text-sm text-muted-foreground">{copy.noLines}</p>
              )}
              {editChanged && (
                <p role="status" className="text-sm">
                  {copy.selected} ({edit.lines.length})
                </p>
              )}
              {active && <Totals preview={data} />}
              <Button asChild size="sm" variant="outline">
                <Link to={`${route}/${encodeURIComponent(id)}/reconciliation`}>
                  {reconciliationCopy.title}
                </Link>
              </Button>
              <Button asChild size="sm" variant="outline">
                <Link to={`/finance/follow-ups?batchId=${encodeURIComponent(id)}`}>
                  {t("financeFollowUps.title", "Finance follow-ups")}
                </Link>
              </Button>
              {askCancel && active && (
                <form
                  className="space-y-3 rounded-md border border-destructive/50 p-4"
                  onSubmit={(event) => {
                    event.preventDefault();
                    cancel.mutate({ version: data.manifest.version, reason: reason.trim() });
                  }}
                >
                  <h2 className="font-semibold">{copy.cancelTitle}</h2>
                  <p className="text-sm">{copy.cancelHint}</p>
                  <Label htmlFor={reasonId}>{copy.cancelReason}</Label>
                  <Textarea
                    id={reasonId}
                    value={reason}
                    maxLength={500}
                    required
                    onChange={(event) => setReason(event.target.value)}
                  />
                  <Button type="submit" variant="destructive" disabled={!reason.trim() || busy}>
                    {copy.cancel}
                  </Button>
                </form>
              )}
            </CardContent>
          </Card>
          {edit && active && (
            <CandidatePicker
              client={client}
              workspaceId={workspaceId}
              available={data.availableSources}
              initial={data.availableSources[0]}
              selected={edit.lines}
              onToggle={toggle}
            />
          )}
        </div>
      )}
    </PageLayout>
  );
}

export function PaymentBatchesPage() {
  const { activeWorkspaceId } = useWorkspace();
  const { copy } = usePaymentBatchCopy();
  return activeWorkspaceId ? (
    <BatchesIndex key={activeWorkspaceId} workspaceId={activeWorkspaceId} />
  ) : (
    <PageLayout>
      <LoadingSkeleton variant="list" label={copy.loading} />
    </PageLayout>
  );
}

export function PaymentBatchPage() {
  const { activeWorkspaceId } = useWorkspace();
  const { id } = useParams<{ id: string }>();
  const { copy } = usePaymentBatchCopy();
  return activeWorkspaceId && id ? (
    <BatchDetail key={`${activeWorkspaceId}:${id}`} workspaceId={activeWorkspaceId} id={id} />
  ) : (
    <PageLayout>
      <LoadingSkeleton variant="detail" label={copy.loading} />
    </PageLayout>
  );
}
