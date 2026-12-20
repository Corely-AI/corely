import { useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
  ApplyOperationalRequestSchema,
  DecideOperationalRequestSchema,
  isShiftRequestKind,
  type OperationalRequest,
  type OperationalRequestDecision,
} from "@corely/contracts";
import {
  Alert,
  AlertDescription,
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
  Card,
  CardContent,
  Input,
  Label,
  Textarea,
} from "@corely/ui";
import { formatDate, type RequestsCopy } from "./requests-copy";

type ReviewConfirmation =
  | { kind: "decision"; decision: OperationalRequestDecision; cashDraftId?: string }
  | { kind: "apply" };

export function RequestReview({
  request,
  copy,
  locale,
  pending,
  cashDuplicate = false,
  decide,
  apply,
}: {
  request: OperationalRequest;
  copy: RequestsCopy;
  locale: string;
  pending: boolean;
  cashDuplicate?: boolean;
  decide: (
    decision: OperationalRequestDecision,
    note: string | null,
    cashDraftId?: string,
    allowPossibleDuplicate?: boolean
  ) => void;
  /** `null` for shift claims and swaps, which Shifts applies without a time zone. */
  apply: (timezone: string | null) => void;
}) {
  const [note, setNote] = useState("");
  const [timezone, setTimezone] = useState("");
  const [invalid, setInvalid] = useState("");
  const [confirm, setConfirm] = useState<ReviewConfirmation | null>(null);
  const [acknowledged, setAcknowledged] = useState(false);
  const application = request.application;
  const opener = useRef<HTMLButtonElement | null>(null);
  const reviewSection = useRef<HTMLDivElement>(null);
  const shiftKind = isShiftRequestKind(request.kind);
  const cashKind = request.kind === "CASH_BOOKKEEPING";
  const cash = request.cashBookkeeping;
  const confirmDuplicate =
    cashDuplicate && confirm?.kind === "decision" && Boolean(confirm.cashDraftId);

  function review(decision: OperationalRequestDecision, trigger: HTMLButtonElement) {
    const input = DecideOperationalRequestSchema.safeParse({
      version: request.version,
      decision,
      note: note.trim() || null,
    });
    if (!input.success) {
      setInvalid(copy.decisionNoteRequired);
      return;
    }
    setInvalid("");
    setAcknowledged(false);
    opener.current = trigger;
    setConfirm({
      kind: "decision",
      decision,
      cashDraftId: decision === "APPROVE" ? cash?.draftId : undefined,
    });
  }

  function chooseApplication(trigger: HTMLButtonElement) {
    if (shiftKind) {
      opener.current = trigger;
      setConfirm({ kind: "apply" });
      return;
    }
    const input = ApplyOperationalRequestSchema.safeParse({
      version: request.version,
      timezone: timezone.trim(),
    });
    if (!input.success) {
      setInvalid(copy.timezoneInvalid);
      return;
    }
    setInvalid("");
    opener.current = trigger;
    setConfirm({ kind: "apply" });
  }

  const labels = {
    SUBMIT: copy.reviewSubmitted,
    APPROVE: copy.approved,
    REJECT: copy.rejected,
    RETURN: copy.returned,
  };
  const confirmLabel =
    confirm?.kind === "apply"
      ? shiftKind
        ? copy.retryShiftApplication
        : copy.applyAbsence
      : confirm &&
        { APPROVE: copy.approve, REJECT: copy.reject, RETURN: copy.returnForInformation }[
          confirm.decision
        ];
  const confirmText =
    confirm?.kind === "apply"
      ? shiftKind
        ? copy.applyShiftConfirm
        : copy.applyConfirm
      : confirm &&
        {
          APPROVE: cashKind
            ? copy.approveCashConfirm
            : shiftKind
              ? copy.approveShiftConfirm
              : copy.approveConfirm,
          REJECT: copy.rejectConfirm,
          RETURN: copy.returnConfirm,
        }[confirm.decision];
  return (
    <div className="space-y-4" ref={reviewSection} tabIndex={-1}>
      {cash && (
        <Card>
          <CardContent className="space-y-3 p-4 sm:p-6">
            <h2 className="text-lg font-semibold">
              {cash.journalEntryId ? copy.cashBookkeeping : copy.cashDraft}
            </h2>
            <p className="break-words">{cash.description}</p>
            <dl className="grid gap-3 text-sm sm:grid-cols-2">
              <div>
                <dt className="text-muted-foreground">{copy.cashRegister}</dt>
                <dd>{cash.registerName}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">
                  {cash.movementType === "SALE_CASH" ? copy.cashSale : copy.cashExpense}
                </dt>
                <dd>
                  {new Intl.NumberFormat(locale, { style: "currency", currency: "EUR" }).format(
                    cash.amountCents / 100
                  )}
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">{copy.cashLedgerAccount}</dt>
                <dd>{cash.counterAccountLabel}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">{copy.cashTax}</dt>
                <dd>
                  {cash.movementType === "SALE_CASH" ? copy.cashSaleTax : copy.cashNoTaxSplit}
                </dd>
              </div>
            </dl>
            {cash.journalEntryId && (
              <Link
                className="text-sm underline"
                to={`/accounting/journal-entries/${encodeURIComponent(cash.journalEntryId)}`}
              >
                {copy.cashJournalLink}
              </Link>
            )}
          </CardContent>
        </Card>
      )}
      {(request.review.length > 0 || application) && (
        <Card>
          <CardContent className="space-y-4 p-4 sm:p-6">
            <h2 className="text-lg font-semibold">{copy.reviewHistory}</h2>
            {request.review.length > 0 && (
              <ol className="divide-y divide-border">
                {request.review.map((entry) => (
                  <li key={entry.version} className="space-y-1 py-3">
                    <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                      <strong className="text-sm">{labels[entry.action]}</strong>
                      <time dateTime={entry.at} className="text-sm text-muted-foreground">
                        {formatDate(entry.at, locale)}
                      </time>
                    </div>
                    {entry.note && (
                      <p className="break-words whitespace-pre-wrap text-sm">{entry.note}</p>
                    )}
                  </li>
                ))}
              </ol>
            )}
            {application?.status === "PENDING" && <p role="status">{copy.pendingApplication}</p>}
            {application?.status === "FAILED" && (
              <Alert className="border-destructive/70 text-foreground" role="alert">
                <AlertDescription>
                  {application.failure === "REJECTED_BY_PEOPLE"
                    ? copy.applicationRejected
                    : application.failure === "REJECTED_BY_SHIFTS"
                      ? copy.shiftApplicationRejected
                      : copy.applicationUnavailable}
                  {application.failure === "REJECTED_BY_SHIFTS" && application.shiftsReason && (
                    <span className="mt-1 block">
                      {copy[`shiftReason${application.shiftsReason}`]}
                    </span>
                  )}
                </AlertDescription>
              </Alert>
            )}
            {application?.status === "APPLIED" && (
              <p role="status">
                {cashKind ? copy.cashRecorded : shiftKind ? copy.shiftApplied : copy.applied}{" "}
                <time className="ml-2 text-sm text-muted-foreground" dateTime={application.at}>
                  {formatDate(application.at, locale)}
                </time>
              </p>
            )}
          </CardContent>
        </Card>
      )}
      {(request.actions?.canDecide || request.actions?.canApply) && (
        <Card>
          <CardContent className="space-y-4 p-4 sm:p-6">
            {request.actions.canDecide ? (
              <>
                <h2 className="text-lg font-semibold">{copy.decisionTitle}</h2>
                {cashDuplicate && <p role="alert">{copy.cashDuplicateWarning}</p>}
                {cashKind && !cash && <p role="status">{copy.cashDraftMissing}</p>}
                <div className="space-y-2">
                  <Label htmlFor="reviewer-note">{copy.reviewerNote}</Label>
                  <Textarea
                    id="reviewer-note"
                    rows={3}
                    maxLength={500}
                    value={note}
                    onChange={(event) => setNote(event.target.value)}
                    readOnly={pending}
                  />
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button
                    disabled={pending || (cashKind && !cash)}
                    onClick={(event) => review("APPROVE", event.currentTarget)}
                  >
                    {copy.approve}
                  </Button>
                  <Button
                    disabled={pending}
                    variant="outline"
                    onClick={(event) => review("RETURN", event.currentTarget)}
                  >
                    {copy.returnForInformation}
                  </Button>
                  <Button
                    disabled={pending}
                    variant="outline"
                    onClick={(event) => review("REJECT", event.currentTarget)}
                  >
                    {copy.reject}
                  </Button>
                </div>
              </>
            ) : shiftKind ? (
              <Button
                disabled={pending}
                onClick={(event) => chooseApplication(event.currentTarget)}
              >
                {copy.retryShiftApplication}
              </Button>
            ) : (
              <div className="max-w-sm space-y-2">
                <Label htmlFor="absence-timezone">{copy.timezone}</Label>
                <Input
                  id="absence-timezone"
                  type="text"
                  placeholder="Europe/Berlin"
                  value={timezone}
                  onChange={(event) => setTimezone(event.target.value)}
                  readOnly={pending}
                />
                <Button
                  disabled={pending}
                  onClick={(event) => chooseApplication(event.currentTarget)}
                >
                  {application?.status === "FAILED" ? copy.retryApplication : copy.applyAbsence}
                </Button>
              </div>
            )}
            {invalid && (
              <p role="alert" className="text-sm">
                {invalid}
              </p>
            )}
          </CardContent>
        </Card>
      )}
      <AlertDialog
        open={Boolean(confirm)}
        onOpenChange={(open) => {
          if (!open) {
            setConfirm(null);
          }
        }}
      >
        <AlertDialogContent
          className="max-h-[calc(100dvh_-_2rem)] w-[calc(100%_-_2rem)] overflow-y-auto sm:w-full"
          onCloseAutoFocus={(event) => {
            const trigger = opener.current;
            opener.current = null;
            event.preventDefault();
            if (trigger?.isConnected && !trigger.disabled) {
              trigger.focus();
            } else {
              reviewSection.current?.focus();
            }
          }}
        >
          <AlertDialogHeader>
            <AlertDialogTitle>{confirmLabel}</AlertDialogTitle>
            <AlertDialogDescription>{confirmText}</AlertDialogDescription>
          </AlertDialogHeader>
          {confirmDuplicate && (
            <label className="flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                checked={acknowledged}
                onChange={(event) => setAcknowledged(event.target.checked)}
              />
              {copy.cashDuplicateAcknowledge}
            </label>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel>{copy.cancel}</AlertDialogCancel>
            <AlertDialogAction
              disabled={confirmDuplicate && !acknowledged}
              onClick={() => {
                if (!confirm) {
                  return;
                }
                if (confirm.kind === "apply") {
                  apply(shiftKind ? null : timezone.trim());
                } else if (confirm.cashDraftId) {
                  decide(
                    confirm.decision,
                    note.trim() || null,
                    confirm.cashDraftId,
                    confirmDuplicate && acknowledged ? true : undefined
                  );
                } else {
                  decide(confirm.decision, note.trim() || null);
                }
              }}
            >
              {confirmLabel}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
