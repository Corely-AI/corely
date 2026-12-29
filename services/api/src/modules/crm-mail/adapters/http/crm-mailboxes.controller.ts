import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  Post,
  Put,
  Req,
  UseGuards,
} from "@nestjs/common";
import type { Request } from "express";
import {
  CreateCrmMailboxInputSchema,
  LeadReplyDeliveryInputSchema,
  LeadReplyPreviewInputSchema,
  LeadReplyPreviewProofSchema,
  SetCrmMailboxPolicySchema,
  GetCrmMailDeliverySchema,
  ShareCrmMailMessageSchema,
  SendCrmDraftMailSchema,
  SendCrmMailboxMessageInputSchema,
  SyncCrmMailboxInputSchema,
} from "@corely/contracts";
import { AuthGuard } from "@/modules/identity/adapters/http/auth.guard";
import { CliSessionGuard } from "../../../identity";
import {
  hasAuthorizedPermission,
  RbacGuard,
  RequirePermission,
  RequireAnyPermission,
} from "@/modules/identity/adapters/http/rbac.guard";
import { AllowSurfaces } from "@/shared/surface";
import { EntitlementGuard, RequireApp } from "../../../platform/public";
import { buildUseCaseContext, mapResultToHttp } from "../../../../shared/http/usecase-mappers";
import { LeadReplyPreviewService } from "../../application/services/lead-reply-preview.service";
import { LeadBoardSignalsService } from "../../application/services/lead-board-signals.service";
import { MailboxSharingService } from "../../application/services/mailbox-sharing.service";
import { MailboxQueriesService } from "../../application/services/mailbox-queries.service";
import { MailDeliveryService } from "../../application/services/mail-delivery.service";
import { MailboxPolicyService } from "../../application/services/mailbox-policy.service";
import { CrmMailApplication } from "../../application/crm-mail.application";

@AllowSurfaces("platform", "crm")
@Controller("crm/mailboxes")
@UseGuards(CliSessionGuard, AuthGuard, RbacGuard, EntitlementGuard)
@RequireApp("crm")
@RequirePermission("crm.mailboxes.manage")
export class CrmMailboxesController {
  constructor(
    private readonly app: CrmMailApplication,
    private readonly policies: MailboxPolicyService,
    private readonly deliveries: MailDeliveryService,
    private readonly leadBoard: LeadBoardSignalsService,
    private readonly leadReply: LeadReplyPreviewService,
    private readonly queries: MailboxQueriesService,
    private readonly sharing: MailboxSharingService
  ) {}

  @Get()
  list(@Req() req: Request) {
    return this.queries.list(buildUseCaseContext(req), true);
  }
  @Get("accessible")
  @RequireAnyPermission("crm.mail.read", "crm.mail.send")
  accessible(@Req() req: Request) {
    return this.queries.list(buildUseCaseContext(req));
  }
  @Get("lead-board-signals")
  @RequirePermission("crm.deals.read")
  signals(@Req() req: Request) {
    return this.leadBoard.read(
      buildUseCaseContext(req),
      hasAuthorizedPermission(req, "crm.activities.read"),
      hasAuthorizedPermission(req, "crm.mail.read"),
      hasAuthorizedPermission(req, "party.customers.read")
    );
  }
  @Post("lead-reply/:leadId/preview")
  @RequirePermission(
    "crm.deals.read",
    "crm.activities.read",
    "crm.mail.read",
    "party.customers.read"
  )
  previewLeadReply(@Param("leadId") leadId: string, @Body() body: unknown, @Req() req: Request) {
    const { language } = LeadReplyPreviewInputSchema.parse(body);
    return this.leadReply.preview(buildUseCaseContext(req), leadId, language);
  }

  @Post("lead-reply/:leadId/verify")
  @RequirePermission(
    "crm.deals.read",
    "crm.activities.read",
    "crm.mail.read",
    "party.customers.read"
  )
  async verifyLeadReply(
    @Param("leadId") leadId: string,
    @Body() body: unknown,
    @Req() req: Request
  ) {
    await this.leadReply.verify(
      buildUseCaseContext(req),
      leadId,
      LeadReplyPreviewProofSchema.parse(body)
    );
    return { valid: true };
  }

  @Get("outreach/:activityId")
  @RequirePermission("crm.mail.read", "crm.activities.read")
  outreachMessage(@Param("activityId") activityId: string, @Req() req: Request) {
    return this.queries.outreachMessage(buildUseCaseContext(req), activityId);
  }
  @Get(":id/messages")
  @RequirePermission("crm.mail.read")
  messages(@Param("id") id: string, @Req() req: Request) {
    return this.queries.messages(buildUseCaseContext(req), id);
  }
  @Get(":id/policy")
  policy(@Param("id") id: string, @Req() req: Request) {
    return this.policies.get(buildUseCaseContext(req), id);
  }
  @Put(":id/policy")
  configurePolicy(@Param("id") id: string, @Body() body: unknown, @Req() req: Request) {
    return this.policies.set(buildUseCaseContext(req), id, SetCrmMailboxPolicySchema.parse(body));
  }

