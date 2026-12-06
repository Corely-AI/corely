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
  client: Pick<ShiftRequestsClient, "propose">,
  t: ShiftRequestsCopy
) {
  const [status, setStatus] = useState<ProposalState>({ state: "idle" });
  const keys = useRef(new Map<string, string>());
  const inFlight = useRef(false);

  /** Resolves `true` once the request is submitted for review. */
  async function send(draft: ShiftRequestDraft): Promise<boolean> {
    if (inFlight.current) {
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
