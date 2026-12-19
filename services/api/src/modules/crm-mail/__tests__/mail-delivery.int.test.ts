import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { ExternalServiceError } from "@corely/kernel";
import { CrmMailDeliveryReceiptSchema } from "@corely/contracts";
import {
  createImportTestContext,
  type ImportTestContext,
} from "../../crm/__tests__/crm-import-test-context";
import { CrmMailModule } from "../crm-mail.module";
import { CRM_EMAIL_SEND_PORT, type EmailSendPort } from "../application/ports/email-send.port";
import {
  CRM_MAILBOX_REPOSITORY_PORT,
  type CrmMailboxRepositoryPort,
} from "../application/ports/crm-mailbox-repository.port";
import {
  MAIL_DELIVERY_RECEIPT_PORT,
  type MailDeliveryReceiptPort,
} from "../application/ports/mail-delivery-receipt.port";
import { CLOCK_PORT_TOKEN, type ClockPort } from "../../../shared/ports/clock.port";
import { createMailboxFixture } from "./mail-test-helpers";
vi.setConfig({ hookTimeout: 120_000, testTimeout: 120_000 });
describe("CRM durable approved mail delivery (PostgreSQL)", () => {
  let t: ImportTestContext;
  beforeAll(async () => {
    t = await createImportTestContext([CrmMailModule]);
  });
  afterAll(async () => {
    await t?.close();
  });
  const payload = (idempotencyKey: string) => ({
    to: ["private-recipient@example.test"],
    subject: "private-subject-marker",
    text: "private-body-marker",
    idempotencyKey,
    approved: true,
  });
  type Owner = Awaited<ReturnType<typeof createMailboxFixture>>;
  const post = (owner: Owner, action: string, body: object) =>
    t.api
      .post("/crm/mailboxes/" + owner.mailboxId + "/" + action)
      .set(owner.auth)
      .send(body);
  const ports = <T>(token: string) => [...new Set(t.module.get<T>(token, { each: true }))];
  function sender(implementation: EmailSendPort["send"]) {
    return ports<EmailSendPort>(CRM_EMAIL_SEND_PORT).map((port) =>
      vi.spyOn(port, "send").mockImplementation(implementation)
    );
  }
  it("records once, replays without another send, and keeps content out of receipt facts", async () => {
    const owner = await createMailboxFixture(t, "mail-once");
    const send = vi.fn(async () => ({ providerMessageId: "provider-once" })),
      spies = sender(send);
    try {
      const review = CrmMailDeliveryReceiptSchema.parse(
        (await post(owner, "review", payload("one")).expect(201)).body
      );
      expect(review).toMatchObject({ state: "PREPARED", attempts: 0 });
      const first = await post(owner, "send", {
        ...payload("one"),
        expectedReceiptVersion: review.version,
      }).expect(201);
      expect(first.body.receipt).toMatchObject({ state: "RECORDED", attempts: 1 });
      const replay = await post(owner, "send", {
        ...payload("one"),
        expectedReceiptVersion: review.version,
      }).expect(201);
      expect(replay.body.message.id).toBe(first.body.message.id);
      expect(send).toHaveBeenCalledTimes(1);
      expect(first.body.message.bcc).toEqual([]);
      await post(owner, "send", { ...payload("one"), text: "different" }).expect(409);
      expect(send).toHaveBeenCalledTimes(1);
      const facts = await t.db.client.outboxEvent.findMany({
        where: { tenantId: owner.tenantId, eventType: "crm.mail.delivery.changed" },
      });
      expect(facts.length).toBe(4);
      expect(JSON.stringify(facts)).not.toMatch(
        /private-body-marker|private-subject-marker|private-recipient/
      );
      const store = ports<MailDeliveryReceiptPort>(MAIL_DELIVERY_RECEIPT_PORT)[0];
      const receipt = await store.get(
        {
          tenantId: owner.tenantId,
          workspaceId: owner.workspaceId,
          mailboxId: owner.mailboxId,
          userId: owner.userId,
        },
        review.id
      );
      expect(JSON.stringify(receipt)).not.toMatch(
        /private-body-marker|private-subject-marker|private-recipient/
      );
    } finally {
      spies.forEach((spy) => spy.mockRestore());
    }
  });
  it("recovers provider acknowledgement after mailbox recording fails without resending", async () => {
    const owner = await createMailboxFixture(t, "mail-recover");
    const send = vi.fn(async () => ({ providerMessageId: "provider-recover" })),
      spies = sender(send);
    const broken = ports<CrmMailboxRepositoryPort>(CRM_MAILBOX_REPOSITORY_PORT).map((port) =>
      vi
        .spyOn(port, "createOutgoingMessage")
        .mockRejectedValue(new Error("synthetic storage failure"))
    );
    try {
      await post(owner, "send", payload("recover")).expect(500);
      const status = (
        await post(owner, "delivery-status", { idempotencyKey: "recover" }).expect(201)
      ).body;
      expect(status).toMatchObject({ state: "ACCEPTED", canRetry: true });
      broken.forEach((spy) => spy.mockRestore());
      const replay = await post(owner, "send", payload("recover")).expect(201);
      expect(replay.body.receipt.state).toBe("RECORDED");
      expect(send).toHaveBeenCalledTimes(1);
    } finally {
      broken.forEach((spy) => spy.mockRestore());
      spies.forEach((spy) => spy.mockRestore());
    }
  });
  it("does not resend Gmail when the provider outcome is uncertain", async () => {
    const owner = await createMailboxFixture(t, "mail-gmail", "google_gmail");
    const send = vi.fn(async (...[, options]: Parameters<EmailSendPort["send"]>) => {
        options?.onSubmit?.();
        throw new Error("synthetic response lost");
      }),
      spies = sender(send);
    try {
      await post(owner, "send", payload("gmail")).expect(409);
      const status = (await post(owner, "delivery-status", { idempotencyKey: "gmail" }).expect(201))
        .body;
      expect(status).toMatchObject({ state: "UNCERTAIN", canRetry: false, attempts: 1 });
      await post(owner, "send", {
        ...payload("gmail"),
        expectedReceiptVersion: status.version,
      }).expect(409);
      expect(send).toHaveBeenCalledTimes(1);
    } finally {
      spies.forEach((spy) => spy.mockRestore());
    }
  });
  it("keeps a Gmail send retryable under its key when it fails before reaching the provider", async () => {
    const owner = await createMailboxFixture(t, "mail-gmail-refresh", "google_gmail");
    let refreshFails = true;
    const send = vi.fn(async (...[, options]: Parameters<EmailSendPort["send"]>) => {
        if (refreshFails) {
          // For example the access-token refresh failed: nothing was submitted.
          throw new ExternalServiceError("Gmail could not refresh access. Try again shortly.");
        }
        options?.onSubmit?.();
        return { providerMessageId: "provider-after-refresh" };
      }),
      spies = sender(send);
    try {
      const failed = await post(owner, "send", payload("gmail-refresh"));
      expect(failed.status).toBeGreaterThanOrEqual(500);
      const status = (
        await post(owner, "delivery-status", { idempotencyKey: "gmail-refresh" }).expect(201)
      ).body;
      expect(status).toMatchObject({ state: "PREPARED", canRetry: true, attempts: 0 });
      refreshFails = false;
      const retried = await post(owner, "send", payload("gmail-refresh")).expect(201);
      expect(retried.body.receipt).toMatchObject({ state: "RECORDED", attempts: 1 });
      expect(send).toHaveBeenCalledTimes(2);
    } finally {
      spies.forEach((spy) => spy.mockRestore());
    }
  });
  it("retries an uncertain Resend attempt with the same provider key and one provider effect", async () => {
    const owner = await createMailboxFixture(t, "mail-resend");
    const effects = new Set<string>();
    const send = vi.fn(async (...[input, options]: Parameters<EmailSendPort["send"]>) => {
        options?.onSubmit?.();
        effects.add(input.idempotencyKey ?? "");
        if (effects.size === 1 && send.mock.calls.length === 1)
          throw new Error("synthetic response lost");
        return { providerMessageId: "provider-deduplicated" };
      }),
      spies = sender(send);
    try {
      await post(owner, "send", payload("resend")).expect(409);
      const status = (
        await post(owner, "delivery-status", { idempotencyKey: "resend" }).expect(201)
      ).body;
      expect(status).toMatchObject({ state: "UNCERTAIN", canRetry: true });
      const replay = await post(owner, "send", {
        ...payload("resend"),
        expectedReceiptVersion: status.version,
      }).expect(201);
      expect(replay.body.receipt).toMatchObject({ state: "RECORDED", attempts: 2 });
      expect(send).toHaveBeenCalledTimes(2);
      expect(effects.size).toBe(1);
    } finally {
      spies.forEach((spy) => spy.mockRestore());
    }
  });
  it("rejects concurrent delivery while the first provider call owns the lease", async () => {
    const owner = await createMailboxFixture(t, "mail-concurrent");
    let release!: () => void, entered!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const send = vi.fn(async () => {
        entered();
        await gate;
        return { providerMessageId: "provider-concurrent" };
      }),
      spies = sender(send);
    try {
      const first = post(owner, "send", payload("concurrent"))
        .expect(201)
        .then((response) => response);
      await started;
      try {
        await post(owner, "send", payload("concurrent")).expect(409);
        expect(send).toHaveBeenCalledTimes(1);
      } finally {
        release();
      }
      expect((await first).body.receipt.state).toBe("RECORDED");
    } finally {
      release();
      spies.forEach((spy) => spy.mockRestore());
    }
  });
  it("does not resend Gmail when acknowledgement storage fails after provider acceptance", async () => {
    const owner = await createMailboxFixture(t, "mail-ack-storage", "google_gmail");
    const send = vi.fn(async () => ({ providerMessageId: "accepted-but-not-stored" })),
      spies = sender(send);
    const broken = ports<MailDeliveryReceiptPort>(MAIL_DELIVERY_RECEIPT_PORT).map((port) => {
      const save = port.save.bind(port);
      return vi.spyOn(port, "save").mockImplementation(async (scope, receipt, tx) => {
        if (receipt.state === "ACCEPTED")
          throw new Error("synthetic acknowledgement storage failure");
        return save(scope, receipt, tx);
      });
    });
    try {
      await post(owner, "send", payload("ack-failure")).expect(409);
      const status = (
        await post(owner, "delivery-status", { idempotencyKey: "ack-failure" }).expect(201)
      ).body;
      expect(status).toMatchObject({ state: "UNCERTAIN", canRetry: false });
      broken.forEach((spy) => spy.mockRestore());
      await post(owner, "send", payload("ack-failure")).expect(409);
      expect(send).toHaveBeenCalledTimes(1);
    } finally {
      broken.forEach((spy) => spy.mockRestore());
      spies.forEach((spy) => spy.mockRestore());
    }
  });
  it("expires the review before contacting the provider and isolates status from other tenants", async () => {
    const owner = await createMailboxFixture(t, "mail-expiry"),
      foreign = await createMailboxFixture(t, "mail-foreign");
    const send = vi.fn(async () => ({ providerMessageId: "must-not-send" })),
      spies = sender(send);
    const review = (await post(owner, "review", payload("expire")).expect(201)).body;
    const now = new Date(Date.parse(review.expiresAt) + 1);
    const clocks = ports<ClockPort>(CLOCK_PORT_TOKEN).map((clock) =>
      vi.spyOn(clock, "now").mockReturnValue(now)
    );
    try {
      const status = (
        await post(owner, "delivery-status", { idempotencyKey: "expire" }).expect(201)
      ).body;
      expect(status).toMatchObject({ state: "EXPIRED", canRetry: false });
      await post(owner, "send", payload("expire")).expect(409);
      await t.api
        .post("/crm/mailboxes/" + owner.mailboxId + "/delivery-status")
        .set(foreign.auth)
        .send({ idempotencyKey: "expire" })
        .expect(404);
      expect(send).not.toHaveBeenCalled();
    } finally {
      clocks.forEach((spy) => spy.mockRestore());
      spies.forEach((spy) => spy.mockRestore());
    }
  });
});
