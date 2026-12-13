import { useEffect, useId, useState } from "react";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@corely/ui";
import type { ShiftRequestShift, SwapOptions } from "@corely/contracts";
import { formatCivilDate } from "./shifts-copy";
import type { ShiftRequestsClient } from "./shift-requests-client";
import { shiftRequestsCopy } from "./shift-requests-copy";
import { ProposalStatus } from "./proposal-status";
import { useShiftProposal } from "./use-shift-proposal";

const describe = (shift: ShiftRequestShift, locale: string) =>
  `${formatCivilDate(shift.date, locale)} · ${shift.startTime}–${shift.endTime} · ${shift.label}`;

/**
 * Proposes handing one of the caller's published shifts to a colleague, optionally taking one of
 * the colleague's shifts in return (SHIFT-04). Colleagues' availability is not shown; the
 * manager's approval rechecks every conflict.
 */
export function SwapRequestDialog({
  client,
  periodId,
  shift,
  locale,
  onClose,
}: {
  client: Pick<ShiftRequestsClient, "swapOptions" | "propose">;
  periodId: string;
  shift: ShiftRequestShift;
  locale: string;
  onClose: () => void;
}) {
  const t = shiftRequestsCopy(locale);
  const ids = useId();
  const [options, setOptions] = useState<SwapOptions>();
  const [failed, setFailed] = useState(false);
  const [staffId, setStaffId] = useState("");
  const [returnShiftId, setReturnShiftId] = useState("");
  const proposal = useShiftProposal(client, t);
  const sending = proposal.status.state === "sending";
  const sent = proposal.status.state === "sent";

  useEffect(() => {
    const controller = new AbortController();
    client
      .swapOptions({ periodId, shiftId: shift.id }, controller.signal)
      .then((result) => !controller.signal.aborted && setOptions(result))
      .catch(() => !controller.signal.aborted && setFailed(true));
    return () => controller.abort();
  }, [client, periodId, shift.id]);

  const colleague = options?.colleagues.find((candidate) => candidate.staffId === staffId);

  function send() {
    if (!options || !colleague) {
      return;
    }
    void proposal.send({
      kind: "SHIFT_SWAP",
      periodId,
      shiftId: shift.id,
      publicationVersion: options.publicationVersion,
      policyDocumentId: null,
      counterpartStaffId: colleague.staffId,
      counterpartShiftId: returnShiftId || null,
    });
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !sending && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t.swapTitle}</DialogTitle>
          <DialogDescription>{t.swapIntro}</DialogDescription>
        </DialogHeader>
        <div className="min-w-0 space-y-3 text-sm">
          <p className="break-words font-medium">{describe(shift, locale)}</p>
          {failed ? (
            <p role="alert">{t.swapFailed}</p>
          ) : !options ? (
            <p className="text-muted-foreground">{t.swapLoading}</p>
          ) : options.colleagues.length === 0 ? (
            <p>{t.swapNoColleagues}</p>
          ) : (
            <>
              <div className="space-y-1">
                <label htmlFor={`${ids}-colleague`} className="font-medium">
                  {t.swapColleague}
                </label>
                <select
                  id={`${ids}-colleague`}
                  className="h-10 w-full min-w-0 rounded-md border bg-background px-2"
                  value={staffId}
                  disabled={sending || sent}
                  onChange={(event) => {
                    setStaffId(event.target.value);
                    setReturnShiftId("");
                  }}
                >
                  <option value="">{t.swapChooseColleague}</option>
                  {options.colleagues.map((candidate) => (
                    <option key={candidate.staffId} value={candidate.staffId}>
                      {candidate.displayName}
                    </option>
                  ))}
                </select>
              </div>
              {colleague && colleague.shifts.length > 0 && (
                <div className="space-y-1">
                  <label htmlFor={`${ids}-return`} className="font-medium">
                    {t.swapReturn}
                  </label>
                  <select
                    id={`${ids}-return`}
                    className="h-10 w-full min-w-0 rounded-md border bg-background px-2"
                    value={returnShiftId}
                    disabled={sending || sent}
                    onChange={(event) => setReturnShiftId(event.target.value)}
                  >
                    <option value="">{t.swapGiveAway}</option>
                    {colleague.shifts.map((candidate) => (
                      <option key={candidate.id} value={candidate.id}>
                        {describe(candidate, locale)}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </>
          )}
          <ProposalStatus status={proposal.status} t={t} />
        </div>
        <DialogFooter className="gap-2">
          <Button variant="outline" disabled={sending} onClick={onClose}>
            {t.cancel}
          </Button>
          {!sent && (
            <Button disabled={!colleague || sending} onClick={send}>
              {t.sendRequest}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
