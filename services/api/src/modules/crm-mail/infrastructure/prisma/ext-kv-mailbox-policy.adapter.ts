import { Inject, Injectable } from "@nestjs/common";
import { z } from "zod";
import { CrmMailboxPolicySchema } from "@corely/contracts";
import { EXT_KV_PORT, PrismaService, getPrismaClient, type ExtKvPort } from "@corely/data";
import { ValidationError, type TransactionContext } from "@corely/kernel";
import type {
  MailboxPolicyPort,
  MailboxPolicyOwner,
  StoredMailboxPolicy,
} from "../../application/ports/mailbox-policy.port";
const schema = CrmMailboxPolicySchema.extend({
  credentialBinding: z.string().regex(/^[a-f0-9]{64}$/),
});
const key = (owner: MailboxPolicyOwner) => ({
  tenantId: owner.tenantId,
  moduleId: "crm-mail",
  scope: JSON.stringify(["policy:v1", owner.workspaceId, owner.mailboxId]),
  key: "policy",
});
@Injectable()
export class ExtKvMailboxPolicyAdapter implements MailboxPolicyPort {
  constructor(
    @Inject(EXT_KV_PORT) private readonly kv: ExtKvPort,
    private readonly prisma: PrismaService
  ) {}
  async lock(owner: MailboxPolicyOwner, tx: TransactionContext) {
    await getPrismaClient(this.prisma, tx)
      .$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${JSON.stringify(["crm.mailbox.policy", key(owner)])},0))::text`;
  }
  async get(
    owner: MailboxPolicyOwner,
    tx?: TransactionContext
  ): Promise<StoredMailboxPolicy | null> {
    const row = await this.kv.get(key(owner), tx);
    const policy = row ? schema.parse(row.value) : null;
    if (policy && policy.mailboxId !== owner.mailboxId) {
      throw new ValidationError("Invalid mailbox policy scope");
    }
    return policy ? { ...policy, credentialBinding: policy.credentialBinding } : null;
  }
  async save(owner: MailboxPolicyOwner, policy: StoredMailboxPolicy, tx: TransactionContext) {
    if (policy.mailboxId !== owner.mailboxId) {
      throw new ValidationError("Invalid mailbox policy scope");
    }
    await this.kv.set({ ...key(owner), value: schema.parse(policy) }, tx);
  }
}
