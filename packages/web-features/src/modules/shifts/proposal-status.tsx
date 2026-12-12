import type { ShiftRequestsCopy } from "./shift-requests-copy";
import type { ProposalState } from "./use-shift-proposal";

const requestHref = (id: string) => `/requests/${encodeURIComponent(id)}`;

/** Outcome of a claim or swap proposal, with a link to the request when one exists. */
export function ProposalStatus({ status, t }: { status: ProposalState; t: ShiftRequestsCopy }) {
  if (status.state === "sent") {
    return (
      <p role="status" className="break-words text-sm">
        {t.sent}{" "}
        <a className="font-medium underline" href={requestHref(status.request.id)}>
          {t.openRequest}
        </a>
      </p>
    );
  }
  if (status.state === "failed") {
    return (
      <p role="alert" className="break-words text-sm text-destructive">
        {status.message}{" "}
        {status.requestId && (
          <a className="font-medium underline" href={requestHref(status.requestId)}>
            {t.openRequest}
          </a>
        )}
      </p>
    );
  }
  return null;
}
