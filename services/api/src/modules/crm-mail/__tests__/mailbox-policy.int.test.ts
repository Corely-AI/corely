import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { CrmMailboxPolicyViewSchema, type CrmMailboxPolicyView } from "@corely/contracts";
import { AUDIT_PORT, type AuditPort } from "@corely/kernel";
import {
  createImportTestContext,
  type ImportTestContext,
} from "../../crm/__tests__/crm-import-test-context";
import { CreateWorkspaceUseCase } from "../../workspaces/application/use-cases/create-workspace.usecase";
import {
  ROLE_PERMISSION_GRANT_REPOSITORY_TOKEN,
  type RolePermissionGrantRepositoryPort,
} from "../../identity/application/ports/role-permission-grant-repository.port";
import { CrmMailModule } from "../crm-mail.module";
import { CRM_EMAIL_INBOX_PORT, type EmailInboxPort } from "../application/ports/email-inbox.port";
import { CRM_EMAIL_SEND_PORT, type EmailSendPort } from "../application/ports/email-send.port";
vi.setConfig({ hookTimeout: 120_000, testTimeout: 120_000 });
describe("CRM mailbox access policies (PostgreSQL)", () => {
  let t: ImportTestContext;
  beforeAll(async () => {
    t = await createImportTestContext([CrmMailModule]);
  });
  afterAll(async () => {
    await t?.close();
  });
  async function create(label: string) {
    const owner = await t.org(label);
    const connection = (
      await t.api
        .post("/integrations/connections")
        .set(owner.auth)
        .send({
          workspaceId: owner.workspaceId,
          kind: "google_gmail",
          authMethod: "oauth2",
          secret: "synthetic-token",
        })
        .expect(201)
    ).body as { connection: { id: string } };
    const mailbox = (
      await t.api
        .post("/crm/mailboxes")
        .set(owner.auth)
        .send({
          workspaceId: owner.workspaceId,
          integrationConnectionId: connection.connection.id,
          address: "sales@example.test",
        })
        .expect(201)
    ).body as { mailbox: { id: string } };
    return { ...owner, connectionId: connection.connection.id, mailboxId: mailbox.mailbox.id };
  }
  async function get(owner: Awaited<ReturnType<typeof create>>) {
    return CrmMailboxPolicyViewSchema.parse(
      (
        await t.api
          .get("/crm/mailboxes/" + owner.mailboxId + "/policy")
          .set(owner.auth)
          .expect(200)
      ).body
    );
  }
  function input(
    owner: Awaited<ReturnType<typeof create>>,
    current: CrmMailboxPolicyView,
    idempotencyKey = "grant"
  ) {
    return {
      expectedVersion: current.version,
      connectionVersion: current.connectionVersion,
      confirmed: true,
      idempotencyKey,
      enabled: true,
      readerUserIds: [owner.userId],
      senderUserIds: [owner.userId],
      blockedRecipients: [],
      allowRecordSharing: false,
      syncSince: null,
    };
  }
  it("denies provider retrieval before approval, supports exact replay, and hides private cursors/Bcc", async () => {
    const owner = await create("crm-mail-policy"),
      current = await get(owner);
    expect(current).toMatchObject({ enabled: false, version: 0, requiresReapproval: true });
    const retrieve = vi.fn(async () => ({
      messages: [],
      cursor: "opaque-private-provider-checkpoint",
    }));
    const spies = t.module
      .get<EmailInboxPort>(CRM_EMAIL_INBOX_PORT, { each: true })
      .map((port) => vi.spyOn(port, "syncMailbox").mockImplementation(retrieve));
    try {
      await t.api
        .post("/crm/mailboxes/" + owner.mailboxId + "/sync")
        .set(owner.auth)
        .send({})
        .expect(403);
      expect(retrieve).not.toHaveBeenCalled();
      const request = input(owner, current);
      for (let replay = 0; replay < 2; replay++) {
        const response = await t.api
          .put("/crm/mailboxes/" + owner.mailboxId + "/policy")
          .set(owner.auth)
          .send(request)
          .expect(200);
        expect(CrmMailboxPolicyViewSchema.parse(response.body)).toMatchObject({
          enabled: true,
          version: 1,
        });
        expect(JSON.stringify(response.body)).not.toMatch(
          /credentialBinding|synthetic-token|secretEncrypted/
        );
      }
      const result = await t.api
        .post("/crm/mailboxes/" + owner.mailboxId + "/sync")
        .set(owner.auth)
        .send({})
        .expect(201);
      expect(result.body.mailbox.syncCursor).toBeNull();
      expect(retrieve).toHaveBeenCalledTimes(1);
      expect(
        await t.db.client.outboxEvent.count({
          where: { tenantId: owner.tenantId, eventType: "crm.mailbox.policy.changed" },
        })
      ).toBe(1);
    } finally {
      spies.forEach((spy) => spy.mockRestore());
    }
  });
  it("requires renewed approval after credentials change and supports pausing", async () => {
    const owner = await create("crm-mail-rotation");
    await t.api
      .put("/crm/mailboxes/" + owner.mailboxId + "/policy")
      .set(owner.auth)
      .send(input(owner, await get(owner)))
      .expect(200);
    await t.api
      .patch("/integrations/connections/" + owner.connectionId)
      .set(owner.auth)
      .send({ secret: "rotated-synthetic-token" })
      .expect(200);
    const rotated = await get(owner);
    expect(rotated.requiresReapproval).toBe(true);
    await t.api
      .post("/crm/mailboxes/" + owner.mailboxId + "/sync")
      .set(owner.auth)
      .send({})
      .expect(403);
    await t.api
      .put("/crm/mailboxes/" + owner.mailboxId + "/policy")
      .set(owner.auth)
      .send({
        ...input(owner, rotated, "pause"),
        enabled: false,
      })
      .expect(200);
    expect((await get(owner)).enabled).toBe(false);
  });
  it("rejects foreign scopes and unapproved/blocked sends before provider execution", async () => {
    const owner = await create("crm-mail-send-guard"),
      foreign = await create("crm-mail-foreign");
    await t.api
      .get("/crm/mailboxes/" + owner.mailboxId + "/policy")
      .set(foreign.auth)
      .expect(404);
    await t.api
      .post("/crm/mailboxes")
      .set(owner.auth)
      .send({
        workspaceId: foreign.workspaceId,
        integrationConnectionId: owner.connectionId,
        address: "spoof@example.test",
      })
      .expect(403);
    await t.api
      .put("/crm/mailboxes/" + owner.mailboxId + "/policy")
      .set(owner.auth)
      .send({
        ...input(owner, await get(owner)),
        blockedRecipients: ["BLOCKED@example.test"],
      })
      .expect(200);
    const send = vi.fn(async () => ({ providerMessageId: "synthetic" }));
    const spies = t.module
      .get<EmailSendPort>(CRM_EMAIL_SEND_PORT, { each: true })
      .map((port) => vi.spyOn(port, "send").mockImplementation(send));
    try {
      await t.api
        .post("/crm/mailboxes/" + owner.mailboxId + "/send")
        .set(owner.auth)
        .send({
          to: ["allowed@example.test"],
          subject: "Unapproved",
        })
        .expect(400);
      await t.api
        .post("/crm/mailboxes/" + owner.mailboxId + "/send")
        .set(owner.auth)
        .send({
          to: ["blocked@example.test"],
          subject: "Blocked",
          approved: true,
          idempotencyKey: "blocked",
        })
        .expect(403);
      expect(send).not.toHaveBeenCalled();
    } finally {
      spies.forEach((spy) => spy.mockRestore());
    }
  });
  it("isolates credential configuration by workspace and separates reading from managing", async () => {
    const owner = await create("crm-mail-credential-scope");
    const { workspace } = await t.module.get(CreateWorkspaceUseCase).execute({
      tenantId: owner.tenantId,
      userId: owner.userId,
      name: "Other connection scope",
      kind: "COMPANY",
    });
    const otherAuth = { ...owner.auth, "X-Workspace-Id": workspace.id };
    const other = (
      await t.api
        .post("/integrations/connections")
        .set(otherAuth)
        .send({
          workspaceId: workspace.id,
          kind: "google_gmail",
          authMethod: "oauth2",
          secret: "other-synthetic",
        })
        .expect(201)
    ).body as { connection: { id: string } };
    await t.api
      .get("/integrations/connections")
      .set(owner.auth)
      .query({ workspaceId: workspace.id })
      .expect(403);
    await t.api
      .patch("/integrations/connections/" + other.connection.id)
      .set(owner.auth)
      .send({ status: "disabled" })
      .expect(404);
    await t.api
      .post("/integrations/connections/" + other.connection.id + "/test")
      .set(owner.auth)
      .send({})
      .expect(404);
    await t.api
      .post("/integrations/connections")
      .set(owner.auth)
      .send({
        workspaceId: workspace.id,
        kind: "google_gmail",
        authMethod: "oauth2",
        secret: "spoofed",
      })
      .expect(403);
    const member = await t.db.client.membership.findUniqueOrThrow({
      where: { id: owner.membershipId },
    });
    await t.module
      .get<RolePermissionGrantRepositoryPort>(ROLE_PERMISSION_GRANT_REPOSITORY_TOKEN)
      .replaceAll(owner.tenantId, member.roleId, [
        { key: "settings.integrations.read", effect: "ALLOW" },
      ]);
    await t.api.get("/integrations/connections").set(owner.auth).expect(200);
    await t.api
      .patch("/integrations/connections/" + owner.connectionId)
      .set(owner.auth)
      .send({ secret: "not-authorized" })
      .expect(403);
    await t.api
      .post("/integrations/connections/" + owner.connectionId + "/test")
      .set(owner.auth)
      .send({})
      .expect(403);
  });
  it("rolls back policy version and facts after audit failure before replay", async () => {
    const owner = await create("crm-mail-policy-rollback"),
      request = input(owner, await get(owner));
    const spies = t.module.get<AuditPort>(AUDIT_PORT, { each: true }).map((audit) => {
      const log = audit.log.bind(audit);
      return vi.spyOn(audit, "log").mockImplementation(async (event, tx) => {
        if (event.action === "crm.mailbox.policy.changed")
          throw new Error("Synthetic policy audit outage");
        return log(event, tx);
      });
    });
    try {
      await t.api
        .put("/crm/mailboxes/" + owner.mailboxId + "/policy")
        .set(owner.auth)
        .send(request)
        .expect(500);
    } finally {
      spies.forEach((spy) => spy.mockRestore());
    }
    expect((await get(owner)).version).toBe(0);
    await t.api
      .put("/crm/mailboxes/" + owner.mailboxId + "/policy")
      .set(owner.auth)
      .send(request)
      .expect(200);
    expect((await get(owner)).version).toBe(1);
  });
});