  @Post()
  async create(@Body() body: unknown, @Req() req: Request) {
    const input = CreateCrmMailboxInputSchema.parse(body);
    const result = await this.app.createMailbox.execute(input, buildUseCaseContext(req));
    return mapResultToHttp(result);
  }

  @Post(":id/messages/:messageId/share")
  @RequirePermission("crm.mail.read", "crm.activities.manage")
  share(
    @Param("id") id: string,
    @Param("messageId") messageId: string,
    @Body() body: unknown,
    @Req() req: Request
  ) {
    return this.sharing.share(
      buildUseCaseContext(req),
      id,
      messageId,
      ShareCrmMailMessageSchema.parse(body)
    );
  }
  @Post(":id/lead-reply/review")
  @RequirePermission("crm.mail.send", "crm.activities.manage")
  reviewLeadReply(@Param("id") mailboxId: string, @Body() body: unknown, @Req() req: Request) {
    return this.deliveries.prepare(
      LeadReplyDeliveryInputSchema.parse({ ...(body as Record<string, unknown>), mailboxId }),
      buildUseCaseContext(req)
    );
  }

  @Post(":id/lead-reply/send")
  @RequirePermission("crm.mail.send", "crm.activities.manage")
  async sendLeadReply(@Param("id") mailboxId: string, @Body() body: unknown, @Req() req: Request) {
    const input = LeadReplyDeliveryInputSchema.parse({
      ...(body as Record<string, unknown>),
      mailboxId,
    });
    const result = await this.app.sendMessage.execute(input, buildUseCaseContext(req));
    return mapResultToHttp(result);
  }

  @Post(":id/lead-reply/finish-recording")
  @RequirePermission("crm.mail.send", "crm.activities.manage")
  finishLeadReply(@Param("id") mailboxId: string, @Body() body: unknown, @Req() req: Request) {
    return this.deliveries.finishLeadReply(
      LeadReplyDeliveryInputSchema.parse({ ...(body as Record<string, unknown>), mailboxId }),
      buildUseCaseContext(req)
    );
  }

  @Post(":id/review")
  @RequirePermission("crm.mail.send", "crm.activities.manage")
  review(@Param("id") mailboxId: string, @Body() body: unknown, @Req() req: Request) {
    const input = SendCrmMailboxMessageInputSchema.parse({
      ...(body as Record<string, unknown>),
      mailboxId,
    });
    if (input.leadReplyPreview) {
      throw new BadRequestException("Review this draft through the lead reply workflow");
    }
    return this.deliveries.prepare(input, buildUseCaseContext(req));
  }

  @Post(":id/drafts/:draftId/review")
  @RequirePermission("crm.mail.send", "crm.activities.manage")
  reviewDraft(
    @Param("id") mailboxId: string,
    @Param("draftId") draftId: string,
    @Req() req: Request
  ) {
    return this.deliveries.reviewDraft(buildUseCaseContext(req), mailboxId, draftId);
  }

  @Post(":id/drafts/:draftId/send")
  @RequirePermission("crm.mail.send", "crm.activities.manage")
  sendDraft(
    @Param("id") mailboxId: string,
    @Param("draftId") draftId: string,
    @Body() body: unknown,
    @Req() req: Request
  ) {
    return this.deliveries.sendDraft(
      buildUseCaseContext(req),
      mailboxId,
      draftId,
      SendCrmDraftMailSchema.parse(body)
    );
  }

  @Post(":id/delivery-status")
  @RequirePermission("crm.mail.send", "crm.activities.manage")
  deliveryStatus(@Param("id") id: string, @Body() body: unknown, @Req() req: Request) {
    return this.deliveries.status(
      buildUseCaseContext(req),
      id,
      GetCrmMailDeliverySchema.parse(body).idempotencyKey
    );
  }

  @Post(":id/send")
  @RequirePermission("crm.mail.send", "crm.activities.manage")
  async send(@Param("id") mailboxId: string, @Body() body: unknown, @Req() req: Request) {
    const input = SendCrmMailboxMessageInputSchema.parse({
      ...(body as Record<string, unknown>),
      mailboxId,
    });
    if (input.leadReplyPreview) {
      throw new BadRequestException("Send this draft through the lead reply workflow");
    }
    const result = await this.app.sendMessage.execute(input, buildUseCaseContext(req));
    return mapResultToHttp(result);
  }

  @Post(":id/sync")
  @RequirePermission("crm.mail.read")
  async sync(@Param("id") mailboxId: string, @Body() body: unknown, @Req() req: Request) {
    const input = SyncCrmMailboxInputSchema.parse({
      ...(body as Record<string, unknown>),
      mailboxId,
    });
    const result = await this.app.syncMailbox.execute(input, buildUseCaseContext(req));
    return mapResultToHttp(result);
  }
}
