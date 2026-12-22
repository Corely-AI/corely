export const LEAD_BOARD_SIGNALS_PORT = Symbol("crm.lead-board-signals");

export type LeadBoardActivity = {
  leadId: string;
  direction: "INBOUND" | "OUTBOUND";
  mailboxId: string;
  at: Date;
  status: string | null;
  partyId: string | null;
  confirmedNoReplyRecipient: string | null;
};

export interface LeadBoardSignalsPort {
  followUps(
    tenantId: string,
    canReadParties: boolean
  ): Promise<{ leadId: string; dueAt: Date | null }[]>;
  outreachMailboxIds(
    tenantId: string,
    workspaceId: string,
    canReadParties: boolean
  ): Promise<string[]>;
  outreach(
    tenantId: string,
    workspaceId: string,
    canReadParties: boolean,
    mailboxIds: string[]
  ): Promise<LeadBoardActivity[]>;
}
