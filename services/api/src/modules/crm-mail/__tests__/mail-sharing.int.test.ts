import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { CrmMailboxPolicyViewSchema } from "@corely/contracts";
import {
  createImportTestContext,
  type ImportTestContext,
} from "../../crm/__tests__/crm-import-test-context";
import {
  ROLE_PERMISSION_GRANT_REPOSITORY_TOKEN,
  type RolePermissionGrantRepositoryPort,
} from "../../identity/application/ports/role-permission-grant-repository.port";
import { CrmMailModule } from "../crm-mail.module";
import { createMailboxFixture } from "./mail-test-helpers";
import {
  CRM_MAILBOX_REPOSITORY_PORT,
  type CrmMailboxRepositoryPort,
} from "../application/ports/crm-mailbox-repository.port";
vi.setConfig({ hookTimeout: 120_000, testTimeout: 120_000 });
describe("Explicit CRM mailbox sharing (PostgreSQL)", () => {
  let t: ImportTestContext;
  beforeAll(async () => {
    t = await createImportTestContext([CrmMailModule]);
  });
  afterAll(async () => {
    await t?.close();
  });
  it("keeps mail private until approved and validates target scope without Bcc or provider payload projection", async () => {
    const owner = await createMailboxFixture(t, "mail-share"),
      foreign = await createMailboxFixture(t, "mail-share-foreign");
    const lead = (
      await t.api.post("/crm/leads").set(owner.auth).send({ firstName: "Synthetic" }).expect(201)
    ).body.lead.id as string;
    const foreignLead = (
      await t.api.post("/crm/leads").set(foreign.auth).send({ firstName: "Foreign" }).expect(201)
    ).body.lead.id as string;
    const repo = t.module.get<CrmMailboxRepositoryPort>(CRM_MAILBOX_REPOSITORY_PORT);
    const synced = await repo.upsertSyncedMessages({
      tenantId: owner.tenantId,
      workspaceId: owner.workspaceId,
      mailboxId: owner.mailboxId,
      messages: [
        {
          externalId: "private-message",
          threadId: "private-thread",
          subject: "Shared subject",
          snippet: "Selected preview",
          from: { email: "sender@example.test" },
          to: [{ email: "sales@example.test" }],
          cc: [],
          bcc: [{ email: "private-bcc@example.test" }],
        },
      ],
    });
    const path =
      "/crm/mailboxes/" + owner.mailboxId + "/messages/" + synced.messages[0].id + "/share";
    const input = { target: { type: "lead", id: lead }, confirmed: true, idempotencyKey: "share" };
    await t.api.post(path).set(owner.auth).send(input).expect(403);
    const policy = CrmMailboxPolicyViewSchema.parse(
      (
        await t.api
          .get("/crm/mailboxes/" + owner.mailboxId + "/policy")
          .set(owner.auth)
          .expect(200)
      ).body
    );
    const {
      mailboxId: _mailboxId,
      version,
      ownerUserId: _owner,
      consentedAt: _consent,
      connectionUpdatedAt: _updated,
      connectionStatus: _status,
      requiresReapproval: _reapproval,
      ...fields
    } = policy;
    await t.api
      .put("/crm/mailboxes/" + owner.mailboxId + "/policy")
      .set(owner.auth)
      .send({
        ...fields,
        expectedVersion: version,
        allowRecordSharing: true,
        confirmed: true,
        idempotencyKey: "allow-share",
      })
      .expect(200);
    await t.api
      .post(path)
      .set(owner.auth)
      .send({ ...input, confirmed: false })
      .expect(400);
    await t.api
      .post(path)
      .set(owner.auth)
      .send({ ...input, target: { type: "lead", id: foreignLead } })
      .expect(404);
    const first = await t.api.post(path).set(owner.auth).send(input).expect(201);
    const replay = await t.api.post(path).set(owner.auth).send(input).expect(201);
    expect(replay.body.activityId).toBe(first.body.activityId);
    const activity = await t.db.client.activity.findUniqueOrThrow({
      where: { id: first.body.activityId },
    });
    expect(activity).toMatchObject({
      type: "COMMUNICATION",
      subject: "Shared subject",
      body: "Selected preview",
      rawProviderPayload: null,
    });
    expect(JSON.stringify(activity)).not.toContain("private-bcc");
    expect(await t.db.client.activity.count({ where: { tenantId: owner.tenantId } })).toBe(1);
    const list = await t.api.get("/crm/mailboxes/accessible").set(owner.auth).expect(200);
    expect(list.body.items[0]).toMatchObject({
      canRead: true,
      canSend: true,
      providerKind: "resend",
    });
    expect(list.body.items[0]).not.toHaveProperty("syncCursor");
    const messages = await t.api
      .get("/crm/mailboxes/" + owner.mailboxId + "/messages")
      .set(owner.auth)
      .expect(200);
    expect(messages.body.items[0].bcc).toEqual([]);
    const duplicate = await t.api
      .post(path)
      .set(owner.auth)
      .send({ ...input, idempotencyKey: "another-confirmation" })
      .expect(201);
    expect(duplicate.body.activityId).toBe(first.body.activityId);
    const membership = await t.db.client.membership.findUniqueOrThrow({
      where: { id: owner.membershipId },
    });
    await t.module
      .get<RolePermissionGrantRepositoryPort>(ROLE_PERMISSION_GRANT_REPOSITORY_TOKEN)
      .replaceAll(owner.tenantId, membership.roleId, [
        { key: "crm.deals.read", effect: "ALLOW" },
        { key: "crm.activities.manage", effect: "ALLOW" },
        { key: "crm.mail.read", effect: "ALLOW" },
      ]);
    await t.api.post(path).set(owner.auth).send(input).expect(403);
  });
});
