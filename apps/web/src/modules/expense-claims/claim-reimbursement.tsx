import { useEffect, useRef, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import {
  RecordExpenseClaimReimbursementSchema,
  PaymentEvidenceMethodSchema,
  currencyMinorUnitDigits,
  type ExpenseClaim,
  type PaymentEvidenceMethod,
} from "@corely/contracts";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Input,
  Label,
  Textarea,
} from "@corely/ui";
import { formatMinorUnitMoney } from "@corely/web-shared/shared/lib/formatters";
import {
  formatMinorUnitDecimal,
  parseMinorUnitDecimal,
} from "@corely/web-shared/shared/lib/money-amount";
import { formatInstant, formatLocalDate, type ClaimsCopy } from "./claims-copy";
import type { ClaimsClient } from "./expense-claims-api";
import type { ClaimCommands } from "./use-claims";

type Bookkeeping = NonNullable<ExpenseClaim["bookkeeping"]>;
type Payment = Bookkeeping["reimbursements"][number];
type SectionProps = {
  client: ClaimsClient;
  claim: ExpenseClaim;
  bookkeeping: Bookkeeping;
  copy: ClaimsCopy;
  commands: ClaimCommands;
  onChanged: (claim: ExpenseClaim) => void;
};

/** Payments made outside Corely, as recorded by the bookkeeper. Nothing here sends money. */
export function ClaimReimbursement({ locale, ...section }: SectionProps & { locale: string }) {
  const { client, claim, bookkeeping, copy, commands, onChanged } = section;
  const [confirm, setConfirm] = useState<Payment | "reopen" | null>(null);
  const { currency, reimbursedCents, outstandingCents, reimbursements, exports } = bookkeeping;
  const { hash } = useLocation();
  const history = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (hash === "#payment-history" && reimbursements.length) {
      history.current?.scrollIntoView();
    }
  }, [hash, reimbursements.length]);
  const { canReimburse, canVoidReimbursement, canReopen } = claim.actions;
  const money = (cents: number) => formatMinorUnitMoney(cents, locale, currency);

  function confirmed(reason: string) {
    const target = confirm;
    setConfirm(null);
    if (!target) {
      return;
    }
    void commands.run(async () => {
      const { id, version } = claim;
      if (target === "reopen") {
        onChanged(
          await commands.withKey(["reopen", id, version, reason], (key) =>
            client.reopen(id, version, reason, key)
          )
        );
        return copy.reopened;
      }
      onChanged(
        await commands.withKey(["void", id, version, target.id, reason], (key) =>
          client.voidPayment(id, version, target.id, reason, key)
        )
      );
      return copy.voided;
    });
  }

  return (
    <Card ref={history} id="payment-history" className="scroll-mt-24">
      <CardHeader>
        <CardTitle>{copy.reimbursement}</CardTitle>
        {canReimburse && <p className="text-sm text-muted-foreground">{copy.reimbursementHint}</p>}
      </CardHeader>
      <CardContent className="space-y-5">
        <dl className="flex flex-wrap gap-x-10 gap-y-3">
          <div>
            <dt className="text-sm text-muted-foreground">{copy.reimbursed}</dt>
            <dd className="font-semibold tabular-nums">{money(reimbursedCents)}</dd>
          </div>
          <div>
            <dt className="text-sm text-muted-foreground">
              {outstandingCents < 0 ? copy.exceeded : copy.outstanding}
            </dt>
            <dd className="font-semibold tabular-nums">{money(Math.abs(outstandingCents))}</dd>
          </div>
        </dl>
        {reimbursements.length ? (
          <ul className="divide-y divide-border rounded-md border border-border">
            {reimbursements.map((payment) => (
              <li
                key={payment.id}
                className="flex flex-wrap items-start justify-between gap-3 p-3 text-sm"
              >
                <div className="min-w-0 space-y-1">
                  <p className="break-words">
                    <span
                      className={`font-medium tabular-nums ${payment.voided ? "line-through" : ""}`}
                    >
                      {formatMinorUnitMoney(payment.amountCents, locale, payment.currency)}
                    </span>{" "}
                    · {formatLocalDate(payment.paidOn, locale)} · {payment.reference}
                    {payment.method && ` · ${copy.paymentMethods[payment.method]}`}
                  </p>
                  {payment.note && (
                    <p className="whitespace-pre-wrap break-words">{payment.note}</p>
                  )}
                  <p className="text-muted-foreground">
                    {copy.recordedBy} {payment.recordedByName ?? "—"},{" "}
                    {formatInstant(payment.recordedAt, locale)}
                  </p>
                  {payment.voided && (
                    <p className="break-words">
                      <span className="font-medium">{copy.voidedLabel}</span>
                      {payment.voided.byName && ` · ${payment.voided.byName}`}:{" "}
                      {payment.voided.reason}
                    </p>
                  )}
                </div>
                {canVoidReimbursement && !payment.voided && (
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={commands.pending}
                    aria-label={`${copy.void}: ${payment.reference}`}
                    onClick={() => setConfirm(payment)}
                  >
                    {copy.void}
                  </Button>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">{copy.noReimbursements}</p>
        )}
        {canReimburse && <PaymentForm {...section} />}
        {(exports.length > 0 || canReopen) && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
            <p className="text-sm">
              {exports.length > 0 && `${copy.exportedIn} `}
              {exports.map(({ batchId, number }, index) => (
                <span key={batchId}>
                  {index > 0 && ", "}
                  <Link
                    className="text-primary underline underline-offset-4"
                    to={`/expenses/claims/exports/${batchId}`}
                  >
                    {copy.exportNumber} {number}
                  </Link>
                </span>
              ))}
            </p>
            {canReopen && (
              <Button
                variant="outline"
                disabled={commands.pending}
                onClick={() => setConfirm("reopen")}
              >
                {copy.reopen}
              </Button>
            )}
          </div>
        )}
        {confirm && (
          <ReasonDialog
            title={confirm === "reopen" ? copy.reopenTitle : copy.voidTitle}
            body={confirm === "reopen" ? copy.reopenBody : copy.voidBody}
            action={confirm === "reopen" ? copy.reopen : copy.void}
            copy={copy}
            onClose={() => setConfirm(null)}
            onConfirm={confirmed}
          />
        )}
      </CardContent>
    </Card>
  );
}

function PaymentForm({ client, claim, bookkeeping, copy, commands, onChanged }: SectionProps) {
  const { currency, outstandingCents } = bookkeeping;
  const digits = currencyMinorUnitDigits(currency);
  const [amount, setAmount] = useState(() => formatMinorUnitDecimal(outstandingCents, digits));
  const [paidOn, setPaidOn] = useState("");
  const [reference, setReference] = useState("");
  const [note, setNote] = useState("");
  const [method, setMethod] = useState<PaymentEvidenceMethod | undefined>();

  function record() {
    const evidence = RecordExpenseClaimReimbursementSchema.safeParse({
      version: claim.version,
      amountCents: parseMinorUnitDecimal(amount, digits),
      paidOn,
      reference,
      method,
      note: note.trim() || null,
    });
    if (!evidence.success) {
      commands.fail(copy.errors.payment);
      return;
    }
    void commands.run(async () => {
      onChanged(
        await commands.withKey(["payment", claim.id, evidence.data], (key) =>
          client.recordPayment(claim.id, evidence.data, key)
        )
      );
      return copy.paymentRecorded;
    });
  }

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        record();
      }}
    >
      <fieldset className="grid gap-4 sm:grid-cols-2" disabled={commands.pending}>
        <legend className="sr-only">{copy.recordPayment}</legend>
        <div className="space-y-2">
          <Label htmlFor="payment-amount">
            {copy.paymentAmount} ({currency})
          </Label>
          <Input
            id="payment-amount"
            inputMode="decimal"
            autoComplete="off"
            value={amount}
            onChange={(event) => setAmount(event.target.value)}
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="payment-date">{copy.paidOn}</Label>
          <Input
            id="payment-date"
            type="date"
            value={paidOn}
            onChange={(event) => setPaidOn(event.target.value)}
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="payment-reference">{copy.reference}</Label>
          <Input
            id="payment-reference"
            maxLength={160}
            autoComplete="off"
            aria-describedby="payment-reference-hint"
            value={reference}
            onChange={(event) => setReference(event.target.value)}
          />
          <p id="payment-reference-hint" className="text-sm text-muted-foreground">
            {copy.referenceHint}
          </p>
        </div>
        <div className="space-y-2">
          <Label htmlFor="payment-note">{copy.paymentNote}</Label>
          <Input
            id="payment-note"
            maxLength={500}
            value={note}
            onChange={(event) => setNote(event.target.value)}
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="payment-method">{copy.paymentMethod}</Label>
          <select
            id="payment-method"
            className="flex h-10 w-full rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            value={method ?? ""}
            onChange={(event) => {
              const parsed = PaymentEvidenceMethodSchema.safeParse(event.target.value);
              setMethod(parsed.success ? parsed.data : undefined);
            }}
          >
            <option value="">{copy.paymentMethodUnspecified}</option>
            {PaymentEvidenceMethodSchema.options.map((value) => (
              <option key={value} value={value}>
                {copy.paymentMethods[value]}
              </option>
            ))}
          </select>
        </div>
        <div className="sm:col-span-2">
          <Button type="submit">{copy.recordPayment}</Button>
        </div>
      </fieldset>
    </form>
  );
}

function ReasonDialog({
  title,
  body,
  action,
  copy,
  onClose,
  onConfirm,
}: {
  title: string;
  body: string;
  action: string;
  copy: ClaimsCopy;
  onClose: () => void;
  onConfirm: (reason: string) => void;
}) {
  const [reason, setReason] = useState("");
  const [missing, setMissing] = useState(false);
  return (
    <AlertDialog open onOpenChange={(open) => !open && onClose()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{body}</AlertDialogDescription>
        </AlertDialogHeader>
        <div className="space-y-2">
          <Label htmlFor="claim-reason">{copy.reason}</Label>
          <Textarea
            id="claim-reason"
            maxLength={1000}
            aria-invalid={missing}
            aria-describedby={missing ? "claim-reason-error" : undefined}
            value={reason}
            onChange={(event) => {
              setReason(event.target.value);
              setMissing(false);
            }}
          />
          {missing && (
            <p id="claim-reason-error" role="alert" className="text-sm">
              {copy.errors.reason}
            </p>
          )}
        </div>
        <AlertDialogFooter>
          <AlertDialogCancel>{copy.cancel}</AlertDialogCancel>
          <Button onClick={() => (reason.trim() ? onConfirm(reason.trim()) : setMissing(true))}>
            {action}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
