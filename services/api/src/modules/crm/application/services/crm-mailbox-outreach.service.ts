import { stableDigest } from "../../../../shared/utils/stable-digest";
import { Inject, Injectable } from "@nestjs/common";
import type { CrmMailMessageDto, CrmMailRecordTarget } from "@corely/contracts";
import {
  ForbiddenError,
  ConflictError,
  NotFoundError,
  ValidationError,
  isErr,
  type TransactionContext,
  type UseCaseContext,
} from "@corely/kernel";
import { PARTY_QUERY_PORT, type PartyQueryPort } from "../../../party/public";
import { USER_REPOSITORY_TOKEN, type UserRepositoryPort } from "../../../identity/public";
import { CrmApplication } from "../crm.application";
import { CrmJobAccessService } from "./crm-job-access.service";
import { CrmRecordLinksService } from "./crm-record-links.service";
import { CrmNoReplyReminderService } from "./crm-no-reply-reminder.service";
import { LeadStatusService } from "./lead-status.service";
import { LEAD_REPO_PORT, type LeadRepoPort } from "../ports/lead-repository.port";
import { DEAL_REPO_PORT, type DealRepoPort } from "../ports/deal-repository.port";
import { ACTIVITY_REPO_PORT, type ActivityRepoPort } from "../ports/activity-repository.port";
import type { ActivityEntity } from "../../domain/activity.entity";

const MAILBOX_OUTREACH = "crm-mail-outreach";
const RESEND_OUTREACH = "crm-mail-resend";
const deliveryReference = (workspaceId: string, providerMessageId: string) =>
  stableDigest([workspaceId, providerMessageId]);

type OutreachLinks = { leadId?: string; dealId?: string; partyId?: string; contactLead?: boolean };
type DraftDelivery = { id: string; receiptId: string };

@Injectable()
export class CrmMailboxOutreachService {
  constructor(
    private readonly app: CrmApplication,
    private readonly status: LeadStatusService,
    private readonly reminders: CrmNoReplyReminderService,
    private readonly access: CrmJobAccessService,
    private readonly records: CrmRecordLinksService,
    @Inject(USER_REPOSITORY_TOKEN) private readonly users: UserRepositoryPort,
    @Inject(PARTY_QUERY_PORT) private readonly people: PartyQueryPort,
    @Inject(LEAD_REPO_PORT) private readonly leads: LeadRepoPort,
    @Inject(DEAL_REPO_PORT) private readonly deals: DealRepoPort,
    @Inject(ACTIVITY_REPO_PORT) private readonly activities: ActivityRepoPort
  ) {}

  private async draftActivity(ctx: UseCaseContext, id: string, tx?: TransactionContext) {
    await this.access.assert(
      ctx,
      ["crm.deals.read", "crm.activities.read", "crm.activities.manage", "party.customers.read"],
      tx
    );
    const activity = await this.activities.findById(ctx.tenantId, id, tx);
    if (
      !activity ||
      (activity.metadata?.crmOutreachWorkspaceId &&
        activity.metadata.crmOutreachWorkspaceId !== ctx.workspaceId)
    ) {
      throw new NotFoundError("Email draft not found");
    }
    if (
      activity.type !== "COMMUNICATION" ||
      activity.direction !== "OUTBOUND" ||
      activity.channelKey !== "email" ||
      activity.status !== "OPEN" ||
      (activity.communicationStatus !== "DRAFT" &&
        !(activity.metadata?.crmOutreachDraftReceiptId && activity.metadata?.crmOutreachMessageId))
    ) {
      throw new ValidationError("Choose a saved outbound email draft");
    }
    return activity;
  }

