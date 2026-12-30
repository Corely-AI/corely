import {
  SpendSafetyPanel,
  useSpendSafety,
} from "@corely/web-shared/shared/components/spend-safety-panel";
import { useState } from "react";
import type { DecideExpenseClaim, ExpenseClaim } from "@corely/contracts";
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
  CardHeader,
  CardTitle,
  Checkbox,
  Label,
  Textarea,
} from "@corely/ui";
import type { ClaimsCopy } from "./claims-copy";
import { exceptionLabel } from "./claims-shared";
import type { ClaimsClient } from "./expense-claims-api";
import type { ClaimCommands } from "./use-claims";

type Decision = DecideExpenseClaim["decision"];

/** Who the claim waits for, or what the reviewer decided and why. */
export function ClaimOutcome({ claim, copy }: { claim: ExpenseClaim; copy: ClaimsCopy }) {
  const { status, reviewer, isOwn } = claim;
  if (status === "SUBMITTED") {
    if (!isOwn) {
      return null;
    }
    return reviewer?.available ? (
      <p className="text-sm text-muted-foreground">
        {reviewer.name ? `${copy.waitingFor} ${reviewer.name}.` : copy.waitingForReviewer}
      </p>
    ) : (
      <Alert variant="destructive">
        <AlertDescription className="text-foreground">{copy.reviewerUnavailable}</AlertDescription>
      </Alert>
    );
  }
  if (status !== "RETURNED" && status !== "APPROVED" && status !== "REJECTED") {
    return null;
  }
  const decision = claim.history.at(-1);
  const unpaid = claim.bookkeeping?.reimbursementState === "OPEN" || !claim.bookkeeping;
  const hint = {
    RETURNED: isOwn ? copy.returnedHint : "",
    APPROVED: unpaid ? copy.approvedHint : "",
    REJECTED: isOwn ? copy.rejectedHint : "",
  }[status];
  return (
    <Alert>
      <AlertDescription className="space-y-1">
        <p className="font-medium">
          {copy.statuses[status]}
          {decision?.actorName && ` · ${decision.actorName}`}
        </p>
        {decision?.note && <p className="whitespace-pre-wrap break-words">{decision.note}</p>}
        {hint && <p className="text-muted-foreground">{hint}</p>}
      </AlertDescription>
    </Alert>
  );
}

/** The assigned reviewer decides on the submission shown on the page. */
export function ClaimDecision({
  client,
  claim,
  copy,
  locale,
  commands,
  onChanged,
  workspaceId,
}: {
  client: ClaimsClient;
  workspaceId: string;
  claim: ExpenseClaim;
  copy: ClaimsCopy;
  locale: string;
  commands: ClaimCommands;
  onChanged: (claim: ExpenseClaim) => void;
}) {
  const [note, setNote] = useState("");
  const [accepted, setAccepted] = useState<DecideExpenseClaim["acceptedExceptions"]>([]);
  const [confirm, setConfirm] = useState<"APPROVE" | "REJECT" | null>(null);
  const spendSafety = useSpendSafety(
    `/expense-claims/${encodeURIComponent(claim.id)}`,
    workspaceId,
    String(claim.version)
  );
  const held = spendSafety.query.data?.status === "HELD";
  const submission = claim.submissions.at(-1);
  if (!submission) {
    return null;
  }
  const { exceptions, facts } = submission;

  const decide = (decision: Decision) =>
    void commands.run(async () => {
      const input: DecideExpenseClaim = {
        version: claim.version,
        decision,
        note: note.trim() || null,
        acceptedExceptions: decision === "APPROVE" ? accepted : [],
      };
      try {
        onChanged(
          await commands.withKey(["decide", claim.id, input], (key) =>
            client.decide(claim.id, input, key)
          )
        );
      } finally {
        void spendSafety.query.refetch();
      }
      return { APPROVE: copy.approved, RETURN: copy.returned, REJECT: copy.rejected }[decision];
    });

  function choose(decision: Decision) {
    if (decision === "APPROVE" && exceptions.some(({ code }) => !accepted.includes(code))) {
      commands.fail(copy.errors.exceptions);
    } else if (decision !== "APPROVE" && !note.trim()) {
      commands.fail(copy.errors.note);
    } else if (decision === "RETURN") {
      decide(decision);
    } else {
      commands.reset();
      setConfirm(decision);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{copy.decision}</CardTitle>
        <p className="text-sm text-muted-foreground">{copy.decisionHint}</p>
      </CardHeader>
      <CardContent className="space-y-4">
        <SpendSafetyPanel {...spendSafety} />
        <fieldset className="space-y-5" disabled={commands.pending}>
          <legend className="sr-only">{copy.decision}</legend>
          {exceptions.length > 0 && (
            <ul className="divide-y divide-border rounded-md border border-border">
              {exceptions.map((exception) => (
                <li key={exception.code} className="space-y-2 p-3">
                  <p className="text-sm font-medium">
                    {exceptionLabel(exception, facts, copy, locale)}
                  </p>
                  <p className="whitespace-pre-wrap break-words text-sm">{exception.reason}</p>
                  <div className="flex items-center gap-2">
                    <Checkbox
                      id={`accept-${exception.code}`}
                      checked={accepted.includes(exception.code)}
                      onCheckedChange={(checked) =>
                        setAccepted((current) => [
                          ...current.filter((code) => code !== exception.code),
                          ...(checked === true ? [exception.code] : []),
                        ])
                      }
                    />
                    <Label htmlFor={`accept-${exception.code}`}>
                      {copy.acceptException}
                      <span className="sr-only">: {copy.exceptionCodes[exception.code]}</span>
                    </Label>
                  </div>
                </li>
              ))}
            </ul>
          )}
          <div className="space-y-2">
            <Label htmlFor="claim-note">{copy.note}</Label>
            <Textarea
              id="claim-note"
              maxLength={1000}
              aria-describedby="claim-note-hint"
              value={note}
              onChange={(event) => setNote(event.target.value)}
            />
            <p id="claim-note-hint" className="text-sm text-muted-foreground">
              {copy.noteHint}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="button" disabled={held} onClick={() => choose("APPROVE")}>
              {copy.approve}
            </Button>
            <Button type="button" variant="outline" onClick={() => choose("RETURN")}>
              {copy.return}
            </Button>
            <Button type="button" variant="outline" onClick={() => choose("REJECT")}>
              {copy.reject}
            </Button>
          </div>
        </fieldset>
        <AlertDialog open={confirm !== null} onOpenChange={(open) => !open && setConfirm(null)}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>
                {confirm === "REJECT" ? copy.rejectTitle : copy.approveTitle}
              </AlertDialogTitle>
              <AlertDialogDescription>
                {confirm === "REJECT" ? copy.rejectBody : copy.approveBody}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>{copy.cancel}</AlertDialogCancel>
              <AlertDialogAction onClick={() => confirm && decide(confirm)}>
                {confirm === "REJECT" ? copy.reject : copy.approve}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </CardContent>
    </Card>
  );
}
