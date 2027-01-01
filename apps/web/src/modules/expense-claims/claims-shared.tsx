import { useEffect, useRef, type ReactNode } from "react";
import type {
  ExpenseClaimAllocationLabel,
  ExpenseClaimDraft,
  ExpenseClaimException,
  ExpenseClaimReceipt,
  ExpenseClaimStatus,
  ExpenseClaimSummary,
} from "@corely/contracts";
import { FileText, Trash2 } from "lucide-react";
import { Alert, AlertDescription, Badge, Button } from "@corely/ui";
import { formatMinorUnitMoney } from "@corely/web-shared/shared/lib/formatters";
import { formatLocalDate, statusOf, type ClaimsCopy } from "./claims-copy";
import type { ClaimsClient } from "./expense-claims-api";
import type { ClaimCommands } from "./use-claims";

const tones: Record<ExpenseClaimStatus, "draft" | "accent" | "warning" | "success" | "danger"> = {
  DRAFT: "draft",
  SUBMITTED: "accent",
  RETURNED: "warning",
  APPROVED: "success",
  REJECTED: "danger",
  WITHDRAWN: "draft",
};

export function ClaimStatusBadge({
  status,
  copy,
}: {
  status: ExpenseClaimStatus;
  copy: ClaimsCopy;
}) {
  return (
    <Badge variant={tones[status]} className="w-fit whitespace-nowrap">
      {copy.statuses[status]}
    </Badge>
  );
}

const paymentTones = {
  OPEN: "draft",
  PARTIAL: "warning",
  PAID: "success",
  EXCEEDED: "danger",
} as const;
const exportTones = { NOT_EXPORTED: "draft", EXPORTED: "success", CHANGED: "warning" } as const;

/** Approval, payment and export are separate facts, so each has its own label. */
export function ClaimBadges({
  claim,
  copy,
}: {
  claim: Pick<ExpenseClaimSummary, "status" | "reimbursementState" | "exportState">;
  copy: ClaimsCopy;
}) {
  const { status, reimbursementState: payment, exportState } = claim;
  return (
    <span className="flex flex-wrap items-center gap-1.5">
      <ClaimStatusBadge status={status} copy={copy} />
      {payment && (
        <Badge variant={paymentTones[payment]} className="whitespace-nowrap">
          {copy.reimbursementStates[payment]}
        </Badge>
      )}
      {exportState && (
        <Badge variant={exportTones[exportState]} className="whitespace-nowrap">
          {copy.exportStates[exportState]}
        </Badge>
      )}
    </span>
  );
}

export function ClaimsLoadError({
  error,
  copy,
  onRetry,
}: {
  error: unknown;
  copy: ClaimsCopy;
  onRetry: () => void;
}) {
  const denied = [400, 401, 403, 404].includes(statusOf(error));
  return (
    <div className="space-y-3 p-6" role="alert">
      <p>{denied ? copy.denied : copy.sourceError}</p>
      {!denied && (
        <Button variant="outline" onClick={onRetry}>
          {copy.retry}
        </Button>
      )}
    </div>
  );
}

export function CommandFeedback({
  commands,
  copy,
  onReload,
  reloadLabel = copy.errors.reload,
}: {
  commands: ClaimCommands;
  copy: ClaimsCopy;
  onReload?: () => void;
  reloadLabel?: string;
}) {
  const { error, notice } = commands;
  const message = useRef<HTMLDivElement>(null);
  // Buttons can be far below this message, so bring the answer to the person.
  useEffect(() => {
    if (error || notice) {
      message.current?.scrollIntoView({ block: "center" });
    }
  }, [error, notice]);
  if (error) {
    return (
      <Alert ref={message} variant="destructive">
        <AlertDescription className="flex flex-wrap items-center justify-between gap-3 text-foreground">
          {error.text}
          {error.stale && onReload && (
            <Button size="sm" variant="outline" onClick={onReload}>
              {reloadLabel}
            </Button>
          )}
        </AlertDescription>
      </Alert>
    );
  }
  return (
    <div ref={message} role="status" className={notice ? "text-sm text-success" : "sr-only"}>
      {notice}
    </div>
  );
}

const fileSize = (bytes: number, locale: string) =>
  new Intl.NumberFormat(locale, {
    style: "unit",
    unit: bytes < 1_000_000 ? "kilobyte" : "megabyte",
    maximumFractionDigits: 1,
  }).format(bytes < 1_000_000 ? Math.max(bytes / 1000, 0.1) : bytes / 1_000_000);

