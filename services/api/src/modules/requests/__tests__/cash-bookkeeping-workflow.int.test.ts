import { randomUUID } from "node:crypto";
import {
  cashBookkeepingOperations,
  GERMAN_ACCOUNTING_PROFILE_VERSION,
  OperationalRequestSchema,
  type DraftCashBookkeepingEntry,
} from "@corely/contracts";
import { PrismaExtKvAdapter } from "@corely/data";
import { Test } from "@nestjs/testing";
import { json } from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { runAgentCommand } from "../../../../../../apps/cli/src/agent-commands";
import { ProblemDetailsExceptionFilter } from "../../../shared/exceptions/problem-details.filter";
import { CashEntryCreatedHandler } from "../../accounting/public";
import { SSO_CRYPTO } from "../../identity/application/ports/sso-crypto.port";
import { SsoRegistrationService } from "../../identity/application/services/sso-registration.service";
import { SsoService } from "../../identity/application/services/sso.service";
import { configureSsoHttpTransport } from "../../identity/adapters/http/sso-http-transport";
import {
  createSsoTestContext,
  ssoTestOrigins,
  ssoTestPassword,
  ssoTestProxyKey,
} from "../../identity/testkit/sso-test-context";
import { ExtStaffRepositoryAdapter } from "../../people/infrastructure/ext-staff-repository.adapter";
import { TenantEntitlementsService } from "../../platform-entitlements/application/tenant-entitlements.service";