  private async draftContent(
    ctx: UseCaseContext,
    activity: ActivityEntity,
    tx?: TransactionContext
  ) {
    if (activity.attachments?.length) {
      throw new ValidationError("This mailbox cannot send attachments from a saved draft");
    }
    const target: CrmMailRecordTarget | undefined = activity.leadId
      ? { type: "lead", id: activity.leadId }
      : activity.partyId
        ? { type: "party", id: activity.partyId }
        : activity.dealId
          ? { type: "deal", id: activity.dealId }
          : undefined;
    if (!target || !activity.body?.trim()) {
      throw new ValidationError("The email draft needs a CRM record and a message body");
    }
    let to = activity.toRecipients ?? [];
    if (!to.length) {
      const claimedEmail = activity.metadata?.crmOutreachDraftResolvedEmail;
      const fallbackEmail =
        (typeof claimedEmail === "string" ? claimedEmail : activity.messageTo) ??
        (activity.partyId
          ? (await this.people.getSalesIdentity(ctx.tenantId, activity.partyId, tx))?.email
          : undefined) ??
        (activity.leadId
          ? (await this.leads.findById(ctx.tenantId, activity.leadId, tx))?.email
          : undefined);
      if (!fallbackEmail) {
        throw new ValidationError("The email draft needs a recipient");
      }
      to = [fallbackEmail];
    }
    return {
      target,
      recipientPartyId: activity.partyId ?? undefined,
      to,
      cc: activity.ccRecipients ?? [],
      subject: activity.subject,
      text: activity.body,
    };
  }

  async readEmailDraft(ctx: UseCaseContext, id: string) {
    const activity = await this.draftActivity(ctx, id);
    return {
      content: await this.draftContent(ctx, activity),
      receiptId: activity.metadata?.crmOutreachDraftReceiptId,
    };
  }

  async claimEmailDraft(
    ctx: UseCaseContext,
    draft: DraftDelivery & { fingerprint: string; mailboxId: string },
    now: Date,
    tx: TransactionContext
  ) {
    await this.activities.lock(ctx.tenantId, draft.id, tx);
    const activity = await this.draftActivity(ctx, draft.id, tx);
    const reserved = activity.metadata?.crmOutreachDraftReceiptId;
    if (activity.communicationStatus !== "DRAFT" || (reserved && reserved !== draft.receiptId)) {
      throw new ConflictError("This draft already has a send attempt. Check its delivery status.");
    }
    const content = await this.draftContent(ctx, activity, tx);
    if (stableDigest(content) !== draft.fingerprint) {
      throw new ConflictError("The email draft changed. Review it again before sending.");
    }
    if (!reserved) {
      activity.updateActivity(
        {
          metadata: {
            ...activity.metadata,
            crmOutreachWorkspaceId: ctx.workspaceId,
            crmOutreachMailboxId: draft.mailboxId,
            crmOutreachDraftReceiptId: draft.receiptId,
            ...(activity.toRecipients?.length
              ? {}
              : { crmOutreachDraftResolvedEmail: content.to[0] }),
          },
        },
        now
      );
      await this.activities.update(ctx.tenantId, activity, tx);
    }
  }

  async releaseEmailDraft(
    ctx: UseCaseContext,
    draft: DraftDelivery,
    now: Date,
    tx: TransactionContext
  ) {
    await this.activities.lock(ctx.tenantId, draft.id, tx);
    const activity = await this.activities.findById(ctx.tenantId, draft.id, tx);
    if (activity?.metadata?.crmOutreachDraftReceiptId === draft.receiptId) {
      const metadata = { ...activity.metadata };
      delete metadata.crmOutreachWorkspaceId;
      delete metadata.crmOutreachMailboxId;
      delete metadata.crmOutreachDraftReceiptId;
      delete metadata.crmOutreachDraftResolvedEmail;
      activity.updateActivity({ metadata }, now);
      await this.activities.update(ctx.tenantId, activity, tx);
    }
  }

