import { Inject, Injectable } from "@nestjs/common";
import { ForbiddenError, NotFoundError, type UseCaseContext } from "@corely/kernel";
import type { LeadBoardSignals } from "@corely/contracts";
import {
  CrmAudienceService,
  LEAD_BOARD_SIGNALS_PORT,
  type LeadBoardSignalsPort,
} from "../../../crm";
import { MailboxPolicyService } from "./mailbox-policy.service";

@Injectable()
export class LeadBoardSignalsService {
  constructor(
    @Inject(LEAD_BOARD_SIGNALS_PORT) private readonly leads: LeadBoardSignalsPort,
    private readonly policies: MailboxPolicyService,
    private readonly audience: CrmAudienceService
  ) {}

  async read(
    ctx: UseCaseContext,
    canReadActivities: boolean,
    canReadMail: boolean,
    canReadParties: boolean
  ): Promise<LeadBoardSignals> {
    if (!canReadActivities) return { followUps: [], outreach: [], canReadFollowUps: false };
    const followUps = await this.leads.followUps(ctx.tenantId, canReadParties);
    const result: LeadBoardSignals = {
      followUps: followUps.map(({ leadId, dueAt }) => ({
        leadId,
        dueAt: dueAt?.toISOString() ?? null,
      })),
      outreach: [],
      canReadFollowUps: true,
    };
    if (!canReadMail || !ctx.workspaceId) return result;
    const mailboxIds = await this.leads.outreachMailboxIds(
      ctx.tenantId,
      ctx.workspaceId,
      canReadParties
    );
    const allowed = new Map<
      string,
      {
        policy: Awaited<ReturnType<MailboxPolicyService["assert"]>>;
        blockedRecipients: Set<string>;
      }
    >();
    for (const id of mailboxIds) {
      try {
        const policy = await this.policies.assert(ctx, id, "read");
        allowed.set(id, { policy, blockedRecipients: new Set(policy.blockedRecipients) });
      } catch (error) {
        if (!(error instanceof ForbiddenError || error instanceof NotFoundError)) throw error;
      }
    }
    if (!allowed.size) return result;
    const visible = await this.leads.outreach(ctx.tenantId, ctx.workspaceId, canReadParties, [
      ...allowed.keys(),
    ]);
    const replies = new Map(
      visible.filter(({ direction }) => direction === "INBOUND").map((row) => [row.leadId, row])
    );
    const recipients = visible.flatMap(({ confirmedNoReplyRecipient }) =>
      confirmedNoReplyRecipient ? [confirmedNoReplyRecipient] : []
    );
    const parties = visible.flatMap(({ partyId }) => (partyId ? [partyId] : []));
    const [suppressed, bases] = await Promise.all([
      this.audience.suppressedAmong(
        { tenantId: ctx.tenantId, workspaceId: ctx.workspaceId },
        recipients
      ),
      this.audience.basesFor(ctx.tenantId, parties),
    ]);
    // A changed policy can affect which rows were selected and whether a reply was seen.
    for (const [mailboxId, { policy }] of allowed) {
      const current = await this.policies.assert(ctx, mailboxId, "read");
      if (current.version !== policy.version) {
        throw new ForbiddenError("Mailbox access changed");
      }
    }
    result.outreach = visible.flatMap<LeadBoardSignals["outreach"][number]>(
      ({ direction, leadId, at, status, partyId, mailboxId, confirmedNoReplyRecipient }) => {
        const mailbox = allowed.get(mailboxId);
        if (!mailbox) return [];
        const { policy, blockedRecipients } = mailbox;
        if (direction === "INBOUND")
          return [{ leadId, kind: "reply" as const, at: at.toISOString() }];
        if (status !== "SENT" && status !== "DELIVERED") return [];
        const reply = replies.get(leadId);
        const scanCoversOutreach =
          (policy.providerKind === "google_gmail" ||
            policy.providerKind === "microsoft_graph_mail") &&
          (!policy.syncSince || Date.parse(policy.syncSince) <= at.getTime());
        return [
          {
            leadId,
            kind: "contact" as const,
            at: at.toISOString(),
            awaitingReply:
              !!confirmedNoReplyRecipient &&
              scanCoversOutreach &&
              (!reply || reply.at < at) &&
              !suppressed.has(confirmedNoReplyRecipient) &&
              !blockedRecipients.has(confirmedNoReplyRecipient) &&
              (!partyId || bases.get(partyId) !== "NONE"),
          },
        ];
      }
    );
    return result;
  }
}
