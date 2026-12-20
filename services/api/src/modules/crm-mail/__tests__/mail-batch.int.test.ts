import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  CrmIdentityPageSchema,
  CrmMailBatchPreviewSchema,
  CrmMailBatchSchema,
  CrmSegmentDetailSchema,
  CrmSuppressionPageSchema,
  crmContactFilterToQuery,
  type CrmContactFilterInput,
} from "@corely/contracts";
import {
  createImportTestContext,
  type ImportTestContext,
} from "../../crm/__tests__/crm-import-test-context";
import { CLOCK_PORT_TOKEN, type ClockPort } from "../../../shared/ports/clock.port";
import { CustomizationService } from "../../customization/public";
import { CrmMailModule } from "../crm-mail.module";
import { CRM_EMAIL_SEND_PORT, type EmailSendPort } from "../application/ports/email-send.port";
import {
  MAIL_BATCH_REPOSITORY,
  type MailBatchRepositoryPort,
} from "../application/ports/mail-batch-repository.port";
import { MailBatchService } from "../application/services/mail-batch.service";
import { MailAudienceEventsService } from "../application/services/mail-audience-events.service";
import { UnsubscribeLinkService } from "../application/services/unsubscribe-link.service";
import { createMailboxFixture } from "./mail-test-helpers";

vi.hoisted(() => {
  // EnvModule validates at import time, so these must be set before the modules load.
  process.env.CRM_MAIL_UNSUBSCRIBE_SECRET = "ab".repeat(32);
  process.env.API_BASE_URL = "https://api.example.test";
});
vi.setConfig({ hookTimeout: 120_000, testTimeout: 120_000 });

