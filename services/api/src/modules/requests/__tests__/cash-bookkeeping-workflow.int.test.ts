import { randomUUID } from "node:crypto";
import {
  cashBookkeepingOperations,
  CashManagementProductKey,
  GERMAN_ACCOUNTING_PROFILE_VERSION,
  OperationalRequestSchema,
  type DraftCashBookkeepingEntry,
} from "@corely/contracts";
import { PrismaExtKvAdapter } from "@corely/data";
import { Test } from "@nestjs/testing";
import { json } from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { runAgentCommand } from "../../../../../../apps/cli/src/agent-commands";
import { ProblemDetailsExceptionFilter } from "../../../shared/exceptions/problem-details.filter";
import { CashEntryCreatedHandler } from "../../accounting/public";
import { BILLING_ACCESS_PORT, type BillingAccessPort } from "../../billing/public";
import { PrismaCashRepository } from "../../cash-management/infrastructure/adapters/prisma-cash-repository.adapter";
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
            "cash.close",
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
      const backdated = new Date(now);
      backdated.setUTCDate(backdated.getUTCDate() - 2);
      const saleDate = backdated.toISOString().slice(0, 10);
      const currentYear = now.getUTCFullYear();
      const startingYear = backdated.getUTCFullYear();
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
            fiscalYear: startingYear,
            profileVersion: GERMAN_ACCOUNTING_PROFILE_VERSION,
            accountantConfirmed: true,
          },
        })
        .expect(201);
      if (startingYear < currentYear) {
        await prisma.accountingPeriod.create({
          data: {
            tenantId,
            fiscalYearId: `FY${currentYear}`,
            name: `Januar ${currentYear}`,
            startDate: new Date(Date.UTC(currentYear, 0, 1)),
            endDate: new Date(Date.UTC(currentYear, 0, 31)),
          },
        });
      }
      const expense = await prisma.ledgerAccount.findFirstOrThrow({
        where: { tenantId, systemAccountKey: "OperatingExpense" },
      });
      await prisma.ledgerAccount.createMany({
        data: Array.from({ length: 501 }, (_, index) => ({
          tenantId,
          code: `TEST-${String(index).padStart(3, "0")}`,
          name: "Synthetic expense",
          type: "Expense",
        })),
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
      const submit = async (draft: typeof input) => {
        const saved = OperationalRequestSchema.parse(
          (
            await http
              .post("/operational-requests")
              .set(requesterHeaders)
              .set(key())
              .send(draft)
              .expect(201)
          ).body
        );
        return OperationalRequestSchema.parse(
          (
            await http
              .post(`/operational-requests/${saved.id}/submit`)
              .set(requesterHeaders)
              .set(key())
              .send({ version: saved.version })
              .expect(201)
          ).body
        );
      };
      const submitted = await submit(input);
      const path = `/operational-requests/${submitted.id}`;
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
              Accept: "application/json",
            });
            if (call.body) req.send(call.body);
            const response = await req;
            if (response.status >= 400) {
              throw Object.assign(
                new Error(response.body.message ?? `CLI API returned ${response.status}`),
                {
                  status: response.status,
                }
              );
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
        counterAccounts: expect.arrayContaining([expect.objectContaining({ code: "TEST-500" })]),
      });
      await expect(
        run(cashBookkeepingOperations.draft, { ...proposal, requestVersion: submitted.version + 1 })
      ).rejects.toMatchObject({
        status: 409,
        message: expect.stringContaining("request has changed"),
      });
      const [first, retry] = await Promise.all([
        run(cashBookkeepingOperations.draft, proposal),
        run(cashBookkeepingOperations.draft, proposal),
      ]);
      expect(retry).toEqual(first);
      const { draftId } = z.object({ draftId: z.string() }).parse(first);
      await expect(
        run(cashBookkeepingOperations.draft, { ...proposal, amountCents: 2600 })
      ).rejects.toMatchObject({
        status: 409,
        message: "A different cash draft already exists for this request.",
      });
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
            currency: "EUR",
          }),
          expect.objectContaining({ direction: "Credit", amountCents: 2500, currency: "EUR" }),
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

      const prepareNext = async (
        subject: string,
        amountCents: number,
        date = businessDate,
        overrides: Partial<
          Pick<DraftCashBookkeepingEntry, "movementType" | "counterAccountId">
        > = {}
      ) => {
        const next = await submit({ ...input, subject, businessDate: date });
        const prepared = z.object({ draftId: z.string() }).parse(
          await run(cashBookkeepingOperations.draft, {
            ...proposal,
            ...overrides,
            requestId: next.id,
            requestVersion: next.version,
            description: subject,
            amountCents,
          })
        );
        return {
          id: next.id,
          approve: (allowPossibleDuplicate = false) =>
            http
              .post(`/operational-requests/${next.id}/decision`)
              .set(reviewerHeaders)
              .set(key())
              .send({
                version: next.version,
                decision: "APPROVE",
                cashDraftId: prepared.draftId,
                allowPossibleDuplicate,
              }),
        };
      };
      const matching = await prepareNext("Separate cash expense", 2500);
      const duplicate = await matching.approve().expect(409);
      expect(duplicate.body.code).toBe("CashManagement:PossibleDuplicate");
      await matching.approve(true).expect(201);
      await matching.approve(true).expect(409);
      expect(await prisma.cashEntry.count({ where: { ...scope, referenceId: matching.id } })).toBe(
        1
      );
      expect(await prisma.journalEntry.count({ where: { tenantId, sourceRef: matching.id } })).toBe(
        1
      );

      await app
        .get<BillingAccessPort>(BILLING_ACCESS_PORT)
        .setPlanForTenant(tenantId, CashManagementProductKey, "starter-monthly");

      const saleTime = new Date(`${saleDate}T12:00:00.000Z`);
      const taxChangedAt = new Date(`${businessDate}T00:00:00.000Z`);
      await prisma.taxProfile.createMany({
        data: [
          { regime: "STANDARD_VAT", effectiveFrom: new Date(saleDate) },
          { regime: "SMALL_BUSINESS", effectiveFrom: taxChangedAt, vatEnabled: false },
        ].map((profile) => ({
          tenantId: workspace.id,
          country: "DE",
          filingFrequency: "MONTHLY" as const,
          ...profile,
        })),
      });
      await prisma.taxCode.create({
        data: {
          tenantId: workspace.id,
          code: "DE_STD_19",
          kind: "STANDARD",
          label: "Standard VAT",
          rates: {
            create: { tenantId: workspace.id, rateBps: 1900, effectiveFrom: new Date(saleDate) },
          },
        },
      });
      const revenue = await prisma.ledgerAccount.findFirstOrThrow({
        where: { tenantId, systemAccountKey: "Revenue" },
      });
      const cashAccount = await prisma.ledgerAccount.findFirstOrThrow({
        where: { tenantId, systemAccountKey: "Cash" },
      });
      const vat = await prisma.ledgerAccount.findFirstOrThrow({
        where: { tenantId, systemAccountKey: "OutputVat" },
      });
      const sale = await prepareNext("Backdated cash sale", 11_900, saleDate, {
        movementType: "SALE_CASH",
        counterAccountId: revenue.id,
      });
      await prisma.ledgerAccount.update({ where: { id: vat.id }, data: { isActive: false } });
      const noVatAccount = await sale.approve().expect(400);
      expect(noVatAccount.body.detail).toContain("active output VAT ledger account");
      expect(await prisma.cashEntry.count({ where: { ...scope, referenceId: sale.id } })).toBe(0);
      expect(await prisma.journalEntry.count({ where: { tenantId, sourceRef: sale.id } })).toBe(0);
      await prisma.ledgerAccount.update({ where: { id: vat.id }, data: { isActive: true } });
      const approvedSale = await sale.approve().expect(201);
      const saleEntry = await prisma.cashEntry.findFirstOrThrow({
        where: { ...scope, referenceId: sale.id },
      });
      expect(saleEntry).toMatchObject({
        dayKey: saleDate,
        occurredAt: saleTime,
        grossAmountCents: 11_900,
        netAmountCents: 10_000,
        taxAmountCents: 1900,
        taxMode: "OUTPUT_VAT",
      });
      expect(saleEntry.createdAt.toISOString().slice(0, 10)).not.toBe(saleDate);
      const saleJournalId = z.string().parse(approvedSale.body.cashBookkeeping.journalEntryId);
      expect(await prisma.journalEntry.count({ where: { tenantId, sourceRef: sale.id } })).toBe(1);
      const saleJournal = await prisma.journalEntry.findUniqueOrThrow({
        where: { id: saleJournalId },
        include: { lines: true },
      });
      const postedAmounts = [
        {
          ledgerAccountId: cashAccount.id,
          direction: "Debit",
          amountCents: 11_900,
          currency: "EUR",
        },
        { ledgerAccountId: revenue.id, direction: "Credit", amountCents: 10_000, currency: "EUR" },
        { ledgerAccountId: vat.id, direction: "Credit", amountCents: 1900, currency: "EUR" },
      ];
      expect(saleJournal).toMatchObject({
        sourceType: "CashEntry",
        sourceId: saleEntry.id,
        sourceRef: sale.id,
        postingDate: new Date(saleDate),
        status: "Posted",
      });
      const journalAmounts = (
        lines: {
          ledgerAccountId: string;
          direction: string;
          amountCents: number;
          currency: string;
        }[]
      ) =>
        lines.map(({ ledgerAccountId, direction, amountCents, currency }) => ({
          ledgerAccountId,
          direction,
          amountCents,
          currency,
        }));
      expect(journalAmounts(saleJournal.lines)).toHaveLength(3);
      expect(journalAmounts(saleJournal.lines)).toEqual(expect.arrayContaining(postedAmounts));
      const salePosting = await http
        .get(`/accounting/journal-entries/${saleJournalId}`)
        .set(reviewerHeaders)
        .expect(200);
      expect(salePosting.body.entry.managedBySource).toBe(true);
      const standaloneReversal = await http
        .post(`/accounting/journal-entries/${saleJournalId}/reverse`)
        .set(reviewerHeaders)
        .set(key())
        .send({ reversalDate: businessDate, reversalMemo: "Return cash sale" })
        .expect(400);
      expect(standaloneReversal.body.detail).toContain(
        "Reverse this posting from its entry in Cash Management"
      );

      await http
        .post(`/cash-registers/${register.id}/day-closes/${saleDate}/submit`)
        .set(reviewerHeaders)
        .set(key())
        .send({ mode: "SKIPPED" })
        .expect(201);
      const closedDayCorrection = await http
        .post(`/cash-registers/${register.id}/closed-days/${saleDate}/corrections`)
        .set(reviewerHeaders)
        .set(key())
        .send({
          correctionType: "REVERSE_ENTRY",
          occurredAt: now.toISOString(),
          reason: "Return cash sale",
          originalEntryId: saleEntry.id,
        })
        .expect(409);
      expect(closedDayCorrection.body.code).toBe("CashManagement:LinkedPostingRequiresReversal");

      const reverse = (headers: Record<string, string>) =>
        http
          .post(`/cash-entries/${saleEntry.id}/reverse`)
          .set(reviewerHeaders)
          .set(headers)
          .send({ reason: "Return cash sale" });
      const balanceBeforeReversal = await prisma.cashRegister.findUniqueOrThrow({
        where: { id: register.id },
      });
      await prisma.accountingPeriod.updateMany({ where: { tenantId }, data: { status: "Closed" } });
      const failedReversal = await reverse(key()).expect(400);
      expect(failedReversal.body.detail).toContain("The posting period is closed");
      expect(
        await prisma.cashEntry.count({ where: { ...scope, reversalOfEntryId: saleEntry.id } })
      ).toBe(0);
      expect(
        await prisma.journalEntry.count({ where: { tenantId, reversesEntryId: saleJournalId } })
      ).toBe(0);
      expect(
        await prisma.cashRegister.findUniqueOrThrow({ where: { id: register.id } })
      ).toMatchObject({ currentBalanceCents: balanceBeforeReversal.currentBalanceCents });
      await prisma.accountingPeriod.updateMany({ where: { tenantId }, data: { status: "Open" } });
      const reversalKey = key();
      const reversed = await reverse(reversalKey).expect(201);
      expect((await reverse(reversalKey).expect(201)).body).toEqual(reversed.body);
      expect(
        await prisma.cashEntry.count({ where: { ...scope, reversalOfEntryId: saleEntry.id } })
      ).toBe(1);
      const reversalId = z.string().parse(reversed.body.entry.id);
      expect(reversed.body.entry).toMatchObject({
        dayKey: businessDate,
        reversalOfEntryId: saleEntry.id,
        direction: "OUT",
        grossAmountCents: 11_900,
        netAmountCents: 10_000,
        taxAmountCents: 1900,
        balanceAfterCents: balanceBeforeReversal.currentBalanceCents - 11_900,
      });
      expect(
        await prisma.cashEntry.findUniqueOrThrow({ where: { id: saleEntry.id } })
      ).toMatchObject({ reversedByEntryId: reversalId });
      const reversals = await prisma.journalEntry.findMany({
        where: { tenantId, reversesEntryId: saleJournalId },
        include: { lines: true },
      });
      expect(reversals).toHaveLength(1);
      expect(reversals[0]).toMatchObject({
        sourceType: "CashEntry",
        sourceId: reversalId,
        sourceRef: sale.id,
        postingDate: new Date(businessDate),
        status: "Posted",
      });
      expect(journalAmounts(reversals[0].lines)).toHaveLength(3);
      expect(journalAmounts(reversals[0].lines)).toEqual(
        expect.arrayContaining(
          postedAmounts.map((line) => ({
            ...line,
            direction: line.direction === "Debit" ? "Credit" : "Debit",
          }))
        )
      );
      expect(
        await prisma.journalEntry.findUniqueOrThrow({ where: { id: saleJournalId } })
      ).toMatchObject({ status: "Reversed", reversedByEntryId: reversals[0].id });

      const duringClose = await prepareNext("Expense awaiting approval during close", 375);
      const cashRepo = app.get(PrismaCashRepository);
      const findRegister = cashRepo.findRegisterById.bind(cashRepo);
      const beforeApprovalLock = Promise.withResolvers<void>();
      const resumeApproval = Promise.withResolvers<void>();
      let paused = false;
      // Pause approval just before its write lock so the actual close can commit first.
      const gate = vi.spyOn(cashRepo, "findRegisterById").mockImplementation(async (...args) => {
        if (args[4]?.lockForWrite && !paused) {
          paused = true;
          beforeApprovalLock.resolve();
          await resumeApproval.promise;
        }
        return findRegister(...args);
      });
      const racingApproval = duringClose.approve().then((response) => response);
      try {
        await Promise.race([
          beforeApprovalLock.promise,
          racingApproval.then(() => {
            throw new Error("Approval completed before acquiring its register lock");
          }),
        ]);
        await http
          .post(`/cash-registers/${register.id}/day-closes/${businessDate}/submit`)
          .set(reviewerHeaders)
          .set(key())
          .send({ mode: "SKIPPED" })
          .expect(201);
      } finally {
        resumeApproval.resolve();
        gate.mockRestore();
      }
      const afterClose = await racingApproval;
      expect(afterClose.status).toBe(409);
      expect(afterClose.body.code).toBe("CashManagement:DayAlreadyClosed");
      expect(
        await prisma.cashEntry.count({ where: { ...scope, referenceId: duringClose.id } })
      ).toBe(0);
      expect(
        await prisma.journalEntry.count({ where: { tenantId, sourceRef: duringClose.id } })
      ).toBe(0);
    } finally {
      await app.close();
      await prisma.onModuleDestroy();
    }
  }, 120_000);
});
