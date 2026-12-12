import { Inject, Injectable } from "@nestjs/common";
import { ForbiddenError, type UseCaseContext } from "@corely/kernel";
import { ListCrmMailboxesSchema, ListCrmMailboxMessagesSchema } from "@corely/contracts";
import { CrmJobAccessService } from "../../../crm";
import {
  CRM_MAILBOX_REPOSITORY_PORT,
  type CrmMailboxRepositoryPort,
} from "../ports/crm-mailbox-repository.port";
import { MailboxPolicyService } from "./mailbox-policy.service";
@Injectable()
export class MailboxQueriesService {
  constructor(
    private readonly access: CrmJobAccessService,
    private readonly policies: MailboxPolicyService,
    @Inject(CRM_MAILBOX_REPOSITORY_PORT) private readonly mailboxes: CrmMailboxRepositoryPort
  ) {}
  async list(ctx: UseCaseContext, manage = false) {
    await this.access.assert(ctx, ["crm.deals.read"]);
    if (manage) {
      await this.policies.assertManager(ctx);
    }
    const rows = await this.mailboxes.listMailboxes(ctx.tenantId, ctx.workspaceId);
    const visible = [];
    for (const row of rows.slice(0, 100)) {
      let canRead = false,
        canSend = false;
      for (const capability of ["read", "send"] as const) {
        try {
          await this.policies.assert(ctx, row.id, capability);
          if (capability === "read") {
            canRead = true;
          } else {
            canSend = true;
          }
        } catch (error) {
          if (!(error instanceof ForbiddenError)) {
            throw error;
          }
        }
      }
      if (!manage && !canRead && !canSend) {
        continue;
      }
      visible.push({ ...row, syncCursor: undefined, canRead, canSend });
    }
    await this.access.assert(ctx, ["crm.deals.read"]);
    if (manage) {
      await this.policies.assertManager(ctx);
    }
    return ListCrmMailboxesSchema.parse({ items: visible, hasMore: manage && rows.length > 100 });
  }
  async messages(ctx: UseCaseContext, mailboxId: string) {
    const policy = await this.policies.assert(ctx, mailboxId, "read");
    const rows = await this.mailboxes.listMessages(ctx.tenantId, ctx.workspaceId, mailboxId);
    const fresh = await this.policies.assert(ctx, mailboxId, "read");
    if (fresh.version !== policy.version) {
      throw new ForbiddenError("Mailbox access changed");
    }
    return ListCrmMailboxMessagesSchema.parse({
      items: rows.slice(0, 50).map((row) => ({ ...row, bcc: [] })),
      hasMore: rows.length > 50,
    });
  }
}
