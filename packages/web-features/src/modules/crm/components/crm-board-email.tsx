import { useEffect, useId, useState, type ReactNode } from "react";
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
import type { CrmMailRecordTarget } from "@corely/contracts";
import { crmMailApi } from "@corely/web-shared/lib/crm-mail-api";
import { useCrmSearchScope } from "../hooks/use-crm-favorites";
import { CrmMailComposer } from "./crm-mail-composer";
import { ImportError } from "./crm-import-ui";

export function CrmBoardEmail({
  target,
  title,
  recipient,
  recipientPartyId,
  requireRecipientParty,
  loadingRecipient,
  recipientError,
  onClose,
  restoreFocus,
}: {
  target: CrmMailRecordTarget;
  title: string;
  recipient?: string;
  recipientPartyId?: string;
  requireRecipientParty?: boolean;
  loadingRecipient?: boolean;
  recipientError?: ReactNode;
  onClose: () => void;
  restoreFocus: () => void;
}) {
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
          restoreFocus();
        }}
      >
        <DialogHeader>
          <DialogTitle>{t("crm.mail.compose")}</DialogTitle>
          <DialogDescription>{title}</DialogDescription>
        </DialogHeader>
        {boxes.isError && <ImportError error={boxes.error} retry={() => void boxes.refetch()} />}
        {recipientError}
        {needsRecovery && <p role="status">{t("ui.crm-lead-board.mailRecovery")}</p>}
        {(requireRecipientParty && loadingRecipient) ||
        (!keepComposer && (boxes.isPending || loadingRecipient)) ? (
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
              target={target}
              requireRecipientParty={requireRecipientParty}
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
