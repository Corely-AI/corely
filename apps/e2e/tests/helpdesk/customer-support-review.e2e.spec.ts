import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import {
  CustomerSupportDetailSchema,
  CustomerSupportPermissions,
  CustomerSupportReviewRevisionSchema,
  CustomerSupportReviewViewSchema,
} from "@corely/contracts";
import { expect, test } from "@playwright/test";
import { getPrisma } from "../directory/helpers/db";
import { buildAuthHeaders } from "../helpers/auth";
import { helpdeskFixture, openAs } from "./helpdesk-fixture";

const queue = "/support/customers";
const customer = "customer@example.invalid";
const original = "Open Schedule and select the booking to review its history.";
const edited = "Open Schedule, select the booking, then choose Activity to see its history.";
const evidence = "Synthetic finding: booking activity is available from the booking details.";
const seedPath = process.env.SUPPORT_REVIEW_E2E_SEED_FILE;

test.skip(!seedPath, "Use only the dedicated local proposal browser fixture");
test.setTimeout(120_000);
test("review, recover a stale draft, return for investigation and confirm the exact edited email", async ({
  browser,
  request,
  baseURL,
}, testInfo) => {
  if (
    process.env.API_URL !== "http://127.0.0.1:3991" ||
    baseURL !== "http://127.0.0.1:7991" ||
    !process.env.DATABASE_URL ||
    new URL(process.env.DATABASE_URL).host !== "127.0.0.1:6991" ||
    new URL(process.env.DATABASE_URL).pathname !== "/helpdesk_test_991" ||
    !seedPath
  ) {
    throw new Error("Review browser evidence requires the dedicated local 991 stack");
  }
  const seeded = JSON.parse(await readFile(seedPath, "utf8")) as Parameters<
    typeof helpdeskFixture
  >[1];
  if (!seeded) throw new Error("Missing synthetic reviewer workspace");
  const fixture = await helpdeskFixture(request, seeded);
  const reviewer = await fixture.addEmployee("Synthetic Reviewer");
  const otherReviewer = await fixture.addEmployee("Synthetic Second Reviewer");
  const prisma = getPrisma();
  const { tenantId, roleId } = await prisma.membership.findFirstOrThrow({
    where: { userId: reviewer.userId, tenantId: seeded.tenant.id },
  });
  const workspaceId = seeded.workspace.id;
  await prisma.rolePermissionGrant.createMany({
    data: Object.values(CustomerSupportPermissions).map((permissionKey) => ({
      tenantId,
      roleId,
      permissionKey,
      effect: "ALLOW" as const,
    })),
  });
  async function settings(replyProposalsEnabled: boolean) {
    expect(
      (
        await fixture.call(fixture.agent.auth, "PUT", `${queue}/settings`, {
          enabled: true,
          reviewerUserIds: [reviewer.userId, otherReviewer.userId],
          responseTargetHours: 8,
          replyProposalsEnabled,
        })
      ).status
    ).toBe(200);
  }
  await settings(true);
  const defaultCc = "default-copy@example.invalid";
  const reviewerCc = "reviewer-copy@example.invalid";
  const emailSettings = "/support-email/settings";
  const currentSettings = await fixture.call(fixture.agent.auth, "GET", emailSettings);
  expect(currentSettings.status).toBe(200);
  const configured = await request.patch(`${process.env.API_URL}${emailSettings}`, {
    headers: buildAuthHeaders(fixture.agent.auth),
    data: {
      action: "set-default-cc",
      expectedRevision: currentSettings.body.revision,
      defaultCc: [defaultCc],
    },
  });
  expect(configured.status()).toBe(200);

  // Model the accepted mail and trusted CLI submission here. Their supported entry points have
  // separate PostgreSQL tests. Every browser review and approval below uses the real API.
  async function seedConversation(title: string, outcome: "DRAFT" | "NEEDS_INVESTIGATION") {
    const result = await fixture.call(reviewer.auth, "POST", `${queue}/tickets`, {
      title,
      description: "Where can I see the history of this booking?",
      contact: { email: customer },
      idempotencyKey: randomUUID(),
    });
    expect(result.status).toBeLessThan(300);
    const { ticket } = CustomerSupportDetailSchema.parse(result.body);
    const message = `<${randomUUID()}@example.invalid>`;
    const updatedAt = new Date().toISOString();
    const pointer = {
      revision: 1,
      ticketVersion: ticket.version,
      state: outcome === "DRAFT" ? "AWAITING_REVIEW" : "NEEDS_INVESTIGATION",
      updatedAt,
    };
    const value = CustomerSupportReviewRevisionSchema.parse({
      ...pointer,
      proposal: {
        evidence: {
          summary: evidence,
          confidence: "MEDIUM",
          sourceRevision: "abcdef1234567890",
          investigatedAt: updatedAt,
          missingFacts: ["Whether the booking is still open"],
          sources: [{ path: "apps/synthetic/booking.ts", line: 42 }],
        },
        agentId: "synthetic-agent",
        originalBody: outcome === "DRAFT" ? original : null,
        editedBody: null,
        language: outcome === "DRAFT" ? "en" : null,
        reason: outcome === "NEEDS_INVESTIGATION" ? "The customer role is unclear." : null,
      },
      instructions: null,
      replyId: null,
      disposition: null,
    });
    await prisma.$transaction([
      prisma.issue.update({ where: { id: ticket.id }, data: { supportChannel: "EMAIL" } }),
      prisma.supportEmailReceipt.create({
        data: {
          tenantId,
          workspaceId,
          ticketId: ticket.id,
          providerEmailId: randomUUID(),
          status: "APPLIED",
          originalMessage: true,
          payload: {
            from: { email: customer, name: "Synthetic Customer" },
            sentAt: updatedAt,
            subject: title,
            body: "Where can I see the history of this booking?",
            senderVerified: true,
            messageId: message,
            references: [],
            referenced: false,
            quarantineReason: null,
            attachments: [],
          },
        },
      }),
      prisma.supportEmailThreadReference.create({
        data: { tenantId, workspaceId, messageId: message, ticketId: ticket.id },
      }),
      prisma.extKv.createMany({
        data: [
          {
            tenantId,
            moduleId: "issues",
            scope: `workspace:${workspaceId}:helpdesk:review-current`,
            key: ticket.id,
            value: pointer,
          },
          {
            tenantId,
            moduleId: "issues",
            scope: `workspace:${workspaceId}:helpdesk:review:${ticket.id}`,
            key: "revision:1",
            value,
          },
          {
            tenantId,
            moduleId: "issues",
            scope: `workspace:${workspaceId}:helpdesk:review:${ticket.id}`,
            key: "anchor:1",
            value: { appliedMessages: 1, acceptedReplies: 0 },
          },
        ],
      }),
    ]);
    return ticket;
  }

  const booking = await seedConversation("Synthetic booking history question", "DRAFT");
  const followup = await seedConversation("Synthetic follow-up about a booking", "DRAFT");
  const investigation = await seedConversation("Synthetic access question", "NEEDS_INVESTIGATION");
  const page = await openAs(browser, reviewer, { width: 1440, height: 900 });
  await page.goto(`${queue}/${booking.id}`);
  const proposal = page.getByRole("region", { name: "Reply proposal" });
  const draft = proposal.getByLabel("Reply draft");
  await expect(draft).toHaveValue(original);
  const emailReplies = page.getByRole("region", { name: "Email replies" });
  const cc = emailReplies.getByRole("textbox", { name: "CC", exact: true });
  const sendProposal = proposal.getByRole("button", { name: "Review proposal and send" });
  const dialog = page.getByRole("alertdialog");
  await expect(emailReplies.getByText(defaultCc, { exact: true })).toBeVisible();
  await cc.fill(reviewerCc);
  await expect(sendProposal).toBeDisabled();
  await cc.press("Enter");
  await sendProposal.click();
  await expect(dialog.getByText(`${defaultCc}, ${reviewerCc}`, { exact: true })).toBeVisible();
  await dialog.getByRole("button", { name: "Back to editing" }).click();
  await emailReplies.getByRole("button", { name: "Clear CC" }).click();
  await proposal
    .getByLabel("Instructions for another investigation")
    .fill("Check the current booking activity.");
  await proposal.getByRole("button", { name: "Request investigation" }).click();
  await expect(proposal.getByText("Returned for investigation")).toBeVisible();

  const revisionScope = `workspace:${workspaceId}:helpdesk:review:${booking.id}`;
  const returned = await prisma.extKv.findFirstOrThrow({
    where: { tenantId, moduleId: "issues", scope: revisionScope, key: "revision:2" },
  });
  expect(returned.value).toMatchObject({ ccOverride: [] });
  const reviewPath = `${queue}/tickets/${booking.id}/review`;
  const prior = CustomerSupportReviewRevisionSchema.parse(
    (await fixture.call(reviewer.auth, "GET", reviewPath)).body.review
  );
  const nextPointer = {
    revision: 3,
    ticketVersion: booking.version,
    state: "AWAITING_REVIEW" as const,
    updatedAt: new Date().toISOString(),
  };
  const regenerated = "Open the booking details to see its current activity.";
  await prisma.$transaction([
    prisma.extKv.create({
      data: {
        tenantId,
        moduleId: "issues",
        scope: revisionScope,
        key: "revision:3",
        value: {
          ...prior,
          ...nextPointer,
          proposal: { ...prior.proposal, originalBody: regenerated },
        },
      },
    }),
    prisma.extKv.create({
      data: {
        tenantId,
        moduleId: "issues",
        scope: revisionScope,
        key: "anchor:3",
        value: { appliedMessages: 1, acceptedReplies: 0 },
      },
    }),
    prisma.extKv.updateMany({
      where: {
        tenantId,
        moduleId: "issues",
        scope: `workspace:${workspaceId}:helpdesk:review-current`,
        key: booking.id,
      },
      data: { value: nextPointer },
    }),
  ]);
  await emailReplies.getByRole("button", { name: "Refresh delivery" }).click();
  await expect(draft).toHaveValue(regenerated);
  await sendProposal.click();
  await expect(dialog.getByText("None", { exact: true })).toBeVisible();
  await expect(dialog.getByText(defaultCc, { exact: true })).toHaveCount(0);
  await expect(dialog.getByText(reviewerCc, { exact: true })).toHaveCount(0);
  await dialog.getByRole("button", { name: "Back to editing" }).click();
  await page.reload();
  await expect(draft).toHaveValue(regenerated);
  await sendProposal.click();
  await expect(dialog.getByText("None", { exact: true })).toBeVisible();
  await expect(dialog.getByText(defaultCc, { exact: true })).toHaveCount(0);
  await dialog.getByRole("button", { name: "Back to editing" }).click();
  await cc.fill(reviewerCc);
  await cc.press("Enter");
  await draft.fill("My unsaved booking instructions.");
  const unsavedManual = emailReplies.getByLabel("Reply text");
  await unsavedManual.fill("Unsaved manual reply.");
  await page.getByLabel("Private note", { exact: true }).fill("Synthetic internal note.");
  await page.getByRole("button", { name: "Add note" }).click();
  await expect(
    page
      .getByRole("region", { name: "Private notes" })
      .getByRole("listitem")
      .filter({ hasText: "Synthetic internal note." })
  ).toBeVisible();
  await expect(draft).toHaveValue("My unsaved booking instructions.");
  await expect(unsavedManual).toHaveValue("Unsaved manual reply.");
  await expect(emailReplies.getByText(reviewerCc, { exact: true })).toBeVisible();
  await expect(proposal.getByRole("button", { name: "Save draft" })).toBeEnabled();
  await expect
    .poll(
      async () =>
        CustomerSupportReviewViewSchema.parse(
          (await fixture.call(otherReviewer.auth, "GET", reviewPath)).body
        ).ticketVersion
    )
    .toBe(booking.version + 1);
  const reviewed = CustomerSupportReviewViewSchema.parse(
    (await fixture.call(otherReviewer.auth, "GET", reviewPath)).body
  );
  if (!reviewed.review) throw new Error("Missing synthetic proposal for the concurrent edit");
  const otherBody = "The second reviewer saved updated booking instructions.";
  expect(reviewed).toMatchObject({ stale: false, ticketVersion: booking.version + 1 });
  const competingEdit = await fixture.call(otherReviewer.auth, "POST", reviewPath, {
    action: "edit",
    reviewRevision: reviewed.review.revision,
    ticketVersion: reviewed.ticketVersion,
    body: otherBody,
  });
  expect(competingEdit.status, JSON.stringify(competingEdit.body)).toBeLessThan(300);
  await emailReplies.getByRole("button", { name: "Refresh delivery" }).click();
  await expect(proposal.getByLabel("Latest saved draft")).toHaveValue(otherBody);
  await expect(draft).toHaveValue("My unsaved booking instructions.");
  await draft.fill(edited);
  const saveDraft = proposal.getByRole("button", { name: "Save draft" });
  await expect(saveDraft).toBeDisabled();
  await expect(sendProposal).toBeDisabled();
  const keepDraft = proposal.getByRole("button", { name: "Keep my draft" });
  await keepDraft.evaluate((button) => button.scrollIntoView({ block: "center" }));
  await page.screenshot({
    path: testInfo.outputPath("desktop-concurrent-edit.jpg"),
    type: "jpeg",
    quality: 82,
    animations: "disabled",
  });
  await keepDraft.click();
  await expect(saveDraft).toBeEnabled();
  await expect(sendProposal).toBeDisabled();
  await saveDraft.click();
  await expect(proposal.getByText("Review updated.")).toBeVisible();
  await proposal.getByText("Private investigation", { exact: true }).click();
  await expect(proposal.getByText(evidence)).toBeVisible();
  await proposal.scrollIntoViewIfNeeded();
  await page.screenshot({
    path: testInfo.outputPath("desktop-proposal.jpg"),
    type: "jpeg",
    quality: 82,
    animations: "disabled",
  });
  await proposal.getByText("Private investigation", { exact: true }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  await proposal.getByRole("button", { name: "Review proposal and send" }).click();
  await expect(dialog.getByText(reviewerCc, { exact: true })).toBeVisible();
  await expect(dialog.getByText(defaultCc, { exact: true })).toHaveCount(0);
  await expect(dialog.getByText(edited, { exact: true })).toBeVisible();
  await expect(dialog.getByText(customer, { exact: true })).toBeVisible();
  await expect(dialog.getByText(evidence)).toHaveCount(0);
  await page.screenshot({
    path: testInfo.outputPath("phone-confirmation.jpg"),
    type: "jpeg",
    quality: 82,
    animations: "disabled",
  });
  await dialog.getByRole("button", { name: "Confirm and send" }).click();
  await expect(proposal.getByText("Edited suggestion sent for delivery")).toBeVisible();
  await expect(page.getByText("Pending", { exact: true })).toBeVisible();
  const approved = await fixture.call(
    reviewer.auth,
    "GET",
    `${queue}/tickets/${booking.id}/email-replies?details=1`
  );
  expect(approved.body.replies).toEqual([
    expect.objectContaining({ to: customer, cc: [reviewerCc], body: edited, status: "PENDING" }),
  ]);

  await page.goto(`${queue}/${followup.id}`);
  await draft.fill(edited);
  await proposal.getByRole("button", { name: "Save draft" }).click();
  await expect(proposal.getByText("Review updated.")).toBeVisible();
  await prisma.$transaction([
    prisma.supportEmailReceipt.create({
      data: {
        tenantId,
        workspaceId,
        ticketId: followup.id,
        providerEmailId: randomUUID(),
        status: "APPLIED",
        originalMessage: false,
        payload: {
          from: { email: customer },
          sentAt: new Date().toISOString(),
          subject: "New synthetic customer message",
          body: "I have an update about the booking.",
          senderVerified: true,
          messageId: `<${randomUUID()}@example.invalid>`,
          references: [],
          referenced: true,
          quarantineReason: null,
          attachments: [],
        },
      },
    }),
    prisma.issue.update({ where: { id: followup.id }, data: { version: { increment: 1 } } }),
  ]);
  await page.reload();
  await expect(
    proposal.getByText("The conversation changed. The previous draft is available for reference.")
  ).toBeVisible();
  await expect(draft).toHaveValue(edited);
  await expect(draft).toHaveAttribute("readonly", "");
  await expect(proposal.getByRole("button", { name: "Review proposal and send" })).toHaveCount(0);
  await proposal
    .getByLabel("Instructions for another investigation")
    .fill("Check the latest booking details.");
  await proposal.scrollIntoViewIfNeeded();
  await page.screenshot({
    path: testInfo.outputPath("phone-stale-recovery.jpg"),
    type: "jpeg",
    quality: 82,
    animations: "disabled",
  });
  await proposal.getByRole("button", { name: "Request investigation" }).click();
  await expect(proposal.getByText("Returned for investigation")).toBeVisible();
  await expect(proposal.getByText("Check the latest booking details.")).toBeVisible();
  await expect(proposal.getByLabel("Reply draft")).toHaveValue(edited);

  await page.goto(`${queue}/${investigation.id}`);
  await expect(proposal.getByText("Needs investigation", { exact: true })).toBeVisible();
  await expect(proposal.getByText("The customer role is unclear.")).toBeVisible();
  await proposal.getByRole("button", { name: "Take over manually" }).click();
  await expect(proposal.getByText("Manual handling")).toBeVisible();
  await settings(false);
  let releaseReview: () => void = () => {};
  const heldReview = new Promise<void>((resolve) => {
    releaseReview = resolve;
  });
  let reviewRequested = false;
  await page.route(`**${queue}/tickets/${investigation.id}/review`, async (route) => {
    reviewRequested = true;
    await heldReview;
    await route.continue();
  });
  try {
    await page.reload();
    await expect.poll(() => reviewRequested).toBe(true);
    const manual = page.getByRole("region", { name: "Email replies" }).getByLabel("Reply text");
    const manualBody = "Could you tell us which role you use to access the booking?";
    await manual.fill(manualBody);
    await page.getByRole("button", { name: "Review reply", exact: true }).click();
    await expect(dialog.getByText(manualBody, { exact: true })).toBeVisible();
    await expect(dialog.getByText(customer, { exact: true })).toBeVisible();
    await expect(dialog.getByText(defaultCc, { exact: true })).toBeVisible();
    await dialog.getByRole("button", { name: "Confirm and send" }).click();
    await expect(page.getByText("Pending", { exact: true })).toBeVisible();
  } finally {
    releaseReview();
    await page.unrouteAll({ behavior: "wait" });
  }
});
