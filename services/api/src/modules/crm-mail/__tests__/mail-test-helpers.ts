import { expect } from "vitest";
import { CrmMailboxPolicyViewSchema } from "@corely/contracts";
import type { ImportTestContext } from "../../crm/__tests__/crm-import-test-context";
export async function createMailboxFixture(
  t: ImportTestContext,
  label: string,
  kind: "resend" | "google_gmail" | "microsoft_graph_mail" = "resend"
) {
  return addMailboxFixture(t, await t.org(label), kind, "sales@example.test");
}

export async function addMailboxFixture(
  t: ImportTestContext,
  owner: Awaited<ReturnType<ImportTestContext["org"]>>,
  kind: "resend" | "google_gmail" | "microsoft_graph_mail",
  address: string,
  readable = true
) {
  const connection = (
    await t.api
      .post("/integrations/connections")
      .set(owner.auth)
      .send({
        workspaceId: owner.workspaceId,
        kind,
        authMethod: kind === "resend" ? "api_key" : "oauth2",
        secret: "synthetic-mail-test-secret",
        config: kind === "resend" ? { fromAddress: address } : {},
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
        address,
      })
      .expect(201)
  ).body as { mailbox: { id: string; providerKind: string } };
  expect(mailbox.mailbox.providerKind).toBe(kind);
  const mailboxId = mailbox.mailbox.id;
  const policy = CrmMailboxPolicyViewSchema.parse(
    (
      await t.api
        .get("/crm/mailboxes/" + mailboxId + "/policy")
        .set(owner.auth)
        .expect(200)
    ).body
  );
  await t.api
    .put("/crm/mailboxes/" + mailboxId + "/policy")
    .set(owner.auth)
    .send({
      expectedVersion: policy.version,
      connectionVersion: policy.connectionVersion,
      confirmed: true,
      idempotencyKey: "grant",
      enabled: true,
      readerUserIds: readable ? [owner.userId] : [],
      senderUserIds: [owner.userId],
      blockedRecipients: [],
      allowRecordSharing: false,
      syncSince: null,
    })
    .expect(200);
  return { ...owner, mailboxId, connectionId: connection.connection.id };
}
