import { mock } from "vitest-mock-extended";
import {
  AcceptSignRequestUseCase,
  CreateSignRequestDraftUseCase,
  DeclineSignRequestUseCase,
  DeliverSignInvitationUseCase,
  ExchangeSignInvitationUseCase,
  ExpireSignRequestsUseCase,
  GetSignRequestProgressUseCase,
  GetSignRequestUseCase,
  ListSignRequestsUseCase,
  PreviewSignAcceptanceUseCase,
  RemindSignRecipientUseCase,
  ReviewSignRequestUseCase,
  SaveRecipientProgressUseCase,
  SendSignRequestUseCase,
  VoidSignRequestUseCase,
} from "../application/use-cases";
import { RecipientSessionAccessService } from "../application/services/recipient-session-access.service";
import { SignRequestAccessService } from "../application/services/sign-request-access.service";
import { CeremonyTransitionsService } from "../application/services/ceremony-transitions.service";
import { InvitationSecrets } from "../application/ports/invitation-secrets";
import { createRequire } from "node:module";
import { promisify } from "node:util";
import { execFile } from "node:child_process";
import { PdfArtifactEngine } from "../infrastructure/pdf/pdf-artifact-engine";
import { NativeCoachingAgreements } from "../../coaching-engagements/public";
import { PrismaCoachingEngagementRepositoryAdapter } from "../../coaching-engagements/infrastructure/persist/prisma-coaching-engagement-repository.adapter";
import { PublicCeremonyController } from "../adapters/http/sign-ceremony.controller";
import { invitationSecrets } from "../infrastructure/invitation-vault";
import { AuthorizeWorkspaceUseCase } from "../../workspaces/public";
import { PrismaWorkspaceRepository } from "../../workspaces/infrastructure/adapters/prisma-workspace-repository.adapter";
import { PrismaCeremonyRepository } from "../infrastructure/persistence/prisma-ceremony.repository";
import { PrismaRequestDraftRepository } from "../infrastructure/persistence/prisma-request-draft.repository";
import request from "supertest";
import { Test } from "@nestjs/testing";
import { createHash, randomUUID } from "node:crypto";
import { expect } from "vitest";
import { PrismaUnitOfWork } from "@corely/data";
import { PrismaSignDraftRepository } from "../infrastructure/persistence/prisma-sign-draft.repository";
import type {
  TemplateDraftScenario,
  publishFixtureTemplate,
} from "./template-draft-publication.fixture";

