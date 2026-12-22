import { useEffect, useId, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  Label,
  LoadingSkeleton,
} from "@corely/ui";
import type { LeadDto } from "@corely/contracts";
import { crmIdentitiesApi } from "@corely/web-shared/lib/crm-identities-api";
import { crmMailApi } from "@corely/web-shared/lib/crm-mail-api";
import { useCrmSearchScope } from "../hooks/use-crm-favorites";
import { CrmMailComposer } from "./crm-mail-composer";
import { ImportError } from "./crm-import-ui";
import { restoreLeadActionFocus } from "./lead-board";

export function LeadBoardEmail({ lead, onClose }: { lead: LeadDto; onClose: () => void }) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const { key } = useCrmSearchScope();
  const mailboxField = useId();
  const [selected, setSelected] = useState("");
  const [busy, setBusy] = useState(false);
  const [hasDraft, setHasDraft] = useState(false);
  const [needsRecovery, setNeedsRecovery] = useState(false);
  const boxes = useQuery({
    queryKey: key("mailboxes", "accessible"),
    queryFn: ({ signal }) => crmMailApi.list(false, signal),
    meta: { persist: false },
  });
  const person = useQuery({
    queryKey: key("lead-email-recipient", lead.personId),
    queryFn: () => crmIdentitiesApi.get(lead.personId ?? ""),
    enabled: !!lead.personId,
    meta: { persist: false },
    retry: false,
  });
  const recipient = lead.email || person.data?.email || undefined;
  const recipientPartyId =
    recipient && recipient.toLowerCase() === person.data?.email?.toLowerCase()
      ? (lead.personId ?? undefined)
      : undefined;
  const available = boxes.data?.items.filter((box) => box.canSend) ?? [];
  const defaultMailboxId = available[0]?.id;
  useEffect(() => {
    if (!busy && !hasDraft && !needsRecovery && !available.some(({ id }) => id === selected)) {
      setSelected(defaultMailboxId ?? "");
    }
  }, [available, busy, defaultMailboxId, hasDraft, needsRecovery, selected]);
  const mailbox = available.find(({ id }) => id === selected);
  const keepComposer = !!selected && (!!mailbox || busy || hasDraft || needsRecovery);
  const canClose = !busy && !needsRecovery;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && canClose) onClose();
      }}
    >
      <DialogContent
        closeLabel={t("common.close")}
        className="max-h-[90dvh] overflow-y-auto sm:max-w-xl"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          restoreLeadActionFocus(lead.id, "email");
        }}
      >
        <DialogHeader>
          <DialogTitle>{t("crm.mail.compose")}</DialogTitle>
          <DialogDescription>
            {lead.title ||
              lead.companyName ||
              [lead.firstName, lead.lastName].filter(Boolean).join(" ") ||
              t("ui.crm-leadcard.unnamed-lead")}
          </DialogDescription>
        </DialogHeader>
        {boxes.isError && <ImportError error={boxes.error} retry={() => void boxes.refetch()} />}
        {person.isError && <ImportError error={person.error} retry={() => void person.refetch()} />}
        {needsRecovery && <p role="status">{t("ui.crm-lead-board.mailRecovery")}</p>}
        {!keepComposer && (boxes.isPending || (lead.personId && person.isPending)) ? (
          <LoadingSkeleton variant="detail" label={t("common.loading")} />
        ) : !keepComposer ? (
          !boxes.isError && <p role="status">{t("crm.mail.emptyHelp")}</p>
        ) : (
          <>
            {!mailbox && (
              <div role="status" className="space-y-2">
                <p>{t("ui.crm-lead-board.mailboxUnavailable")}</p>
                <Button type="button" variant="outline" onClick={() => void boxes.refetch()}>
                  {t("common.retry")}
                </Button>
              </div>
            )}
            {mailbox && available.length > 1 && (
              <div className="space-y-2">
                <Label htmlFor={mailboxField}>{t("crm.mail.mailbox")}</Label>
                <select
                  id={mailboxField}
                  disabled={busy || hasDraft || needsRecovery}
                  aria-describedby={hasDraft ? mailboxField + "-hint" : undefined}
                  value={mailbox.id}
                  onChange={(event) => setSelected(event.target.value)}
                  className="block min-h-10 w-full rounded-md border border-input bg-background px-2"
                >
                  {available.map((box) => (
                    <option key={box.id} value={box.id}>
                      {box.address}
                    </option>
                  ))}
                </select>
                {hasDraft && (
                  <p id={mailboxField + "-hint"} className="text-sm text-muted-foreground">
                    {t("ui.crm-lead-board.mailboxDraftLocked")}
                  </p>
                )}
              </div>
            )}
            <CrmMailComposer
              key={selected}
              mailboxId={selected}
              mailboxUnavailable={!mailbox}
              onRecoveryChange={setNeedsRecovery}
              target={{ type: "lead", id: lead.id }}
              recipient={recipient}
              recipientPartyId={recipientPartyId}
              onBusyChange={setBusy}
              onDraftChange={setHasDraft}
              onRecorded={() => void client.invalidateQueries()}
            />
          </>
        )}
        <Button type="button" variant="outline" disabled={!canClose} onClick={onClose}>
          {t("common.close")}
        </Button>
      </DialogContent>
    </Dialog>
  );
}
