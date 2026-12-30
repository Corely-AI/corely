import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  type OnModuleInit,
} from "@nestjs/common";
import {
  CustomerSupportTopicSchema,
  SupportInsightSettingsSchema,
  type ProcedureFields,
  type CustomerSupportInsights,
  type CustomerSupportTopic,
} from "@corely/contracts";
import { EXT_KV_PORT, type ExtKvPort } from "@corely/data";
import {
  AUDIT_PORT,
  UNIT_OF_WORK,
  type AuditPort,
  type UnitOfWorkPort,
  type TransactionContext,
  type UseCaseContext,
} from "@corely/kernel";
import {
  SUPPORT_KNOWLEDGE_WORKFLOW,
  type SupportKnowledgeWorkflow,
} from "../../../knowledge/public";
import {
  supportArticle,
  supportArticleIncludesPrivateData,
  supportEngineeringDraft,
  supportTopic,
} from "../../domain/support-knowledge-suggestions";
import { supportTicketReference, type SupportTicket } from "../../domain/support-ticket.rules";
import {
  SUPPORT_TICKET_REPOSITORY,
  type SupportScope,
  type SupportTicketRepositoryPort,
} from "../ports/support-ticket-repository.port";
import { CustomerSupportAccessService } from "../support/customer-support-access.service";
import { CustomerSupportReviews } from "./customer-support-reviews";
import { SupportEmailInbox } from "./support-email-inbox";
import { SUPPORT_EMAIL_REPLY_STORE, type SupportEmailReplyStore } from "./support-email-reply.port";

const limit = 100;
const batchSize = 8;
const settingsKey = ({ tenantId, workspaceId }: SupportScope) => ({
  tenantId,
  moduleId: "issues",
  scope: `workspace:${workspaceId}:helpdesk`,
  key: "knowledge-suggestions",
});

@Injectable()
export class CustomerSupportInsightsService implements OnModuleInit {
  constructor(
    private readonly access: CustomerSupportAccessService,
    private readonly reviews: CustomerSupportReviews,
    private readonly inbox: SupportEmailInbox,
    @Inject(SUPPORT_TICKET_REPOSITORY) private readonly tickets: SupportTicketRepositoryPort,
    @Inject(SUPPORT_EMAIL_REPLY_STORE) private readonly replies: SupportEmailReplyStore,
    @Inject(SUPPORT_KNOWLEDGE_WORKFLOW) private readonly knowledge: SupportKnowledgeWorkflow,
    @Inject(EXT_KV_PORT) private readonly kv: ExtKvPort,
    @Inject(UNIT_OF_WORK) private readonly uow: UnitOfWorkPort,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort
  ) {}

  onModuleInit() {
    this.knowledge.registerDraftPolicy({
      canManage: (ctx, tx) =>
        ctx.tenantId && ctx.workspaceId && ctx.userId
          ? this.access.canReview(
              { tenantId: ctx.tenantId, workspaceId: ctx.workspaceId },
              ctx.userId,
              tx
            )
          : Promise.resolve(false),
      validateEdit: async (source, draft, ctx, tx) => {
        const { scope } = await this.reviewer(ctx, tx);
        const ticket = await this.tickets.findForUpdate(scope, source.ticketId, tx);
        if (!ticket?.customer) {
          throw new ConflictException("The support source is no longer available");
        }
        this.validateArticlePrivacy(draft, ticket);
      },
    });
  }

  async settings(ctx: UseCaseContext) {
    return this.readSettings(await this.access.requireSettingsAdmin(ctx));
  }

  async updateSettings(input: unknown, ctx: UseCaseContext) {
    const settings = SupportInsightSettingsSchema.safeParse(input);
    if (!settings.success) {
      throw new BadRequestException("Choose whether to enable suggestions");
    }
    return this.uow.withinTransaction(async (tx) => {
      const { tenantId, workspaceId, userId } = await this.access.requireSettingsAdmin(ctx, tx);
      await this.kv.set({ ...settingsKey({ tenantId, workspaceId }), value: settings.data }, tx);
      await this.audit.log(
        {
          tenantId,
          userId,
          action: "helpdesk.customer.insight-settings.updated",
          entityType: "Workspace",
          entityId: workspaceId,
          metadata: { workspaceId, enabled: settings.data.enabled },
        },
        tx
      );
      return settings.data;
    });
  }

