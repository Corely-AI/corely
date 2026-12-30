import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { canonicalSupportMessageId, chooseSupportThread } from "../domain/support-email-thread";
import { normalizeSupportEmail } from "../infrastructure/support-email/resend-support-email-provider";

describe("support mail normalization", () => {
  const id = randomUUID();
  const message = {
    object: "email",
    id,
    from: "Synthetic Contact <customer@example.invalid>",
    created_at: "2026-12-29T11:00:00+01:00",
    subject: "",
    text: null,
    html: '<p>Xin chào &amp; cảm ơn</p><p><img src="https://images.example.invalid/external">Mehr Text</p>',
    message_id: "<message@Example.Invalid>",
    received_for: ["arbitrary@example.invalid"],
    reply_to: ["reply@example.invalid"],
    authentication: { dmarc: "pass" },
    headers: {
      From: "Synthetic Contact <customer@example.invalid>",
      "In-Reply-To": "<original@Example.Invalid>",
      References: "<original@example.invalid>",
    },
    attachments: [],
  };
  it("uses the provider sender, ID and timestamp, strips HTML, and keeps UTF-8 text", () => {
    expect(normalizeSupportEmail(message, id)).toMatchObject({
      from: { email: "customer@example.invalid", name: "Synthetic Contact" },
      sentAt: "2026-12-29T10:00:00.000Z",
      subject: "",
      body: "Xin chào & cảm ơn\nMehr Text",
      messageId: "<message@example.invalid>",
      senderVerified: true,
      references: ["<original@example.invalid>"],
      referenced: true,
    });
  });

  it("does not accept an unverified sender and records automation without delivering it", () => {
    const suspicious = normalizeSupportEmail(
      {
        ...message,
        authentication: null,
        headers: { "Authentication-Results": "dmarc=pass" },
      },
      id
    );
    expect(suspicious).toMatchObject({
      senderVerified: false,
      quarantineReason: "SENDER_UNVERIFIED",
    });
    expect(
      normalizeSupportEmail(
        {
          ...message,
          headers: { "Auto-Submitted": "auto-replied" },
        },
        id
      ).quarantineReason
    ).toBe("AUTOMATED_MESSAGE");
    expect(() => normalizeSupportEmail(message, randomUUID())).toThrow("Invalid support email");
  });

  it("isolates unknown, conflicting and colliding references", () => {
    expect(canonicalSupportMessageId("<Ref@EXAMPLE.INVALID>")).toBe("<Ref@example.invalid>");
    const grave = String.fromCharCode(96);
    expect(canonicalSupportMessageId("<Example/" + grave + "Ref@EXAMPLE.INVALID>")).toBe(
      "<Example/" + grave + "Ref@example.invalid>"
    );
    expect(canonicalSupportMessageId("invalid reference")).toBeNull();
    expect(
      chooseSupportThread({ referenced: false, candidates: [], messageIdAlreadyUsed: false })
    ).toEqual({ kind: "new" });
    expect(
      chooseSupportThread({ referenced: true, candidates: [], messageIdAlreadyUsed: false })
    ).toMatchObject({ reason: "THREAD_UNRESOLVED" });
    expect(
      chooseSupportThread({
        referenced: true,
        candidates: ["one", "two"],
        messageIdAlreadyUsed: false,
      })
    ).toMatchObject({ reason: "THREAD_AMBIGUOUS" });
    expect(
      chooseSupportThread({ referenced: true, candidates: ["one"], messageIdAlreadyUsed: true })
    ).toMatchObject({ reason: "MESSAGE_ID_COLLISION" });
  });

  it("keeps Unicode valid when the subject, name, filename or body reaches its limit", () => {
    const short = "ế".repeat(159);
    const medium = "界".repeat(149);
    const long = "ế".repeat(19_999);
    const result = normalizeSupportEmail(
      {
        ...message,
        from: short + "🙂 <customer@example.invalid>",
        headers: {},
        subject: short + "🙂",
        text: long + "🙂",
        attachments: [
          { id: randomUUID(), filename: medium + "🙂", size: 12, content_type: "image/png" },
        ],
      },
      id
    );
    expect(result).toMatchObject({
      from: { name: short },
      subject: short,
      body: long,
      attachments: [{ filename: medium }],
    });
  });

  it("quarantines reference overflow before retaining any references", () => {
    for (const header of [
      "<original@example.invalid> ".repeat(51),
      "<original@example.invalid> " + "x".repeat(16_000),
    ]) {
      expect(
        normalizeSupportEmail({ ...message, headers: { References: header } }, id)
      ).toMatchObject({
        referenced: true,
        references: [],
        quarantineReason: "THREAD_REFERENCES_EXCEEDED",
      });
    }
  });

  it("keeps ordinary screenshots after inline images and marks metadata overflow", () => {
    const inlineImages = Array.from({ length: 20 }, () => ({
      id: randomUUID(),
      size: 12,
      content_type: "image/png",
      content_disposition: "Inline; filename=inline.png",
    }));
    const screenshots = Array.from({ length: 21 }, () => ({
      id: randomUUID(),
      size: 12,
      content_type: "image/png",
      content_disposition: "Attachment",
      content_id: "explicit-attachment",
    }));
    const result = normalizeSupportEmail(
      { ...message, attachments: [...inlineImages, ...screenshots] },
      id
    );
    expect(result.attachmentsOverflow).toBe(true);
    expect(result.attachments.map(({ id }) => id)).toEqual(
      screenshots.slice(0, 20).map(({ id }) => id)
    );
  });
});