  async resolve(
    ctx: UseCaseContext,
    target: CrmMailRecordTarget,
    to: string[],
    recipientPartyId: string | undefined,
    tx: TransactionContext
  ): Promise<OutreachLinks> {
    await this.access.assert(
      ctx,
      ["crm.deals.read", "crm.activities.read", "crm.activities.manage", "party.customers.read"],
      tx
    );
    const leadId = target.type === "lead" ? target.id : undefined;
    const dealId = target.type === "deal" ? target.id : undefined;
    const lead = leadId ? await this.leads.findById(ctx.tenantId, leadId, tx) : null;
    const deal = dealId ? await this.deals.findById(ctx.tenantId, dealId, tx) : null;
    if ((leadId && !lead) || (dealId && !deal)) {
      throw new NotFoundError("CRM record not found");
    }

    const addresses = to.map((address) => address.toLowerCase());
    const preferred =
      recipientPartyId ?? (target.type === "party" ? target.id : (lead?.personId ?? deal?.partyId));
    const person = preferred
      ? await this.people.getSalesIdentity(ctx.tenantId, preferred, tx)
      : null;
    const matchesPerson =
      person?.kind === "INDIVIDUAL" &&
      !!person.email &&
      addresses.includes(person.email.toLowerCase());
    if ((recipientPartyId || target.type === "party") && !matchesPerson) {
      throw new ValidationError("Choose a contact whose email matches a recipient");
    }

    let partyId = matchesPerson ? (preferred ?? undefined) : undefined;
    if (!partyId && addresses.length === 1) {
      const matches = await this.people.findPeopleByEmail(ctx.tenantId, addresses[0], tx);
      if (matches.length > 1) {
        throw new ValidationError(
          "More than one contact uses this email. Select the recipient contact."
        );
      }
      partyId = matches[0];
    }
    await this.records.assertValid(ctx.tenantId, { partyId }, tx);
    const contactLead =
      !!lead &&
      ((!!lead.email && addresses.includes(lead.email.toLowerCase())) ||
        (!!partyId && partyId === lead.personId));
    if (lead && !contactLead) {
      throw new ValidationError("Enter the lead's email or its linked contact's email");
    }
    return { leadId, dealId, partyId, contactLead };
  }

  async record(
    ctx: UseCaseContext,
    tx: TransactionContext,
    links: OutreachLinks,
    message: { id: string; mailboxId: string; sentAt: string; resendId?: string },
    deliveryStatus: "SENT" | "DELIVERED" | "FAILED" = "SENT",
    reminder?: { intervalHours: number; recipient: string },
    draft?: DraftDelivery
  ) {
    const sender = ctx.userId ? await this.users.findById(ctx.userId, tx) : null;
    const providerKey = message.resendId ? RESEND_OUTREACH : MAILBOX_OUTREACH;
    const externalMessageId = message.resendId
      ? deliveryReference(ctx.workspaceId, message.resendId)
      : message.id;
    const metadata = {
      crmOutreachSender: sender?.getName() ?? null,
      crmOutreachWorkspaceId: ctx.workspaceId,
      crmOutreachMailboxId: message.mailboxId,
      crmOutreachMessageId: message.id,
    };
    let activityId: string;
    if (draft) {
      await this.activities.lock(ctx.tenantId, draft.id, tx);
      const activity = await this.draftActivity(ctx, draft.id, tx);
      if (activity.metadata?.crmOutreachDraftReceiptId !== draft.receiptId) {
        throw new ConflictError("The draft does not match the accepted delivery");
      }
      const sentAt = new Date(message.sentAt);
      activity.updateActivity(
        {
          activityDate: sentAt,
          communicationStatus: deliveryStatus,
          providerKey,
          externalMessageId,
          metadata: { ...activity.metadata, ...metadata },
        },
        sentAt
      );
      await this.activities.update(ctx.tenantId, activity, tx);
      activityId = activity.id;
    } else {
      const result = await this.app.createActivity.recordMailboxOutreach(
        {
          type: "COMMUNICATION",
          subject: "Outbound email",
          leadId: links.leadId,
          dealId: links.dealId,
          partyId: links.partyId,
          direction: "OUTBOUND",
          channelKey: "email",
          activityDate: message.sentAt,
          communicationStatus: deliveryStatus,
          providerKey,
          externalMessageId,
          recordSource: "INTEGRATION",
          metadata,
        },
        { ...ctx, transaction: tx }
      );
      if (isErr(result)) {
        throw result.error;
      }
      activityId = result.value.activity.id;
    }
    if (links.leadId && links.contactLead) {
      await this.status.change(
        ctx,
        links.leadId,
        "NEW",
        "CONTACTED",
        new Date(message.sentAt),
        "outreach_accepted",
        tx,
        message.id
      );
      if (reminder && ctx.workspaceId && ctx.userId && deliveryStatus !== "FAILED") {
        await this.reminders.schedule(
          { tenantId: ctx.tenantId, workspaceId: ctx.workspaceId },
          ctx.userId,
          {
            ...reminder,
            leadId: links.leadId,
            messageId: message.id,
            activityId,
            partyId: links.partyId ?? null,
            sentAt: new Date(message.sentAt),
          },
          tx
        );
      }
    }
  }

