import { useRef, useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { format } from "date-fns";
import { useTranslation } from "react-i18next";
import { createIdempotencyKey } from "@corely/api-client";
import type { JournalEntryDto } from "@corely/contracts";
import {
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
  Textarea,
} from "@corely/ui";
import { PageLoadingSkeleton } from "@corely/web-shared/shared/components/page-loading-skeleton";
import { hasPermission, useEffectivePermissions } from "@corely/web-shared/shared/lib/permissions";
import { EntryStatusBadge, Money } from "../components";
import { JournalDraftForm } from "../components/journal-draft-form";
import { AccountingPrerequisiteError } from "../components/accounting-prerequisite-error";
import {
  useCreateJournalEntry,
  useJournalEntry,
  usePostJournalEntry,
  useReverseJournalEntry,
  useSetupStatus,
  useUpdateJournalEntry,
} from "../queries";

const journalPath = "/accounting/journal-entries";
const sourcePaths = {
  Invoice: "/invoices",
  VendorBill: "/purchasing/vendor-bills",
  Expense: "/expenses",
  CashBookkeepingRequest: "/requests",
} as const;

export function NewJournalEntryPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const setup = useSetupStatus();
  const create = useCreateJournalEntry();
  const draftRequests = useRef(new Map<string, string>());
  if (setup.isLoading) {
    return <PageLoadingSkeleton />;
  }
  if (setup.error && !setup.data) {
    return (
      <AccountingPrerequisiteError
        error={setup.error}
        deniedMessage={t("accounting.operations.accessDenied")}
        retry={() => void setup.refetch()}
      />
    );
  }
  const currency = setup.data?.settings?.baseCurrency;
  if (!currency) {
    return (
      <p role="alert" className="container py-8">
        {t("accounting.operations.setupRequired")}
      </p>
    );
  }
  return (
    <div className="container space-y-5 py-6">
      <Button asChild variant="outline">
        <Link to={journalPath}>{t("accounting.journalEntries.title")}</Link>
      </Button>
      <h1 className="text-3xl font-bold">{t("accounting.journalEntries.newEntry")}</h1>
      <Card>
        <CardContent className="pt-6">
          <JournalDraftForm
            draft={{
              memo: "",
              postingDate: format(new Date(), "yyyy-MM-dd"),
              lines: (["Debit", "Credit"] as const).map((direction) => ({
                ledgerAccountId: "",
                direction,
                amountCents: 0,
                currency,
              })),
            }}
            currency={currency}
            pending={create.isPending}
            onSave={(input) => {
              const intent = JSON.stringify(input);
              const idempotencyKey = draftRequests.current.get(intent) ?? createIdempotencyKey();
              draftRequests.current.set(intent, idempotencyKey);
              create.mutate(
                { input, idempotencyKey },
                {
                  onSuccess: (entry) => navigate(`${journalPath}/${encodeURIComponent(entry.id)}`),
                }
              );
            }}
          />
          {create.error && (
            <p role="alert" className="mt-3 text-sm text-destructive">
              {create.error.message}
            </p>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

export function JournalEntryDetailPage() {
  const { entryId } = useParams();
  const entry = useJournalEntry(entryId);
  const { t } = useTranslation();
  if (entry.isLoading) {
    return <PageLoadingSkeleton />;
  }
  if (!entry.data) {
    return (
      <p role="alert" className="container py-8">
        {t("accounting.operations.entryUnavailable")}
      </p>
    );
  }
  return <JournalEntryDetail key={entry.data.id} entry={entry.data} />;
}

function JournalEntryDetail({ entry }: { entry: JournalEntryDto }) {
  const { t } = useTranslation();
  const permissions = useEffectivePermissions().data?.permissions;
  const update = useUpdateJournalEntry();
  const [editing, setEditing] = useState(false);
  const [action, setAction] = useState<
    { kind: "post"; expectedDraftRevision?: string } | { kind: "reverse" }
  >();
  const idempotency = useRef(new Map<string, string>());
  const isDraft = entry.status === "Draft";
  const currency = entry.lines[0]?.currency;
  const canEdit =
    Boolean(currency && entry.lines.every((line) => line.currency === currency)) &&
    isDraft &&
    !entry.managedBySource &&
    hasPermission(permissions, "accounting.ledger.manage");
  const canPost = !entry.managedBySource && hasPermission(permissions, "accounting.ledger.post");
  const paymentInvoiceId =
    entry.sourceType === "Payment" && entry.managedBySource
      ? entry.lines
          .flatMap((line) => line.tags ?? [])
          .find((tag) => tag.startsWith("invoice:"))
          ?.slice("invoice:".length)
      : undefined;
  const sourcePath = paymentInvoiceId
    ? sourcePaths.Invoice
    : entry.sourceType && entry.sourceType in sourcePaths
      ? sourcePaths[entry.sourceType as keyof typeof sourcePaths]
      : undefined;
  const sourceDocumentId = paymentInvoiceId || entry.sourceId;
  const sourceLabel =
    entry.sourceType === "CashBookkeepingRequest"
      ? entry.sourceId
      : (entry.sourceRef ?? entry.sourceId);

  return (
    <div className="container space-y-5 py-6">
      <Button asChild variant="outline">
        <Link to={journalPath}>{t("accounting.journalEntries.title")}</Link>
      </Button>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <h1 className="text-3xl font-bold">
            {entry.entryNumber ?? t("accounting.operations.detail")}
          </h1>
          <EntryStatusBadge status={entry.status} />
        </div>
        {!editing && (
          <div className="flex flex-wrap gap-2">
            {canEdit && (
              <Button variant="outline" onClick={() => setEditing(true)}>
                {t("common.edit")}
              </Button>
            )}
            {canPost && isDraft && (
              <Button
                onClick={() =>
                  setAction({ kind: "post", expectedDraftRevision: entry.draftRevision })
                }
              >
                {t("accounting.operations.post")}
              </Button>
            )}
            {canPost &&
              entry.status === "Posted" &&
              !entry.reversesEntryId &&
              !entry.reversedByEntryId && (
                <Button variant="outline" onClick={() => setAction({ kind: "reverse" })}>
                  {t("accounting.operations.reverse")}
                </Button>
              )}
          </div>
        )}
      </div>
      {editing && canEdit && currency ? (
        <Card>
          <CardContent className="space-y-3 pt-6">
            <JournalDraftForm
              draft={{ postingDate: entry.postingDate, memo: entry.memo, lines: entry.lines }}
              currency={currency}
              pending={update.isPending}
              onSave={(patch) =>
                update.mutate({ entryId: entry.id, patch }, { onSuccess: () => setEditing(false) })
              }
            />
            <Button variant="outline" disabled={update.isPending} onClick={() => setEditing(false)}>
              {t("common.cancel")}
            </Button>
            {update.error && (
              <p role="alert" className="text-sm text-destructive">
                {update.error.message}
              </p>
            )}
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardHeader>
            <CardTitle>{entry.memo}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <dl className="flex flex-wrap gap-x-8 gap-y-3 text-sm">
              <div>
                <dt className="text-muted-foreground">{t("accounting.journalEntries.date")}</dt>
                <dd>{entry.postingDate}</dd>
              </div>
              {sourceLabel && (
                <div>
                  <dt className="text-muted-foreground">{t("accounting.operations.source")}</dt>
                  <dd>
                    {sourcePath && sourceDocumentId ? (
                      <Link
                        className="underline"
                        to={`${sourcePath}/${encodeURIComponent(sourceDocumentId)}`}
                      >
                        {sourceLabel}
                      </Link>
                    ) : (
                      sourceLabel
                    )}
                  </dd>
                </div>
              )}
              {entry.reversesEntryId && (
                <div>
                  <dt className="text-muted-foreground">{t("accounting.operations.reverses")}</dt>
                  <dd>
                    <Link
                      className="underline"
                      to={`${journalPath}/${encodeURIComponent(entry.reversesEntryId)}`}
                    >
                      {entry.reversesEntryId}
                    </Link>
                  </dd>
                </div>
              )}
              {entry.reversedByEntryId && (
                <div>
                  <dt className="text-muted-foreground">{t("accounting.operations.reversedBy")}</dt>
                  <dd>
                    <Link
                      className="underline"
                      to={`${journalPath}/${encodeURIComponent(entry.reversedByEntryId)}`}
                    >
                      {entry.reversedByEntryId}
                    </Link>
                  </dd>
                </div>
              )}
            </dl>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-muted">
                  <tr>
                    {["account", "debit", "credit", "memo"].map((column) => (
                      <th key={column} scope="col" className="p-2 text-left">
                        {t(`accounting.journalLines.${column}`)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {entry.lines.map((line) => (
                    <tr key={line.id} className="border-t">
                      <td className="p-2">
                        {[line.ledgerAccountCode, line.ledgerAccountName]
                          .filter(Boolean)
                          .join(" ") || line.ledgerAccountId}
                      </td>
                      {(["Debit", "Credit"] as const).map((side) => (
                        <td key={side} className="p-2">
                          {line.direction === side ? (
                            <Money amountCents={line.amountCents} currency={line.currency} />
                          ) : (
                            "—"
                          )}
                        </td>
                      ))}
                      <td className="p-2">{line.lineMemo ?? "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      )}
      {action && canPost && (
        <JournalActionDialog
          action={action.kind}
          expectedDraftRevision={action.kind === "post" ? action.expectedDraftRevision : undefined}
          entryId={entry.id}
          onDismiss={() => setAction(undefined)}
          getKey={(intent) => {
            const existingKey = idempotency.current.get(intent);
            if (existingKey) {
              return existingKey;
            }
            const key = createIdempotencyKey();
            idempotency.current.set(intent, key);
            return key;
          }}
        />
      )}
    </div>
  );
}

function JournalActionDialog({
  action,
  entryId,
  expectedDraftRevision,
  onDismiss,
  getKey,
}: {
  action: "post" | "reverse";
  entryId: string;
  expectedDraftRevision?: string;
  onDismiss: () => void;
  getKey: (intent: string) => string;
}) {
  const { t } = useTranslation();
  const post = usePostJournalEntry();
  const reverse = useReverseJournalEntry();
  const [reversalDate, setReversalDate] = useState(() => format(new Date(), "yyyy-MM-dd"));
  const [reversalMemo, setReversalMemo] = useState("");
  const pending = post.isPending || reverse.isPending;
  const error = post.error ?? reverse.error;
  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (pending) {
      return;
    }
    if (action === "post") {
      post.mutate(
        {
          entryId,
          expectedDraftRevision,
          idempotencyKey: getKey(JSON.stringify([action, expectedDraftRevision])),
        },
        {
          onSuccess: onDismiss,
          onError: (error) => {
            if ("status" in error && error.status === 409) {
              onDismiss();
            }
          },
        }
      );
      return;
    }
    const memo = reversalMemo.trim();
    if (reversalDate && memo) {
      const idempotencyKey = getKey(JSON.stringify([action, reversalDate, memo]));
      reverse.mutate(
        { entryId, input: { reversalDate, reversalMemo: memo, idempotencyKey } },
        { onSuccess: onDismiss }
      );
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !pending) {
          onDismiss();
        }
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t(`accounting.operations.${action}`)}</DialogTitle>
          <DialogDescription>{t(`accounting.operations.${action}Description`)}</DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} className="space-y-4">
          {action === "reverse" && (
            <fieldset className="space-y-4" disabled={pending}>
              <div className="space-y-2">
                <Label htmlFor="reversal-date">{t("accounting.journalEntries.date")}</Label>
                <Input
                  id="reversal-date"
                  type="date"
                  required
                  value={reversalDate}
                  onChange={(event) => setReversalDate(event.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="reversal-memo">{t("common.reason")}</Label>
                <Textarea
                  id="reversal-memo"
                  required
                  maxLength={500}
                  value={reversalMemo}
                  onChange={(event) => setReversalMemo(event.target.value)}
                />
              </div>
            </fieldset>
          )}
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error.message}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={pending} onClick={onDismiss}>
              {t("common.cancel")}
            </Button>
            <Button
              type="submit"
              disabled={pending || (action === "reverse" && !reversalMemo.trim())}
            >
              {t(pending ? "common.saving" : `accounting.operations.${action}`)}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
