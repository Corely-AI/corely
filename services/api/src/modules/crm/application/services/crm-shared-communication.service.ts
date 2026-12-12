import { Injectable } from "@nestjs/common";
import { isErr, type UseCaseContext } from "@corely/kernel";
import { CrmApplication } from "../crm.application";
import { CrmRecordLinksService } from "./crm-record-links.service";
import { CrmJobAccessService } from "./crm-job-access.service";
@Injectable()
export class CrmSharedCommunicationService {
  constructor(
    private readonly app: CrmApplication,
    private readonly access: CrmJobAccessService,
    private readonly links: CrmRecordLinksService
  ) {}
  async assertTarget(ctx: UseCaseContext, target: { type: "party" | "deal" | "lead"; id: string }) {
    await this.access.assert(
      ctx,
      [
        "crm.deals.read",
        "crm.activities.read",
        "crm.activities.manage",
        ...(target.type === "party" ? ["party.customers.read"] : []),
      ],
      ctx.transaction
    );
    await this.links.assertValid(
      ctx.tenantId,
      target.type === "party"
        ? { partyId: target.id }
        : target.type === "deal"
          ? { dealId: target.id }
          : { leadId: target.id },
      ctx.transaction
    );
  }
  async record(
    input: {
      target: { type: "party" | "deal" | "lead"; id: string };
      subject: string;
      preview?: string;
      direction: "INBOUND" | "OUTBOUND";
      mailboxId: string;
      messageId: string;
      idempotencyKey: string;
    },
    ctx: UseCaseContext
  ) {
    await this.access.assert(
      ctx,
      [
        "crm.deals.read",
        "crm.activities.manage",
        "crm.activities.read",
        ...(input.target.type === "party" ? ["party.customers.read"] : []),
      ],
      ctx.transaction
    );
    const result = await this.app.createActivity.execute(
      {
        type: "COMMUNICATION",
        subject: input.subject.slice(0, 300) || "Email",
        body: input.preview?.slice(0, 2000),
        channelKey: "email",
        direction: input.direction,
        communicationStatus: "LOGGED",
        recordSource: "MANUAL",
        ...(input.target.type === "party"
          ? { partyId: input.target.id }
          : input.target.type === "deal"
            ? { dealId: input.target.id }
            : { leadId: input.target.id }),
        metadata: { crmSharedMailboxId: input.mailboxId, crmSharedMessageId: input.messageId },
        idempotencyKey: input.idempotencyKey,
      },
      ctx
    );
    if (isErr(result)) {
      throw result.error;
    }
    return { activityId: result.value.activity.id };
  }
}