  async recordReply(
    ctx: UseCaseContext,
    originalId: string,
    reply: { id: string; mailboxId: string; receivedAt?: string | null },
    tx: TransactionContext,
    resendProviderId?: string
  ) {
    const original = await this.activities.findCommunicationByExternalMessageId(
      ctx.tenantId,
      resendProviderId ? RESEND_OUTREACH : MAILBOX_OUTREACH,
      resendProviderId ? deliveryReference(ctx.workspaceId, resendProviderId) : originalId,
      tx
    );
    if (
      !original ||
      original.metadata?.crmOutreachWorkspaceId !== ctx.workspaceId ||
      original.metadata?.crmOutreachMailboxId !== reply.mailboxId ||
      !reply.receivedAt ||
      (await this.activities.findCommunicationByExternalMessageId(
        ctx.tenantId,
        MAILBOX_OUTREACH,
        reply.id,
        tx
      ))
    ) {
      return;
    }
    const result = await this.app.createActivity.recordMailboxOutreach(
      {
        type: "COMMUNICATION",
        subject: "Email reply",
        leadId: original.leadId ?? undefined,
        dealId: original.dealId ?? undefined,
        partyId: original.partyId ?? undefined,
        direction: "INBOUND",
        channelKey: "email",
        activityDate: reply.receivedAt,
        communicationStatus: "LOGGED",
        recordSource: "INTEGRATION",
        providerKey: MAILBOX_OUTREACH,
        externalMessageId: reply.id,
        metadata: {
          crmOutreachWorkspaceId: ctx.workspaceId,
          crmOutreachMailboxId: reply.mailboxId,
          crmOutreachMessageId: reply.id,
        },
      },
      { ...ctx, userId: undefined, transaction: tx }
    );
    if (isErr(result)) {
      throw result.error;
    }
    if (original.leadId) {
      const receivedAt = new Date(reply.receivedAt);
      await this.status.change(
        { ...ctx, userId: undefined },
        original.leadId,
        "CONTACTED",
        "CONNECTED",
        receivedAt,
        "human_reply",
        tx,
        reply.id
      );
      await this.leads.touchLastRepliedAt(ctx.tenantId, original.leadId, receivedAt, tx);
      await this.reminders.cancel(
        ctx.tenantId,
        {
          reason: "REPLY",
          workspaceId: ctx.workspaceId,
          leadId: original.leadId,
          receivedAt,
        },
        tx
      );
    }
  }

  async updateResendDelivery(
    scope: { tenantId: string; workspaceId: string },
    providerMessageId: string,
    next: "DELIVERED" | "FAILED",
    at: Date,
    tx: TransactionContext
  ) {
    await this.updateDelivery(
      scope,
      RESEND_OUTREACH,
      deliveryReference(scope.workspaceId, providerMessageId),
      next,
      at,
      tx
    );
  }

  async recordBounce(
    scope: { tenantId: string; workspaceId: string },
    mailboxId: string,
    originalId: string,
    at: Date,
    tx: TransactionContext
  ) {
    await this.updateDelivery(scope, MAILBOX_OUTREACH, originalId, "FAILED", at, tx, mailboxId);
  }

