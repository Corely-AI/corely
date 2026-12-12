import { useRef, useState } from "react";
import type { OperationalRequest, ShiftRequestDraft } from "@corely/contracts";
import { ShiftRequestNotSubmitted, type ShiftRequestsClient } from "./shift-requests-client";
import { proposalError, type ShiftRequestsCopy } from "./shift-requests-copy";

export type ProposalState =
  | { state: "idle" }
  | { state: "sending" }
  | { state: "sent"; request: OperationalRequest }
  | { state: "failed"; message: string; requestId: string | null };

/**
 * Sends one proposal at a time. The Idempotency-Key is stable per draft, so retrying the same
 * proposal replays the create and only repeats the submit.
 */
export function useShiftProposal(
  client: Pick<ShiftRequestsClient, "propose"> | undefined,
  t: ShiftRequestsCopy
) {
  const [status, setStatus] = useState<ProposalState>({ state: "idle" });
  const keys = useRef(new Map<string, string>());
  const inFlight = useRef(false);

  /** Resolves `true` once the request is submitted for review. */
  async function send(draft: ShiftRequestDraft): Promise<boolean> {
    if (!client || inFlight.current) {
      return false;
    }
    inFlight.current = true;
    const fingerprint = JSON.stringify(draft);
    const key = keys.current.get(fingerprint) ?? crypto.randomUUID();
    keys.current.set(fingerprint, key);
    setStatus({ state: "sending" });
    try {
      setStatus({ state: "sent", request: await client.propose(draft, key) });
      return true;
    } catch (failure) {
      setStatus({
        state: "failed",
        message: proposalError(t, failure),
        requestId: failure instanceof ShiftRequestNotSubmitted ? failure.requestId : null,
      });
      return false;
    } finally {
      inFlight.current = false;
    }
  }

  return { status, send, reset: () => setStatus({ state: "idle" }) };
}

/**
 * Claim progress of the caller. Owned above the date-range view so paging away and back (or a
 * reload) keeps sent claims, errors and the Idempotency-Key of a claim that can be retried.
 */
export function useShiftClaims(
  client: Pick<ShiftRequestsClient, "propose"> | undefined,
  t: ShiftRequestsCopy
) {
  const [selected, setSelected] = useState<string>();
  const [claimed, setClaimed] = useState<ReadonlySet<string>>(new Set());
  const proposal = useShiftProposal(client, t);
  const markClaimed = (shiftId: string) => setClaimed((current) => new Set(current).add(shiftId));
  return { selected, setSelected, claimed, markClaimed, proposal };
}
