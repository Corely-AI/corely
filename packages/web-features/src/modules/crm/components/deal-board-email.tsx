import { useQuery } from "@tanstack/react-query";
import type { DealDto } from "@corely/contracts";
import { crmIdentitiesApi } from "@corely/web-shared/lib/crm-identities-api";
import { useCrmSearchScope } from "../hooks/use-crm-favorites";
import { CrmBoardEmail } from "./crm-board-email";
import { ImportError } from "./crm-import-ui";

export function DealBoardEmail({
  deal,
  onClose,
  restoreFocus,
}: {
  deal: DealDto;
  onClose: () => void;
  restoreFocus: () => void;
}) {
  const { key } = useCrmSearchScope();
  const party = useQuery({
    queryKey: key("deal-outreach-customer", deal.partyId),
    queryFn: () => crmIdentitiesApi.get(deal.partyId),
    meta: { persist: false },
    retry: false,
  });
  const directContact =
    !party.isError && party.data?.kind === "INDIVIDUAL" && party.data.email && !deal.companyId;
  return (
    <CrmBoardEmail
      target={{ type: "deal", id: deal.id }}
      title={deal.title}
      recipientPartyId={directContact ? deal.partyId : undefined}
      recipient={directContact ? (party.data?.email ?? undefined) : undefined}
      requireRecipientParty={!directContact}
      loadingRecipient={party.isPending}
      recipientError={
        party.isError ? (
          <ImportError error={party.error} retry={() => void party.refetch()} />
        ) : undefined
      }
      onClose={onClose}
      restoreFocus={restoreFocus}
    />
  );
}