  private async updateDelivery(
    scope: { tenantId: string; workspaceId: string },
    providerKey: string,
    externalMessageId: string,
    next: "DELIVERED" | "FAILED",
    at: Date,
    tx: TransactionContext,
    mailboxId?: string
  ) {
    const activity = await this.activities.findCommunicationByExternalMessageId(
      scope.tenantId,
      providerKey,
      externalMessageId,
      tx
    );
    if (
      !activity ||
      activity.metadata?.crmOutreachWorkspaceId !== scope.workspaceId ||
      (mailboxId && activity.metadata?.crmOutreachMailboxId !== mailboxId)
    ) {
      return;
    }
    await this.app.processCommunicationWebhook
      .execute(
        {
          tenantId: scope.tenantId,
          providerKey,
          channelKey: "email",
          externalMessageId,
          eventType: next === "DELIVERED" ? "email.delivered" : "email.bounced",
          eventTimestamp: at.toISOString(),
          status: next,
          payload: {},
        },
        { ...scope, transaction: tx }
      )
      .then((result) => {
        if (isErr(result)) {
          throw result.error;
        }
      });
    if (next === "FAILED") {
      await this.reminders.cancel(
        scope.tenantId,
        {
          reason: "BOUNCE",
          workspaceId: scope.workspaceId,
          activityId: activity.id,
        },
        tx
      );
    }
  }

  async existingLink(
    ctx: UseCaseContext,
    target: CrmMailRecordTarget,
    message: Pick<CrmMailMessageDto, "id" | "mailboxId" | "externalMessageId">,
    tx?: TransactionContext
  ) {
    const normal = await this.activities.findCommunicationByExternalMessageId(
      ctx.tenantId,
      MAILBOX_OUTREACH,
      message.id,
      tx
    );
    const activity =
      normal ??
      (await this.activities.findCommunicationByExternalMessageId(
        ctx.tenantId,
        RESEND_OUTREACH,
        deliveryReference(ctx.workspaceId, message.externalMessageId),
        tx
      ));
    if (
      !activity ||
      activity.metadata?.crmOutreachWorkspaceId !== ctx.workspaceId ||
      activity.metadata?.crmOutreachMailboxId !== message.mailboxId ||
      activity.metadata?.crmOutreachMessageId !== message.id
    ) {
      return undefined;
    }
    const linkedId =
      target.type === "lead"
        ? activity.leadId
        : target.type === "deal"
          ? activity.dealId
          : activity.partyId;
    return target.id === linkedId ? activity.id : undefined;
  }

  async messageReference(ctx: UseCaseContext, activityId: string) {
    await this.access.assert(ctx, ["crm.activities.read"]);
    const activity = await this.activities.findById(ctx.tenantId, activityId);
    const metadata = activity?.metadata;
    const mailboxId = metadata?.crmOutreachMailboxId;
    const messageId = metadata?.crmOutreachMessageId;
    if (
      !activity ||
      !ctx.workspaceId ||
      metadata?.crmOutreachWorkspaceId !== ctx.workspaceId ||
      typeof mailboxId !== "string" ||
      typeof messageId !== "string"
    ) {
      throw new NotFoundError("Outreach email not found");
    }
    if (!activity.partyId && !activity.leadId && !activity.dealId) {
      throw new ForbiddenError("A CRM record is required");
    }
    await this.access.assert(ctx, [
      ...(activity.partyId ? ["party.customers.read"] : []),
      ...(activity.leadId || activity.dealId ? ["crm.deals.read"] : []),
    ]);
    await this.records.assertValid(ctx.tenantId, {
      dealId: activity.dealId ?? undefined,
      leadId: activity.leadId ?? undefined,
    });
    await this.records.assertValid(ctx.tenantId, { partyId: activity.partyId ?? undefined });
    return { mailboxId, messageId, resend: activity.providerKey === RESEND_OUTREACH };
  }
}
