import { useEffect, useState } from "react";
import { Button } from "@corely/ui";
import type { ClaimableShift, ClaimableShiftList } from "@corely/contracts";
import { formatCivilDate } from "./shifts-copy";
import type { ShiftRequestsClient } from "./shift-requests-client";
import { fill } from "./shifts-publication-copy";
import { shiftRequestsCopy, warningText } from "./shift-requests-copy";
import { ProposalStatus } from "./proposal-status";
import { useShiftProposal } from "./use-shift-proposal";

/**
 * Published open shifts the caller may claim (SHIFT-04). A claim is a Request that a manager
 * reviews; nothing changes on the roster until it is approved and published.
 */
export function OpenShiftsSection({
  client,
  from,
  to,
  locale,
}: {
  client: Pick<ShiftRequestsClient, "openShifts" | "propose">;
  from: string;
  to: string;
  locale: string;
}) {
  const t = shiftRequestsCopy(locale);
  const [loadedList, setList] = useState<ClaimableShiftList>();
  const [failed, setFailed] = useState(false);
  const [selected, setSelected] = useState<string>();
  const [claimed, setClaimed] = useState<ReadonlySet<string>>(new Set());
  const proposal = useShiftProposal(client, t);

  useEffect(() => {
    const controller = new AbortController();
    setList(undefined);
    setSelected(undefined);
    setFailed(false);
    client
      .openShifts({ from, to }, controller.signal)
      .then((result) => !controller.signal.aborted && setList(result))
      .catch(() => {
        if (!controller.signal.aborted) {
          setList(undefined);
          setFailed(true);
        }
      });
    return () => controller.abort();
  }, [client, from, to]);

  async function claim(item: ClaimableShift) {
    const sent = await proposal.send({
      kind: "SHIFT_CLAIM",
      periodId: item.periodId,
      shiftId: item.shift.id,
      publicationVersion: item.publicationVersion,
      policyDocumentId: null,
    });
    if (sent) {
      setClaimed((current) => new Set(current).add(item.shift.id));
    }
  }

  const list = loadedList?.from === from && loadedList.to === to ? loadedList : undefined;
  if (list && !list.linked) {
    return null;
  }
  return (
    <section aria-labelledby="open-shifts-title" className="space-y-2">
      <h2 id="open-shifts-title" className="text-sm font-semibold">
        {t.openTitle}
      </h2>
      <p className="text-xs text-muted-foreground">{t.openIntro}</p>
      {failed ? (
        <p role="alert" className="rounded-md border p-3 text-sm">
          {t.openFailed}
        </p>
      ) : !list ? (
        <p className="text-sm text-muted-foreground">{t.openLoading}</p>
      ) : list.items.length === 0 ? (
        <p className="rounded-md border p-3 text-sm text-muted-foreground">{t.openEmpty}</p>
      ) : (
        <ul className="space-y-2">
          {list.items.map((item) => {
            const active = selected === item.shift.id;
            return (
              <li key={item.shift.id} className="space-y-2 rounded-md border p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="min-w-0 text-base font-medium">
                    {formatCivilDate(item.shift.date, locale)} · {item.shift.startTime}–
                    {item.shift.endTime}
                  </p>
                  {!active && !claimed.has(item.shift.id) && (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={proposal.status.state === "sending"}
                      onClick={() => {
                        proposal.reset();
                        setSelected(item.shift.id);
                      }}
                    >
                      {t.claim}
                    </Button>
                  )}
                </div>
                <p className="break-words text-sm">{item.shift.label}</p>
                <p className="text-xs text-muted-foreground">
                  {item.periodName} · {item.timezone}
                </p>
                {item.warnings.length > 0 && (
                  <p className="text-xs">
                    {fill(t.warnings, { warnings: warningText(t, item.warnings) })}
                  </p>
                )}
                {active && proposal.status.state !== "sent" && (
                  <div className="space-y-2 rounded-md bg-muted/50 p-2">
                    <p className="text-sm">{t.claimConfirm}</p>
                    <div className="flex flex-wrap gap-2">
                      <Button
                        size="sm"
                        disabled={proposal.status.state === "sending"}
                        onClick={() => void claim(item)}
                      >
                        {t.sendRequest}
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={proposal.status.state === "sending"}
                        onClick={() => setSelected(undefined)}
                      >
                        {t.cancel}
                      </Button>
                    </div>
                  </div>
                )}
                {active && <ProposalStatus status={proposal.status} t={t} />}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
