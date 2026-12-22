import { useId, useState } from "react";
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

export function LeadBoardEmail({ lead, onClose }: { lead: LeadDto; onClose: () => void }) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const { key } = useCrmSearchScope();
  const mailboxField = useId();
  const [selected, setSelected] = useState("");
  const [busy, setBusy] = useState(false);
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
  const mailbox = available.find(({ id }) => id === selected) ?? available[0];
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <DialogContent
        closeLabel={t("common.close")}
        className="max-h-[90dvh] overflow-y-auto sm:max-w-xl"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          const card = document.getElementById("crm-lead-actions-" + lead.id);
          const target =
            card?.querySelector<HTMLButtonElement>("[data-lead-email]") ??
            document.querySelector<HTMLElement>('[data-testid="crm-leads-header"]');
          target?.focus({ preventScroll: true });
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
        {boxes.isPending || (lead.personId && person.isPending) ? (
          <LoadingSkeleton variant="detail" label={t("common.loading")} />
        ) : boxes.isError ? (
          <ImportError error={boxes.error} retry={() => void boxes.refetch()} />
        ) : !mailbox ? (
          <p role="status">{t("crm.mail.emptyHelp")}</p>
        ) : (
          <>
            {available.length > 1 && (
              <div className="space-y-2">
                <Label htmlFor={mailboxField}>{t("crm.mail.mailbox")}</Label>
                <select
                  id={mailboxField}
                  disabled={busy}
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
              </div>
            )}
            <CrmMailComposer
              key={mailbox.id}
              mailboxId={mailbox.id}
              target={{ type: "lead", id: lead.id }}
              recipient={recipient}
              recipientPartyId={recipientPartyId}
              onBusyChange={setBusy}
              onRecorded={() => void client.invalidateQueries()}
            />
          </>
        )}
        <Button type="button" variant="outline" disabled={busy} onClick={onClose}>
          {t("common.close")}
        </Button>
      </DialogContent>
    </Dialog>
  );
}