export async function completeFixtureCeremony(
  { db, f, access, entitlements }: TemplateDraftScenario,
  { templateId, sha256, adapter, bytes }: Awaited<ReturnType<typeof publishFixtureTemplate>>
) {
  await db.rolePermissionGrant.createMany({
    data: ["sign.requests.read", "sign.requests.create", "sign.requests.send"].map(
      (permissionKey) => ({
        tenantId: f.tenantA,
        roleId: f.managerRole,
        permissionKey,
        effect: "ALLOW" as const,
      })
    ),
  });
  const requests = new PrismaRequestDraftRepository(db);
  const templates = new PrismaSignDraftRepository(db);
  const uow = new PrismaUnitOfWork(db);
  const listSignRequests = new ListSignRequestsUseCase(access, requests);
  const getSignRequest = new GetSignRequestUseCase(access, requests);
  const createSignRequestDraft = new CreateSignRequestDraftUseCase(
    access,
    templates,
    requests,
    uow,
    f.audit,
    f.outbox
  );
  const recipients = [
    { roleId: "client", name: "Synthetic signer", email: "signer@example.invalid" },
  ];
  const input = { templateId, templateRevision: 2, routing: "sequential", recipients };
  await expect(
    createSignRequestDraft.execute(
      f.ctx,
      { ...input, recipients: [{ ...recipients[0], roleId: "other" }] },
      randomUUID()
    )
  ).rejects.toThrow("every published role");
  const requestKey = randomUUID();
  const offer = await db.coachingOffer.create({
    data: {
      tenantId: f.tenantA,
      workspaceId: f.workspaceA,
      titleJson: { en: "Fixture" },
      currency: "EUR",
      priceCents: 1000,
      sessionDurationMinutes: 20,
    },
  });
  const engagement = await db.coachingEngagement.create({
    data: {
      tenantId: f.tenantA,
      workspaceId: f.workspaceA,
      offerId: offer.id,
      clientPartyId: "fixture",
      coachUserId: f.ctx.userId,
    },
  });
  const recipientPort = Number(process.env.SIGN_E2E_RECIPIENT_PORT ?? 48269);
  process.env.SIGN_PUBLIC_ORIGIN = `http://127.0.0.1:${recipientPort}`;
  process.env.SIGN_DELIVERY_KEY = createHash("sha256").update(randomUUID()).digest("hex");
  const ceremonies = new PrismaCeremonyRepository(db);
  const transitions = new CeremonyTransitionsService(
    ceremonies,
    invitationSecrets,
    f.audit,
    f.outbox
  );
  const requestAccess = new SignRequestAccessService(access, ceremonies);
  const sendSignRequest = new SendSignRequestUseCase(
    transitions,
    invitationSecrets,
    new AuthorizeWorkspaceUseCase(new PrismaWorkspaceRepository(db)),
    ceremonies,
    templates,
    uow,
    requestAccess
  );
  const coaching = new NativeCoachingAgreements(
    new PrismaCoachingEngagementRepositoryAdapter(db, mock()),
    createSignRequestDraft,
    sendSignRequest,
    {
      getCustomerBillingSnapshot: async () => ({
        partyId: "fixture",
        displayName: "Synthetic signer",
        email: recipients[0].email,
      }),
    },
    new PrismaUnitOfWork(db),
    { get: async () => null },
    { now: () => new Date() }
  );
  const req = await coaching.prepare(f.ctx, engagement.id, input, requestKey);
  expect((await coaching.prepare(f.ctx, engagement.id, input, requestKey)).requestId).toBe(
    req.requestId
  );
  expect(req).toMatchObject({
    canonicalSha256: sha256,
    status: "DRAFT",
    recipients,
    templateRevision: 2,
  });
  expect(await listSignRequests.execute(f.ctx)).toEqual({
    items: [{ requestId: req.requestId, title: req.title, status: "DRAFT", templateRevision: 2 }],
    nextCursor: null,
  });
  expect((await listSignRequests.execute(f.ctx, req.requestId)).items).toEqual([]);
  expect((await listSignRequests.execute({ ...f.ctx, workspaceId: f.workspaceA2 })).items).toEqual(
    []
  );
  expect(await createSignRequestDraft.execute(f.ctx, input, requestKey)).toEqual(req);
  const getSignRequestProgress = new GetSignRequestProgressUseCase(ceremonies, uow, requestAccess);
  const voidSignRequest = new VoidSignRequestUseCase(transitions, ceremonies, uow, requestAccess);
  const expireSignRequests = new ExpireSignRequestsUseCase(transitions, ceremonies, uow);
  const remindSignRecipient = new RemindSignRecipientUseCase(
    transitions,
    ceremonies,
    uow,
    requestAccess
  );
  const deliverSignInvitation = new DeliverSignInvitationUseCase(
    invitationSecrets,
    ceremonies,
    entitlements,
    uow
  );
  const sessions = new RecipientSessionAccessService(ceremonies, entitlements);
  const exchangeSignInvitation = new ExchangeSignInvitationUseCase(
    invitationSecrets,
    ceremonies,
    uow,
    sessions
  );
  const reviewSignRequest = new ReviewSignRequestUseCase(templates, adapter, uow, sessions);
  const saveRecipientProgress = new SaveRecipientProgressUseCase(
    ceremonies,
    templates,
    uow,
    sessions
  );
  const previewSignAcceptance = new PreviewSignAcceptanceUseCase(
    new PdfArtifactEngine(),
    invitationSecrets,
    templates,
    adapter,
    uow,
    sessions
  );
  const acceptSignRequest = new AcceptSignRequestUseCase(
    transitions,
    invitationSecrets,
    ceremonies,
    templates,
    uow,
    sessions
  );
  const declineSignRequest = new DeclineSignRequestUseCase(transitions, uow, sessions);
  const send = {
    confirm: true,
    consent: "Synthetic test consent",
    invitation: "Test invitation",
    expiresAt: new Date(Date.now() + 3600000).toISOString(),
    canonicalSha256: sha256,
  };
  await sendSignRequest.execute(f.ctx, req.requestId, send);
  await sendSignRequest.execute(f.ctx, req.requestId, send);
  expect((await getSignRequestProgress.execute(f.ctx, req.requestId)).status).toBe("SENT");
  const reminderKey = randomUUID();
  await remindSignRecipient.execute(f.ctx, req.requestId, "client", reminderKey);
  await remindSignRecipient.execute(f.ctx, req.requestId, "client", reminderKey);
  await expect(
    remindSignRecipient.execute(f.ctx, req.requestId, "client", randomUUID())
  ).rejects.toThrow("15 minutes");
  expect(await db.signReminder.count({ where: { requestId: req.requestId } })).toBe(1);
  const invited = await db.signCeremonyRecipient.findFirstOrThrow({
    where: { requestId: req.requestId },
  });
  const event = {
    tenantId: f.tenantA,
    workspaceId: f.workspaceA,
    requestId: req.requestId,
    recipientId: invited.id,
    deliveryId: randomUUID(),
    digest: invited.tokenDigest!,
  };
  let token = "";
  await deliverSignInvitation.execute(event, {
    sendEmail: async (mail) => {
      token = mail.text!.split("#").pop()!;
      return { provider: "test", providerMessageId: "synthetic" };
    },
  });
  expect(token).toHaveLength(43);
  expect(
    (await db.signCeremonyRecipient.findUniqueOrThrow({ where: { id: invited.id } })).envelope
  ).toBeNull();
  const publicHarness = await Test.createTestingModule({
    controllers: [PublicCeremonyController],
    providers: [
      { provide: ExchangeSignInvitationUseCase, useValue: exchangeSignInvitation },
      { provide: ReviewSignRequestUseCase, useValue: reviewSignRequest },
      { provide: SaveRecipientProgressUseCase, useValue: saveRecipientProgress },
      { provide: PreviewSignAcceptanceUseCase, useValue: previewSignAcceptance },
      { provide: AcceptSignRequestUseCase, useValue: acceptSignRequest },
      { provide: DeclineSignRequestUseCase, useValue: declineSignRequest },
      { provide: InvitationSecrets, useValue: invitationSecrets },
    ],
  }).compile();
  const publicApp = publicHarness.createNestApplication();
  await publicApp.init();
  try {
    const http = request(publicApp.getHttpServer());
    expect((await http.get("/public/signing/exchange")).status).toBe(404);
    expect((await http.post("/public/signing/exchange").send({ token })).status).toBe(403);
    const exchange = await http
      .post("/public/signing/exchange")
      .set("Origin", process.env.SIGN_PUBLIC_ORIGIN)
      .set("X-Sign-Action", "1")
      .send({ token });
    expect(exchange.status).toBe(201);
    expect(exchange.headers["set-cookie"][0]).toContain("HttpOnly");
    const response = await http
      .post("/public/signing/review")
      .set("Cookie", exchange.headers["set-cookie"][0].split(";")[0])
      .set("Origin", process.env.SIGN_PUBLIC_ORIGIN)
      .set("X-Sign-Action", "1")
      .send({});
    expect(response.body.pdf).toBe(bytes.toString("base64"));
    if (process.env.SIGN_RUN_BROWSER === "1") {
      const liveDraft = await createSignRequestDraft.execute(f.ctx, input, randomUUID());
      await sendSignRequest.execute(f.ctx, liveDraft.requestId, send);
      const row = await db.signCeremonyRecipient.findFirstOrThrow({
        where: { requestId: liveDraft.requestId },
      });
      let invitation = "";
      await deliverSignInvitation.execute(
        {
          ...event,
          requestId: liveDraft.requestId,
          recipientId: row.id,
          digest: row.tokenDigest,
          deliveryId: randomUUID(),
        },
        {
          sendEmail: async (mail) => {
            invitation = mail.text.split("#").pop();
            return { provider: "test", providerMessageId: "fixture" };
          },
        }
      );
      await publicApp.listen(0, "127.0.0.1");
      const requireE2E = createRequire(
        new URL("../../../../../../apps/e2e/package.json", import.meta.url)
      );
      const cwd = requireE2E.resolve("./package.json").replace(/package\.json$/, "");
      try {
        await promisify(execFile)(
          process.execPath,
          [
            requireE2E.resolve("@playwright/test/cli"),
            "test",
            "--config",
            "playwright.sign-recipient.config.ts",
          ],
          {
            cwd,
            timeout: 160000,
            env: {
              ...process.env,
              NODE_ENV: "development",
              SIGN_FIXTURE_INVITATION: invitation,
              PUBLIC_API_BASE_URL: await publicApp.getUrl(),
            },
          }
        );
      } catch (error) {
        const reason = error as { stdout?: string; stderr?: string };
        throw Error(
          (reason.stdout ?? "").replaceAll(invitation, "[redacted]").slice(-2000) +
            (reason.stderr ?? "").replaceAll(invitation, "[redacted]").slice(-800)
        );
      }
      expect((await getSignRequestProgress.execute(f.ctx, liveDraft.requestId)).status).toBe(
        "COLLECTED"
      );
    }
  } finally {
    await publicApp.close();
  }
  const { session } = await exchangeSignInvitation.execute(token);
  const reviewed = await reviewSignRequest.execute(session);
  expect(reviewed.pdf).toBe(bytes.toString("base64"));
  await expect(
    previewSignAcceptance.execute(session, {
      consent: true,
      review: reviewed.review,
      values: [],
    })
  ).rejects.toThrow("assigned fields");
  const answers = {
    consent: true,
    review: reviewed.review,
    values: [{ fieldId: "signature", value: "Test signer" }],
  };
  const approval = await previewSignAcceptance.execute(session, answers);
  const acceptance = { ...answers, confirmation: approval.confirmation };
  await expect(
    acceptSignRequest.execute(session, {
      ...acceptance,
      values: [{ fieldId: "signature", value: "Changed" }],
    })
  ).rejects.toThrow("Review");
  await saveRecipientProgress.execute(session, acceptance.values);
  expect((await reviewSignRequest.execute(session)).saved).toEqual(acceptance.values);
  await Promise.all([
    acceptSignRequest.execute(session, acceptance),
    acceptSignRequest.execute(session, acceptance),
  ]);
  expect((await getSignRequestProgress.execute(f.ctx, req.requestId)).status).toBe("COLLECTED");
  await expect(exchangeSignInvitation.execute(token)).rejects.toThrow("unavailable");
  return {
    templates,
    uow,
    getSignRequest,
    createSignRequestDraft,
    recipients,
    input,
    requestKey,
    engagement,
    coaching,
    req,
    getSignRequestProgress,
    deliverSignInvitation,
    exchangeSignInvitation,
    reviewSignRequest,
    previewSignAcceptance,
    acceptSignRequest,
    declineSignRequest,
    sendSignRequest,
    send,
    event,
    answers,
    acceptance,
    voidSignRequest,
    expireSignRequests,
  };
}