describe.skipIf(!process.env.SSO_TEST_DATABASE_URL)("request to Kassenbuch", () => {
  it("signs in, drafts through the CLI and posts one linked journal after human approval", async () => {
    const fixture = await createSsoTestContext(ssoTestOrigins, true, true, true);
    const { prisma, tenantId, userId: reviewerId } = fixture;
    const { AppModule } = await import("../../../app.module");
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(SsoRegistrationService)
      .useValue(fixture.registrations)
      .overrideProvider(SSO_CRYPTO)
      .useValue(fixture.crypto)
      .overrideProvider(SsoService)
      .useValue(fixture.service)
      .compile();
    const app = module.createNestApplication({ bodyParser: false, logger: false });
    configureSsoHttpTransport(app);
    app.use(json());
    app.useGlobalFilters(new ProblemDetailsExceptionFilter());
    try {
      await app.init();
      const http = request(app.getHttpServer());
      const reviewer = await prisma.user.findUniqueOrThrow({ where: { id: reviewerId } });
      const requester = await prisma.user.create({
        data: {
          name: "Synthetic requester",
          email: `${randomUUID()}@example.invalid`,
          passwordHash: reviewer.passwordHash,
        },
      });
      const requesterRole = await prisma.role.create({
        data: { tenantId, name: "Cash requester" },
      });
      await prisma.membership.create({
        data: { tenantId, userId: requester.id, roleId: requesterRole.id },
      });
      const entity = await prisma.legalEntity.create({
        data: {
          tenantId,
          kind: "COMPANY",
          legalName: "Synthetic shop",
          countryCode: "DE",
          currency: "EUR",
        },
      });
      const workspace = await prisma.workspace.create({
        data: { tenantId, name: "Synthetic shop", legalEntityId: entity.id },
      });
      const scope = { tenantId, workspaceId: workspace.id };
      await prisma.workspaceMembership.createMany({
        data: [
          { workspaceId: workspace.id, userId: reviewerId, role: "OWNER" },
          { workspaceId: workspace.id, userId: requester.id, role: "MEMBER" },
        ],
      });
      await prisma.rolePermissionGrant.createMany({
        data: [
          ...["requests.read", "requests.own.submit"].map((permissionKey) => ({
            tenantId,
            roleId: requesterRole.id,
            permissionKey,
          })),
          ...[
            "requests.read",
            "requests.review",
            "requests.routing.manage",
            "cash.read",
            "cash.write",
            "accounting.ledger.read",
            "accounting.ledger.manage",
            "accounting.ledger.post",
            "accounting.setup.manage",
          ].map((permissionKey) => ({
            tenantId,
            roleId: fixture.membership.roleId,
            permissionKey,
          })),
        ],
      });
      const registry = app.get(TenantEntitlementsService);
      for (const appId of ["people", "requests", "cash-management", "accounting"]) {
        await registry.updateAppEnablement(tenantId, appId, true, reviewerId);
      }
      const now = new Date();
      const staff = new ExtStaffRepositoryAdapter(prisma, new PrismaExtKvAdapter(prisma));
      await staff.transaction(scope, (tx) =>
        staff.save(
          scope,
          {
            id: randomUUID(),
            workspaceId: workspace.id,
            displayName: "Synthetic staff",
            accountId: requester.id,
            version: 1,
            archivedAt: null,
            createdAt: now.toISOString(),
            updatedAt: now.toISOString(),
          },
          tx
        )
      );
      const businessDate = now.toISOString().slice(0, 10);
      const register = await prisma.cashRegister.create({
        data: {
          ...scope,
          name: "Front till",
          currentBalanceCents: 10_000,
          disallowNegativeBalance: true,
        },
      });
      const login = async (email: string) => {
        const response = await http
          .post("/auth/login")
          .send({ email, password: ssoTestPassword, tenantId })
          .expect(201);
        return {
          Authorization: `Bearer ${z.string().parse(response.body.accessToken)}`,
          "x-workspace-id": workspace.id,
        };
      };
      const requesterHeaders = await login(requester.email);
      const reviewerHeaders = await login(reviewer.email);
      const key = () => ({ "x-idempotency-key": randomUUID() });
      await http
        .post("/accounting/setup")
        .set(reviewerHeaders)
        .send({
          baseCurrency: "EUR",
          fiscalYearStartMonthDay: "01-01",
          periodLockingEnabled: true,
          germanProfile: {
            legalEntityId: entity.id,
            fiscalYear: now.getUTCFullYear(),
            profileVersion: GERMAN_ACCOUNTING_PROFILE_VERSION,
            accountantConfirmed: true,
          },
        })
        .expect(201);
      const expense = await prisma.ledgerAccount.findFirstOrThrow({
        where: { tenantId, systemAccountKey: "OperatingExpense" },
      });
      await http
        .post("/operational-requests/routing/CASH_BOOKKEEPING")
        .set(reviewerHeaders)
        .set(key())
        .send({ reviewerUserId: reviewerId })
        .expect(201);
      const input = {
        kind: "CASH_BOOKKEEPING",
        businessDate,
        subject: "Synthetic cash expense",
        details: "Paid EUR 25.00 in cash for shop supplies.",
      };
      await http.post("/operational-requests").set(key()).send(input).expect(401);
      const saved = OperationalRequestSchema.parse(
        (
          await http
            .post("/operational-requests")
            .set(requesterHeaders)
            .set(key())
            .send(input)
            .expect(201)
        ).body
      );
      const path = `/operational-requests/${saved.id}`;
      const submitted = OperationalRequestSchema.parse(
        (
          await http
            .post(`${path}/submit`)
            .set(requesterHeaders)
            .set(key())
            .send({ version: saved.version })
            .expect(201)
        ).body
      );
      expect(submitted.status).toBe("SUBMITTED");
      await http
        .post(`${path}/decision`)
        .set(reviewerHeaders)
        .set(key())
        .send({ version: submitted.version, decision: "APPROVE" })
        .expect(409);

      const { centralHandle } = await fixture.login();
      const verifier = fixture.crypto.secret();
      const state = fixture.crypto.secret();
      const port = 43124;
      const start = await fixture.service.startCli(
        { port, state, challenge: fixture.crypto.challenge(verifier) },
        "synthetic"
      );
      const loginRequest = z.string().parse(new URL(start.redirectTo).searchParams.get("request"));
      const { csrfToken } = await fixture.service.cliConsent(loginRequest, centralHandle);
      const consent = await fixture.service.cliConsent(loginRequest, centralHandle, csrfToken);
      const manager = await fixture.service.exchangeCli({
        request: loginRequest,
        code: z.string().parse(new URL(consent.redirectTo).searchParams.get("code")),
        state,
        verifier,
        port,
      });
      // Exercise the real CLI command handler and API. Only the OS credential store is in memory.
      const credentials = new Map<string, string>();
      const cli = (commands: string[], options: Parameters<typeof runAgentCommand>[1] = {}) =>
        runAgentCommand(
          commands,
          { tenant: tenantId, workspace: workspace.id, ...options },
          async (target, call) => {
            const route = `/sso/cli/${target}`;
            const req = call.method === "POST" ? http.post(route) : http.get(route);
            req.set({
              "x-corely-sso-origin": ssoTestOrigins.login,
              "x-corely-sso-proxy-key": ssoTestProxyKey,
              Authorization: `Bearer ${call.accessToken}`,
            });
            if (call.body) req.send(call.body);
            const response = await req;
            if (response.status >= 400) {
              throw Object.assign(new Error(`CLI API returned ${response.status}`), {
                status: response.status,
              });
            }
            return response.body;
          },
          async (account) => ({
            get: () => credentials.get(account) ?? null,
            save: (secret) => {
              credentials.set(account, secret);
            },
          }),
          async () => manager.accessToken
        );
      const { agentId, fingerprint } = z
        .object({ agentId: z.string(), fingerprint: z.string() })
        .parse(await cli(["agent", "prepare"]));
      await cli(["grants", "create"], {
        agent: agentId,
        fingerprint,
        name: "Synthetic agent",
        operation: [cashBookkeepingOperations.read, cashBookkeepingOperations.draft],
      });
      const proposal: DraftCashBookkeepingEntry = {
        requestId: submitted.id,
        requestVersion: submitted.version,
        registerId: register.id,
        description: input.subject,
        movementType: "EXPENSE_CASH",
        amountCents: 2500,
        counterAccountId: expense.id,
        taxMode: "NONE",
      };
      const run = (operation: string, data: object) =>
        cli(["operations", "run", operation], { agent: agentId, data: JSON.stringify(data) });
      await expect(
        run(cashBookkeepingOperations.read, { requestId: submitted.id })
      ).resolves.toMatchObject({
        request: {
          id: submitted.id,
          businessDate,
          details: input.details,
          version: submitted.version,
        },
        registers: [{ id: register.id, name: register.name }],
      });
      await expect(
        run(cashBookkeepingOperations.draft, { ...proposal, requestVersion: submitted.version + 1 })
      ).rejects.toMatchObject({ status: 409 });
      const [first, retry] = await Promise.all([
        run(cashBookkeepingOperations.draft, proposal),
        run(cashBookkeepingOperations.draft, proposal),
      ]);
      expect(retry).toEqual(first);
      const { draftId } = z.object({ draftId: z.string() }).parse(first);
      await expect(
        run(cashBookkeepingOperations.draft, { ...proposal, amountCents: 2600 })
      ).rejects.toMatchObject({ status: 409 });
      expect(await prisma.cashEntryConfirmation.count({ where: scope })).toBe(1);
      expect(await prisma.cashEntry.count({ where: scope })).toBe(0);
      expect(await prisma.journalEntry.count({ where: { tenantId } })).toBe(0);
      await expect(run("bookkeeping.cash-entry.approve", { draftId })).rejects.toMatchObject({
        status: 403,
      });
      await http
        .post(`/cash-registers/${register.id}/confirm-entry/${draftId}`)
        .set(reviewerHeaders)
        .set(key())
        .send({})
        .expect(403);
      const reviewed = OperationalRequestSchema.parse(
        (await http.get(path).set(reviewerHeaders).expect(200)).body
      );
      expect(reviewed.cashBookkeeping).toMatchObject({ draftId, amountCents: 2500 });
      const approve = (idempotencyKey: Record<string, string>) =>
        http
          .post(`${path}/decision`)
          .set(reviewerHeaders)
          .set(idempotencyKey)
          .send({ version: reviewed.version, decision: "APPROVE", cashDraftId: draftId });
      await prisma.accountingPeriod.updateMany({ where: { tenantId }, data: { status: "Closed" } });
      const closed = await approve(key()).expect(400);
      expect(closed.body.detail).toContain("The posting period is closed");
      expect(await prisma.cashEntry.count({ where: scope })).toBe(0);
      expect(await prisma.journalEntry.count({ where: { tenantId } })).toBe(0);
      expect(
        (await prisma.cashEntryConfirmation.findUniqueOrThrow({ where: { id: draftId } })).status
      ).toBe("PENDING");
      await prisma.accountingPeriod.updateMany({ where: { tenantId }, data: { status: "Open" } });
      const approvalKey = key();
      const [approved, repeated] = await Promise.all([
        approve(approvalKey).expect(201),
        approve(approvalKey).expect(201),
      ]);
      expect(repeated.body).toEqual(approved.body);
      expect(approved.body).toMatchObject({
        status: "APPROVED",
        application: { status: "APPLIED" },
      });
      const entries = await prisma.cashEntry.findMany({ where: scope });
      expect(entries).toHaveLength(1);
      expect(entries[0]).toMatchObject({
        referenceId: submitted.id,
        direction: "OUT",
        amountCents: 2500,
        balanceAfterCents: 7500,
        createdByUserId: reviewerId,
      });
      const [cashEntry] = entries;
      expect(approved.body.cashBookkeeping).toMatchObject({ cashEntryId: cashEntry.id, draftId });
      const cashEvents = await prisma.outboxEvent.findMany({
        where: { tenantId, eventType: "cash.entry.created" },
      });
      expect(cashEvents).toHaveLength(1);
      const [cashEvent] = cashEvents;
      const handler = app.get(CashEntryCreatedHandler);
      const event = { ...cashEvent, payload: JSON.parse(cashEvent.payloadJson) };
      await handler.handle(event);
      await handler.handle(event);
      const journals = await prisma.journalEntry.findMany({
        where: { tenantId },
        include: { lines: true },
      });
      expect(journals).toHaveLength(1);
      expect(journals[0]).toMatchObject({
        id: approved.body.cashBookkeeping.journalEntryId,
        status: "Posted",
        sourceType: "CashEntry",
        sourceId: cashEntry.id,
        sourceRef: submitted.id,
        postedBy: reviewerId,
        lines: expect.arrayContaining([
          expect.objectContaining({
            ledgerAccountId: expense.id,
            direction: "Debit",
            amountCents: 2500,
          }),
          expect.objectContaining({ direction: "Credit", amountCents: 2500 }),
        ]),
      });
      await http
        .get(`/accounting/journal-entries/${journals[0].id}`)
        .set(reviewerHeaders)
        .expect(200);
      await http
        .post("/accounting/journal-entries")
        .set(reviewerHeaders)
        .set(key())
        .send({
          postingDate: businessDate,
          memo: "Duplicate direct posting",
          sourceType: "CashEntry",
          sourceId: cashEntry.id,
          lines: journals[0].lines.map(({ ledgerAccountId, direction, amountCents, currency }) => ({
            ledgerAccountId,
            direction,
            amountCents,
            currency,
          })),
        })
        .expect(403);
    } finally {
      await app.close();
      await prisma.onModuleDestroy();
    }
  }, 120_000);
});