export function ReceiptList({
  client,
  claimId,
  receipts,
  copy,
  locale,
  commands,
  onRemove,
}: {
  client: ClaimsClient;
  claimId: string;
  receipts: ExpenseClaimReceipt[];
  copy: ClaimsCopy;
  locale: string;
  commands: ClaimCommands;
  onRemove?: (receipt: ExpenseClaimReceipt) => void;
}) {
  if (!receipts.length) {
    return <p className="text-sm text-muted-foreground">{copy.noReceipts}</p>;
  }
  const open = (receipt: ExpenseClaimReceipt) => {
    // Open the tab inside the click so the browser does not block it as a pop-up.
    const tab = window.open("about:blank", "_blank");
    if (tab) {
      tab.opener = null;
    }
    void commands.run(
      async () => {
        try {
          const url = await client.receiptLink(claimId, receipt.id);
          if (tab) {
            tab.location.href = url;
          } else {
            window.location.assign(url);
          }
          return "";
        } catch (failure) {
          tab?.close();
          throw failure;
        }
      },
      () => copy.errors.open
    );
  };
  return (
    <ul className="divide-y divide-border rounded-md border border-border">
      {receipts.map((receipt) => (
        <li key={receipt.id} className="flex items-center gap-3 p-3">
          <FileText className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <button
              type="button"
              className="block max-w-full truncate text-left text-sm font-medium text-primary underline underline-offset-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring"
              title={receipt.name}
              aria-label={`${copy.openReceipt}: ${receipt.name}`}
              onClick={() => open(receipt)}
            >
              {receipt.name}
            </button>
            <span className="block text-xs text-muted-foreground">
              {fileSize(receipt.size, locale)}
            </span>
          </div>
          {onRemove && (
            <Button
              size="icon"
              variant="ghost"
              disabled={commands.pending}
              aria-label={`${copy.removeReceipt}: ${receipt.name}`}
              onClick={() => onRemove(receipt)}
            >
              <Trash2 className="size-4" aria-hidden="true" />
            </Button>
          )}
        </li>
      ))}
    </ul>
  );
}

function Fact({
  label,
  wide = false,
  children,
}: {
  label: string;
  wide?: boolean;
  children: ReactNode;
}) {
  return (
    <div className={wide ? "min-w-0 sm:col-span-2" : "min-w-0"}>
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="whitespace-pre-wrap break-words">{children}</dd>
    </div>
  );
}

/** "Above the limit · Limit €100.00", so the reviewer sees what the reason refers to. */
export function exceptionLabel(
  { code, limitCents }: ExpenseClaimException,
  { currency }: { currency?: string },
  copy: ClaimsCopy,
  locale: string
) {
  const label = copy.exceptionCodes[code];
  return limitCents === null
    ? label
    : `${label} · ${copy.limit} ${formatMinorUnitMoney(limitCents, locale, currency)}`;
}

/** Claim facts as stored. Labels are the ones used when the claim was submitted. */
export function ClaimFacts({
  facts,
  allocationLabels = [],
  exceptions = [],
  copy,
  locale,
}: {
  facts: Omit<ExpenseClaimDraft, "paidPersonally" | "overLimitReason" | "missingReceiptReason">;
  allocationLabels?: ExpenseClaimAllocationLabel[];
  exceptions?: ExpenseClaimException[];
  copy: ClaimsCopy;
  locale: string;
}) {
  return (
    <dl className="grid gap-4 sm:grid-cols-2">
      <Fact label={copy.amount}>
        <span className="text-lg font-semibold tabular-nums">
          {facts.amountCents === null
            ? "—"
            : formatMinorUnitMoney(facts.amountCents, locale, facts.currency)}
        </span>
      </Fact>
      <Fact label={copy.merchant}>{facts.merchant || "—"}</Fact>
      <Fact label={copy.date}>{formatLocalDate(facts.expenseDate, locale)}</Fact>
      <Fact label={copy.category}>{facts.category ? copy.categories[facts.category] : "—"}</Fact>
      <Fact wide label={copy.purpose}>
        {facts.purpose || "—"}
      </Fact>
      {facts.mealDetails?.customerPartyId && (
        <Fact label={copy.customerReference}>{copy.customerLinked}</Fact>
      )}
      {facts.mealDetails?.participants && (
        <Fact wide label={copy.mealParticipants}>
          {facts.mealDetails.participants}
        </Fact>
      )}
      {exceptions.map((exception) => (
        <Fact wide key={exception.code} label={exceptionLabel(exception, facts, copy, locale)}>
          {exception.reason}
        </Fact>
      ))}
      {allocationLabels.map((label) => (
        <Fact key={label.type} label={label.type}>
          {label.values.join(", ")}
        </Fact>
      ))}
    </dl>
  );
}