  async list(ctx: UseCaseContext): Promise<CustomerSupportInsights> {
    const { scope, enabled } = await this.reviewer(ctx);
    if (!enabled) {
      return { enabled: false, limited: false, articles: [], topics: [] };
    }
    const { items, total } = await this.tickets.list(scope, {}, { page: 1, pageSize: limit });
    const articles: CustomerSupportInsights["articles"] = [];
    for (let offset = 0; offset < items.length; offset += batchSize) {
      const current = await Promise.all(
        items.slice(offset, offset + batchSize).map(async (ticket) => {
          const usable = await this.source(scope, ticket);
          return (
            usable && {
              ticketId: ticket.id,
              code: supportTicketReference(ticket.id),
              topic: usable.topic,
              reviewRevision: usable.source.reviewRevision,
            }
          );
        })
      );
      articles.push(...current.filter((item) => item !== null));
    }
    const topics = CustomerSupportTopicSchema.options
      .filter((topic) => topic !== "GENERAL")
      .flatMap((topic) => {
        const related = articles.filter((article) => article.topic === topic);
        return related.length > 1
          ? [{ topic, count: related.length, tickets: related.slice(0, 10) }]
          : [];
      });
    topics.sort((a, b) => b.count - a.count || a.topic.localeCompare(b.topic));
    return { enabled: true, limited: total > limit, articles, topics };
  }

  async engineering(topic: CustomerSupportTopic, ctx: UseCaseContext) {
    const { topics } = await this.list(ctx);
    const current = topics.find((group) => group.topic === topic);
    if (!current) {
      throw new NotFoundException("Recurring topic is no longer available");
    }
    return supportEngineeringDraft(current.topic, current.count);
  }

  createKnowledge(ticketId: string, reviewRevision: number, ctx: UseCaseContext) {
    return this.knowledge.createSupportDraft(ctx, async (tx) => {
      const { scope } = await this.requireEnabledReviewer(ctx, tx);
      const ticket = await this.tickets.findForUpdate(scope, ticketId, tx);
      const usable = ticket && (await this.source(scope, ticket, tx));
      if (!usable || usable.source.reviewRevision !== reviewRevision) {
        throw new ConflictException("The approved support source is no longer current");
      }
      const date = new Date();
      date.setUTCDate(date.getUTCDate() + 30);
      return {
        source: usable.source,
        draft: { ...usable.article, reviewDate: date.toISOString().slice(0, 10) },
      };
    });
  }

  publishKnowledge(
    procedureId: string,
    revision: number,
    key: string | undefined,
    ctx: UseCaseContext
  ) {
    return this.knowledge.publishSupportDraft(procedureId, revision, key, ctx, {
      authorizeReplay: async (tx) => {
        await this.reviewer(ctx, tx);
      },
      validate: async (saved, draft, tx) => {
        const { scope } = await this.requireEnabledReviewer(ctx, tx);
        const ticket = await this.tickets.findForUpdate(scope, saved.ticketId, tx);
        const usable = ticket && (await this.source(scope, ticket, tx));
        if (
          !ticket ||
          !usable ||
          usable.source.replyId !== saved.replyId ||
          usable.source.reviewRevision !== saved.reviewRevision
        ) {
          throw new ConflictException(
            "The approved support source has changed or is no longer available"
          );
        }
        if (draft) {
          this.validateArticlePrivacy(draft, ticket);
        }
      },
    });
  }

  private validateArticlePrivacy(draft: ProcedureFields, ticket: SupportTicket) {
    if (
      draft.content.kind !== "page" ||
      supportArticleIncludesPrivateData(`${draft.title}\n${draft.content.text}`, [
        ticket.customer?.contact.name,
        ticket.customer?.contact.email,
        supportTicketReference(ticket.id),
      ])
    ) {
      throw new BadRequestException("Remove private details and links from this article");
    }
  }

  private async reviewer(ctx: UseCaseContext, tx?: TransactionContext) {
    const { scope, userId } = await this.access.requireOperator(ctx, tx);
    if (!(await this.access.canReview(scope, userId, tx))) {
      throw new ForbiddenException("A designated customer support reviewer is required");
    }
    return { scope, ...(await this.readSettings(scope, tx)) };
  }

  private async readSettings(scope: SupportScope, tx?: TransactionContext) {
    const row = await this.kv.get(settingsKey(scope), tx);
    return SupportInsightSettingsSchema.parse(row?.value ?? { enabled: false });
  }

  private async requireEnabledReviewer(ctx: UseCaseContext, tx: TransactionContext) {
    const viewer = await this.reviewer(ctx, tx);
    if (!viewer.enabled) {
      throw new ForbiddenException("Support Knowledge suggestions are disabled");
    }
    return viewer;
  }

  private async source(scope: SupportScope, ticket: SupportTicket, tx?: TransactionContext) {
    if (ticket.customer?.channel !== "EMAIL") {
      return null;
    }
    const source = await this.reviews.approvedKnowledgeSource(scope, ticket.id, tx);
    if (!source) {
      return null;
    }
    const reply = await this.replies.get({ ...scope, ticketId: ticket.id }, source.replyId, tx);
    if (
      reply?.status !== "SENT" ||
      !reply.deliveredAt ||
      !reply.providerId ||
      !(await this.inbox.getReplyContext(scope, ticket.id, tx))
    ) {
      return null;
    }
    const topic = supportTopic(reply.body);
    return { source, topic, article: supportArticle(topic, reply.body) };
  }
}