describe("CRM segments, email permission and batch email (PostgreSQL)", () => {
  let t: ImportTestContext;
  let owner: Awaited<ReturnType<typeof createMailboxFixture>>;
  const ids: Record<string, string> = {};

  beforeAll(async () => {
    t = await createImportTestContext([CrmMailModule]);
    owner = await createMailboxFixture(t, "crm-batch");
    const plan = await t.module.get(CustomizationService).createCustomField(owner.tenantId, null, {
      tenantId: owner.tenantId,
      entityType: "party",
      key: "plan",
      label: "Plan",
      type: "TEXT",
      required: false,
      isIndexed: false,
    });
    const people = [
      ["ann", "Ann", "ann@example.test", ["coach"], "pro"],
      ["ben", "Ben", "ben@example.test", ["coach"], "pro"],
      ["cat", "Cat", "cat@example.test", ["coach", "vip"], "pro"],
      ["dan", "Dan", undefined, ["coach"], "pro"],
      ["eve", "Eve", "eve@example.test", ["coach"], "free"],
      ["fay", "Fay", "fay@example.test", ["other"], "pro"],
    ] as const;
    for (const [key, firstName, email, tags, value] of people) {
      const created = await t.api
        .post("/crm/identities")
        .set(owner.auth)
        .set("X-Idempotency-Key", "person-" + key)
        .send({
          kind: "INDIVIDUAL",
          displayName: firstName + " Example",
          firstName,
          lastName: "Example",
          ...(email ? { email } : {}),
          tags: [...tags],
          customFieldValues: { [plan.id]: value },
        })
        .expect(201);
      ids[key] = (created.body as { id: string }).id;
    }
  });

  afterAll(async () => {
    await t?.close();
  });

  const coaches: CrmContactFilterInput = {
    kind: "INDIVIDUAL",
    tags: ["coach"],
    fields: [{ key: "plan", value: "pro" }],
  };
  const list = async (filter: CrmContactFilterInput) => {
    const query = crmContactFilterToQuery(filter);
    query.set("count", "true");
    return CrmIdentityPageSchema.parse(
      (
        await t.api
          .get("/crm/identities?" + query.toString())
          .set(owner.auth)
          .expect(200)
      ).body
    );
  };
  const names = (page: { items: Array<{ firstName?: string | null }> }) =>
    page.items.map((item) => item.firstName).sort();
  const setPermission = (id: string, basis: string, key: string, reason = "Signed up at event") =>
    t.api
      .put("/crm/identities/" + id + "/email-permission")
      .set(owner.auth)
      .send({ basis, source: "Spring fair", reason, idempotencyKey: key });
  const senders = () => [
    ...new Set(t.module.get<EmailSendPort>(CRM_EMAIL_SEND_PORT, { each: true })),
  ];
  const audits = (action: string) =>
    t.db.client.auditLog.findMany({ where: { tenantId: owner.tenantId, action } });

  it("filters contacts by tag, custom field and permission with a total count", async () => {
    const page = await list(coaches);
    expect(page.total).toBe(4);
    expect(names(page)).toEqual(["Ann", "Ben", "Cat", "Dan"]);
    expect(names(await list({ ...coaches, tags: ["coach", "vip"], tagMatch: "all" }))).toEqual([
      "Cat",
    ]);
    await t.api.get("/crm/identities?kind=INDIVIDUAL&field=missing=1").set(owner.auth).expect(400);
  });

  it("records permission basis with a required reason and audits each change", async () => {
    await setPermission(ids.ann, "OPT_IN", "p-ann", "").expect(400);
    await setPermission(ids.ann, "OPT_IN", "p-ann").expect(200);
    await setPermission(ids.ann, "OPT_IN", "p-ann").expect(200);
    await setPermission(ids.cat, "EXISTING_CUSTOMER", "p-cat").expect(200);
    await setPermission(ids.dan, "OPT_IN", "p-dan").expect(200);
    const shown = await t.api
      .get("/crm/identities/" + ids.ann + "/email-permission")
      .set(owner.auth)
      .expect(200);
    expect(shown.body).toMatchObject({ basis: "OPT_IN", source: "Spring fair" });
    expect(await audits("crm.email_permission.changed")).toHaveLength(3);
    expect(names(await list({ ...coaches, permission: ["NONE"] }))).toEqual(["Ben"]);
    expect(names(await list({ ...coaches, permission: ["OPT_IN"] }))).toEqual(["Ann", "Dan"]);
  });

  let segmentId = "";
  it("saves a segment whose count matches the contact list", async () => {
    await t.api
      .post("/crm/suppressions")
      .set(owner.auth)
      .send({ email: "CAT@example.test", note: "Asked by phone", idempotencyKey: "s-cat" })
      .expect(201);
    const created = CrmSegmentDetailSchema.parse(
      (
        await t.api
          .post("/crm/segments")
          .set(owner.auth)
          .send({ name: "Pro coaches", filter: coaches, idempotencyKey: "seg" })
          .expect(201)
      ).body
    );
    segmentId = created.id;
    expect(created.count).toBe((await list(coaches)).total);
    expect(created.audience).toEqual({
      total: 4,
      emailable: 1,
      noEmail: 1,
      notPermitted: 1,
      suppressed: 1,
    });
    const listed = (await t.api.get("/crm/segments").set(owner.auth).expect(200)).body as {
      items: Array<{ id: string; count: number }>;
    };
    expect(listed.items).toEqual([expect.objectContaining({ id: segmentId, count: 4 })]);
  });

  let batchId = "";
  it("sends one message per permitted contact only after approval, skipping and counting the rest", async () => {
    const send = vi.fn<EmailSendPort["send"]>(async () => ({ providerMessageId: "pm-ann" }));
    const spies = senders().map((port) => vi.spyOn(port, "send").mockImplementation(send));
    try {
      const base = {
        mailboxId: owner.mailboxId,
        segmentId,
        subject: "Hello {{firstName}}",
        text: "Hi {{firstName|there}}, see you soon. Opt out here: {{unsubscribeUrl}}",
        html: "<p>Hi {{firstName|there}}, see you soon.</p>",
      };
      await t.api
        .post("/crm/mail-batches")
        .set(owner.auth)
        .send({ ...base, text: "{{plan}}", idempotencyKey: "bad" })
        .expect(400);
      const draft = CrmMailBatchSchema.parse(
        (
          await t.api
            .post("/crm/mail-batches")
            .set(owner.auth)
            .send({ ...base, idempotencyKey: "batch" })
            .expect(201)
        ).body
      );
      batchId = draft.id;
      expect(draft.status).toBe("DRAFT");
      const preview = CrmMailBatchPreviewSchema.parse(
        (
          await t.api
            .post("/crm/mail-batches/" + batchId + "/preview")
            .set(owner.auth)
            .send({})
            .expect(201)
        ).body
      );
      expect(preview.sample).toMatchObject({ to: "ann@example.test", subject: "Hello Ann" });
      expect(preview.sample?.text).toContain("Hi Ann, see you soon.");
      expect(preview.sample?.text).toContain(
        "https://api.example.test/crm-mail/unsubscribe?token="
      );
      expect(preview.sample?.text).not.toContain("Unsubscribe:");
      expect(preview.sample?.html).toContain(
        'href="https://api.example.test/crm-mail/unsubscribe?token='
      );
      expect(send).not.toHaveBeenCalled();

      const approve = (body: object) =>
        t.api
          .post("/crm/mail-batches/" + batchId + "/send")
          .set(owner.auth)
          .send(body);
      await approve({ idempotencyKey: "a1" }).expect(400);
      // Ann and Ben exchange eligibility while the emailable count stays at one.
      await setPermission(ids.ann, "NONE", "drift-ann").expect(200);
      await setPermission(ids.ben, "OPT_IN", "drift-ben").expect(200);
      await approve({
        approved: true,
        audienceFingerprint: preview.audienceFingerprint,
        idempotencyKey: "a2",
      }).expect(409);
      await setPermission(ids.ann, "OPT_IN", "restore-ann").expect(200);
      await setPermission(ids.ben, "NONE", "restore-ben").expect(200);
      const approved = CrmMailBatchSchema.parse(
        (
          await approve({
            approved: true,
            audienceFingerprint: preview.audienceFingerprint,
            idempotencyKey: "a3",
          }).expect(201)
        ).body
      );
      expect(approved.status).toBe("APPROVED");
      expect(approved.counts).toMatchObject({
        recipients: 4,
        pending: 1,
        skippedSuppressed: 1,
        skippedNotPermitted: 1,
        skippedNoEmail: 1,
      });
      expect(await audits("crm.mail.batch.approved")).toHaveLength(1);

      await t.module
        .get(MailBatchService)
        .dispatch(owner.tenantId, { workspaceId: owner.workspaceId, batchId });
      expect(send).toHaveBeenCalledTimes(1);
      for (const [message] of send.mock.calls) {
        expect(message.to).toEqual(["ann@example.test"]);
        expect(message.cc ?? []).toEqual([]);
        expect(message.bcc ?? []).toEqual([]);
        expect(message.headers?.["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click");
        expect(message.html).toContain(
          'href="https://api.example.test/crm-mail/unsubscribe?token='
        );
        expect(message.idempotencyKey).toMatch(/^crm-batch\//);
      }
      const done = CrmMailBatchSchema.parse(
        (
          await t.api
            .get("/crm/mail-batches/" + batchId)
            .set(owner.auth)
            .expect(200)
        ).body
      );
      expect(done.status).toBe("COMPLETED");
      expect(done.counts).toMatchObject({ sent: 1, pending: 0 });
    } finally {
      spies.forEach((spy) => spy.mockRestore());
    }
  });

  it("suppresses a hard bounce automatically and refuses the next send", async () => {
    const events = t.module.get(MailAudienceEventsService);
    await expect(
      events.recordResendEvent({
        type: "email.bounced",
        data: { email_id: "pm-ann", to: ["ann@example.test"], bounce: { type: "Permanent" } },
      })
    ).resolves.toBe("recorded");
    const report = CrmMailBatchSchema.parse(
      (
        await t.api
          .get("/crm/mail-batches/" + batchId)
          .set(owner.auth)
          .expect(200)
      ).body
    );
    expect(report.counts).toMatchObject({ sent: 1, bounced: 1 });
    const suppressions = CrmSuppressionPageSchema.parse(
      (await t.api.get("/crm/suppressions?q=ann").set(owner.auth).expect(200)).body
    );
    expect(suppressions.items).toEqual([
      expect.objectContaining({ email: "ann@example.test", reason: "HARD_BOUNCE" }),
    ]);
    await t.api
      .post("/crm/mailboxes/" + owner.mailboxId + "/send")
      .set(owner.auth)
      .send({
        to: ["Ann@Example.test"],
        subject: "Follow-up",
        text: "Hello",
        approved: true,
        idempotencyKey: "after-bounce",
      })
      .expect(403);
  });

  it("honors an unsubscribe link on every later CRM send in the workspace", async () => {
    const send = vi.fn<EmailSendPort["send"]>(async () => ({ providerMessageId: "pm-gus" }));
    const spies = senders().map((port) => vi.spyOn(port, "send").mockImplementation(send));
    try {
      const message = (key: string) => ({
        to: ["gus@example.test"],
        subject: "Hello",
        text: "Hello Gus",
        approved: true,
        idempotencyKey: key,
      });
      await t.api
        .post("/crm/mailboxes/" + owner.mailboxId + "/send")
        .set(owner.auth)
        .send(message("first"))
        .expect(201);
      expect(send.mock.calls[0][0].headers?.["List-Unsubscribe"]).toMatch(
        /^<https:\/\/api\.example\.test\/crm-mail\/unsubscribe\?token=/
      );
      const url = new URL(
        t.module.get(UnsubscribeLinkService).url({
          tenantId: owner.tenantId,
          workspaceId: owner.workspaceId,
          email: "gus@example.test",
        })!
      );
      const path = url.pathname + url.search;
      await t.api.get(path).expect(200);
      expect(
        await t.db.client.crmEmailSuppression.count({ where: { email: "gus@example.test" } })
      ).toBe(0);
      await t.api.post(path).type("form").send("List-Unsubscribe=One-Click").expect(200);
      await t.api.post("/crm-mail/unsubscribe?token=forged").expect(400);
      await t.api
        .post("/crm/mailboxes/" + owner.mailboxId + "/send")
        .set(owner.auth)
        .send(message("second"))
        .expect(403);
      expect(send).toHaveBeenCalledTimes(1);
    } finally {
      spies.forEach((spy) => spy.mockRestore());
    }
  });

  const approveBatchForTwoContacts = async (label: string, ratePerMinute: number) => {
    const contacts = new Map<string, string>();
    for (const name of ["first", "second"]) {
      const email = label + "-" + name + "@example.test";
      const result = await t.api
        .post("/crm/identities")
        .set(owner.auth)
        .set("X-Idempotency-Key", email)
        .send({ kind: "INDIVIDUAL", displayName: name, firstName: name, email, tags: [label] })
        .expect(201);
      const id = (result.body as { id: string }).id;
      contacts.set(email, id);
      await setPermission(id, "OPT_IN", email).expect(200);
    }

    const segment = CrmSegmentDetailSchema.parse(
      (
        await t.api
          .post("/crm/segments")
          .set(owner.auth)
          .send({
            name: label,
            filter: { kind: "INDIVIDUAL", tags: [label] },
            idempotencyKey: label,
          })
          .expect(201)
      ).body
    );
    const batch = CrmMailBatchSchema.parse(
      (
        await t.api
          .post("/crm/mail-batches")
          .set(owner.auth)
          .send({
            mailboxId: owner.mailboxId,
            segmentId: segment.id,
            subject: "Hello",
            text: "Hello",
            ratePerMinute,
            idempotencyKey: label,
          })
          .expect(201)
      ).body
    );
    const path = "/crm/mail-batches/" + batch.id;
    const preview = CrmMailBatchPreviewSchema.parse(
      (
        await t.api
          .post(path + "/preview")
          .set(owner.auth)
          .send({})
          .expect(201)
      ).body
    );
    expect(preview.audience.emailable).toBe(2);
    await t.api
      .post(path + "/send")
      .set(owner.auth)
      .send({
        approved: true,
        audienceFingerprint: preview.audienceFingerprint,
        idempotencyKey: label,
      })
      .expect(201);
    return {
      contacts,
      cancel: () =>
        t.api
          .post(path + "/cancel")
          .set(owner.auth)
          .send({ idempotencyKey: label })
          .expect(201),
      getBatch: async () =>
        CrmMailBatchSchema.parse((await t.api.get(path).set(owner.auth).expect(200)).body),
      dispatch: () =>
        t.module.get(MailBatchService).dispatch(owner.tenantId, {
          workspaceId: owner.workspaceId,
          batchId: batch.id,
        }),
      events: async () =>
        (
          await t.db.client.outboxEvent.findMany({
            where: { tenantId: owner.tenantId, eventType: "crm.mail.batch.dispatch" },
            orderBy: { availableAt: "asc" },
          })
        ).filter(
          ({ payloadJson }) => (JSON.parse(payloadJson) as { batchId: string }).batchId === batch.id
        ),
    };
  };

  it("keeps the next dispatch after a worker failure following a successful send", async () => {
    const batch = await approveBatchForTwoContacts("worker-recovery", 1);
    const send = vi.fn<EmailSendPort["send"]>(async () => ({ providerMessageId: "pm-recovery" }));
    const spies = senders().map((port) => vi.spyOn(port, "send").mockImplementation(send));
    let now = new Date();
    const clocks = [...new Set(t.module.get<ClockPort>(CLOCK_PORT_TOKEN, { each: true }))].map(
      (clock) => vi.spyOn(clock, "now").mockImplementation(() => now)
    );
    const countOpen = vi
      .spyOn(t.module.get<MailBatchRepositoryPort>(MAIL_BATCH_REPOSITORY), "openRecipients")
      .mockRejectedValueOnce(new Error("worker interrupted"));
    try {
      expect(await batch.events()).toHaveLength(1);
      await expect(batch.dispatch()).rejects.toThrow("worker interrupted");
      expect(send).toHaveBeenCalledTimes(1);
      const events = await batch.events();
      expect(events).toHaveLength(2);
      await expect(batch.dispatch()).resolves.toEqual({ sent: 0 });
      expect(send).toHaveBeenCalledTimes(1);
      now = new Date(events[1].availableAt.getTime() + 1);
      await expect(batch.dispatch()).resolves.toEqual({ sent: 1 });
      expect(new Set(send.mock.calls.map(([message]) => message.to[0])).size).toBe(2);
      expect(await batch.getBatch()).toMatchObject({
        status: "COMPLETED",
        counts: { sent: 2, pending: 0 },
      });
    } finally {
      countOpen.mockRestore();
      clocks.forEach((spy) => spy.mockRestore());
      spies.forEach((spy) => spy.mockRestore());
    }
  });

  it.each([
    ["suppression", "skippedSuppressed"],
    ["permission", "skippedNotPermitted"],
  ] as const)("rechecks %s after the previous send in the slice", async (change, skippedCount) => {
    const batch = await approveBatchForTwoContacts("mid-slice-" + change, 2);
    const send = vi.fn<EmailSendPort["send"]>(async ({ to }) => {
      const other = [...batch.contacts].find(([email]) => email !== to[0]);
      if (!other) {
        throw new Error("Missing test contact");
      }
      const [email, id] = other;
      if (change === "suppression") {
        await t.api
          .post("/crm/suppressions")
          .set(owner.auth)
          .send({
            email,
            note: "Opted out during dispatch",
            idempotencyKey: email,
          })
          .expect(201);
      } else {
        await setPermission(id, "NONE", "revoked-" + id).expect(200);
      }
      return { providerMessageId: "pm-mid-slice-" + change };
    });
    const spies = senders().map((port) => vi.spyOn(port, "send").mockImplementation(send));
    try {
      await expect(batch.dispatch()).resolves.toEqual({ sent: 1 });
      expect(send).toHaveBeenCalledTimes(1);
      expect(await batch.getBatch()).toMatchObject({
        status: "COMPLETED",
        counts: { sent: 1, [skippedCount]: 1 },
      });
    } finally {
      spies.forEach((spy) => spy.mockRestore());
    }
  });

  it("stops a claimed slice when the batch is canceled during the first provider call", async () => {
    const batch = await approveBatchForTwoContacts("mid-slice-cancel", 2);
    const send = vi.fn<EmailSendPort["send"]>(async () => {
      await batch.cancel();
      return { providerMessageId: "pm-before-cancel" };
    });
    const spies = senders().map((port) => vi.spyOn(port, "send").mockImplementation(send));
    try {
      await expect(batch.dispatch()).resolves.toEqual({ sent: 1 });
      expect(send).toHaveBeenCalledTimes(1);
      expect(await batch.getBatch()).toMatchObject({
        status: "CANCELED",
        counts: { sent: 1, canceled: 1, pending: 0 },
      });
    } finally {
      spies.forEach((spy) => spy.mockRestore());
    }
  });

  it("skips a previously approved address after the contact's primary email changes", async () => {
    const batch = await approveBatchForTwoContacts("changed-address", 2);
    const [oldAddress, partyId] = [...batch.contacts][0];
    await t.api
      .patch("/crm/identities/" + partyId)
      .set(owner.auth)
      .send({ email: "replacement@example.test" })
      .expect(200);
    const send = vi.fn<EmailSendPort["send"]>(async () => ({ providerMessageId: "pm-current" }));
    const spies = senders().map((port) => vi.spyOn(port, "send").mockImplementation(send));
    try {
      await expect(batch.dispatch()).resolves.toEqual({ sent: 1 });
      expect(send.mock.calls.map(([message]) => message.to[0])).toEqual(
        [...batch.contacts.keys()].filter((email) => email !== oldAddress)
      );
      expect(await batch.getBatch()).toMatchObject({
        status: "COMPLETED",
        counts: { sent: 1, skippedNotPermitted: 1 },
      });
    } finally {
      spies.forEach((spy) => spy.mockRestore());
    }
  });

  it("removes a suppression only with a reason, and audits it", async () => {
    const page = CrmSuppressionPageSchema.parse(
      (await t.api.get("/crm/suppressions?q=cat").set(owner.auth).expect(200)).body
    );
    const id = page.items[0].id;
    await t.api
      .post("/crm/suppressions/" + id + "/remove")
      .set(owner.auth)
      .send({ idempotencyKey: "r" })
      .expect(400);
    await t.api
      .post("/crm/suppressions/" + id + "/remove")
      .set(owner.auth)
      .send({ reason: "Asked to rejoin", idempotencyKey: "r" })
      .expect(201);
    expect(await audits("crm.suppression.removed")).toHaveLength(1);
  });
});
