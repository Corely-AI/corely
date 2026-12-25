import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import type { LeadDto } from "@corely/contracts";
import { crmIdentitiesApi } from "@corely/web-shared/lib/crm-identities-api";
import { useCrmSearchScope } from "../hooks/use-crm-favorites";
import { CrmBoardEmail } from "./crm-board-email";
import { ImportError } from "./crm-import-ui";
import { restoreLeadActionFocus } from "./lead-board";

export function LeadBoardEmail({ lead, onClose }: { lead: LeadDto; onClose: () => void }) {
  const { t } = useTranslation();
  const { key } = useCrmSearchScope();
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
  return (
    <CrmBoardEmail
      target={{ type: "lead", id: lead.id }}
      title={
        lead.title ||
        lead.companyName ||
        [lead.firstName, lead.lastName].filter(Boolean).join(" ") ||
        t("ui.crm-leadcard.unnamed-lead")
      }
      recipient={recipient}
      recipientPartyId={recipientPartyId}
      loadingRecipient={!!lead.personId && person.isPending}
      recipientError={
        person.isError ? (
          <ImportError error={person.error} retry={() => void person.refetch()} />
        ) : undefined
      }
      onClose={onClose}
      restoreFocus={() => restoreLeadActionFocus(lead.id, "email")}
    />
  );
}
