import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { CrmFollowUpProposalSchema } from "@corely/contracts";
import { CrmReviewedFollowUpService } from "../application/services/crm-reviewed-follow-up.service";
import { CLOCK_PORT_TOKEN, type ClockPort } from "../../../shared/ports/clock.port";
import { CrmAiFeatureGateService } from "../application/services/crm-ai-feature-gate.service";
import { createImportTestContext, type ImportTestContext } from "./crm-import-test-context";
import {
  ROLE_PERMISSION_GRANT_REPOSITORY_TOKEN,
  type RolePermissionGrantRepositoryPort,
} from "../../identity/application/ports/role-permission-grant-repository.port";
vi.setConfig({ hookTimeout: 120_000, testTimeout: 120_000 });
describe("Reviewed CRM follow-ups (PostgreSQL)", () => {
  let t: ImportTestContext;
  beforeAll(async () => {
    t = await createImportTestContext();
  });
  afterAll(async () => {
    await t?.close();
  });
  async function fixture(label: string) {
    const owner = await t.org(label);
    const partyId = (
      await t.api
        .post("/customers")
        .set(owner.auth)
        .send({ displayName: "Review identity" })
        .expect(201)
    ).body.id as string;
    const dealId = (
      await t.api
        .post("/crm/deals")
        .set(owner.auth)
        .send({ title: "Review deal", partyId })
        .expect(201)
    ).body.id as string;
    const input = {
      dealId,
      subject: "Review the next step",
      dueAt: new Date(Date.now() + 86400000).toISOString(),
    };
    return { ...owner, dealId, input };
  }
  async function review(owner: Awaited<ReturnType<typeof fixture>>) {
    return CrmFollowUpProposalSchema.parse(
      (
        await t.api
          .post("/crm/reports/follow-ups/review")
          .set(owner.auth)
          .send(owner.input)
          .expect(201)
      ).body
    );
  }
  const apply = (auth: Record<string, string>, proposal: unknown, confirmed = true) =>
    t.api.post("/crm/reports/follow-ups/apply").set(auth).send({ proposal, confirmed });
  it("works without AI, requires exact approval, binds actor scope, and replays one effect", async () => {
    const owner = await fixture("follow-up-manual"),
      foreign = await fixture("follow-up-foreign");
    const gate = vi
      .spyOn(t.module.get(CrmAiFeatureGateService), "assertEnabled")
      .mockRejectedValue(new Error("AI disabled"));
    try {
      const proposal = await review(owner);
      await apply(owner.auth, proposal, false).expect(400);
      await apply(owner.auth, { ...proposal, subject: "Tampered" }).expect(403);
      await apply(foreign.auth, proposal).expect(403);
      const first = await apply(owner.auth, proposal).expect(201),
        replay = await apply(owner.auth, proposal).expect(201);
      expect(replay.body).toEqual(first.body);
      expect(
        await t.db.client.activity.count({
          where: { tenantId: owner.tenantId, type: "TASK", dealId: owner.dealId },
        })
      ).toBe(1);
      expect(gate).not.toHaveBeenCalled();
      await t.api
        .post("/crm/reports/follow-ups/review")
        .set(owner.auth)
        .send(owner.input)
        .expect(409);
    } finally {
      gate.mockRestore();
    }
  });
  it("rejects changed source data or activity history and concurrent independent proposals", async () => {
    const owner = await fixture("follow-up-fresh");
    const first = await review(owner);
    await t.api
      .patch("/crm/deals/" + owner.dealId)
      .set(owner.auth)
      .send({ title: "Changed source" })
      .expect(200);
    await apply(owner.auth, first).expect(409);
    const second = await review(owner);
    await t.api
      .post("/crm/activities")
      .set(owner.auth)
      .send({ type: "NOTE", subject: "New history", dealId: owner.dealId })
      .expect(201);
    await apply(owner.auth, second).expect(409);
    const a = await review(owner),
      b = await review(owner);
    const responses = await Promise.all([apply(owner.auth, a), apply(owner.auth, b)]);
    expect(responses.map((response) => response.status).sort()).toEqual([201, 409]);
    expect(
      await t.db.client.activity.count({ where: { tenantId: owner.tenantId, type: "TASK" } })
    ).toBe(1);
  });
  it("binds a proposal to its originating assistant run and rechecks access before cached replay", async () => {
    const owner = await fixture("follow-up-run");
    const service = t.module.get(CrmReviewedFollowUpService);
    const ctx = { tenantId: owner.tenantId, workspaceId: owner.workspaceId, userId: owner.userId };
    const proposal = await service.propose(owner.input, ctx, "run-original");
    await expect(service.apply(proposal, ctx, true, "run-other")).rejects.toThrow(
      "another context"
    );
    await apply(owner.auth, proposal).expect(403);
    await service.apply(proposal, ctx, true, "run-original");
    const member = await t.db.client.membership.findUniqueOrThrow({
      where: { id: owner.membershipId },
    });
    await t.module
      .get<RolePermissionGrantRepositoryPort>(ROLE_PERMISSION_GRANT_REPOSITORY_TOKEN)
      .replaceAll(owner.tenantId, member.roleId, [{ key: "crm.deals.read", effect: "ALLOW" }]);
    await expect(service.apply(proposal, ctx, true, "run-original")).rejects.toThrow();
    expect(
      await t.db.client.activity.count({ where: { tenantId: owner.tenantId, type: "TASK" } })
    ).toBe(1);
  });
  it("rejects expired proposals and revoked permissions without writing a task", async () => {
    const owner = await fixture("follow-up-expiry"),
      proposal = await review(owner);
    const later = new Date(Date.parse(proposal.expiresAt) + 1);
    const clocks = [...new Set(t.module.get<ClockPort>(CLOCK_PORT_TOKEN, { each: true }))].map(
      (clock) => vi.spyOn(clock, "now").mockReturnValue(later)
    );
    try {
      await apply(owner.auth, proposal).expect(409);
    } finally {
      clocks.forEach((spy) => spy.mockRestore());
    }
    const current = await review(owner);
    const member = await t.db.client.membership.findUniqueOrThrow({
      where: { id: owner.membershipId },
    });
    await t.module
      .get<RolePermissionGrantRepositoryPort>(ROLE_PERMISSION_GRANT_REPOSITORY_TOKEN)
      .replaceAll(owner.tenantId, member.roleId, [
        { key: "crm.deals.read", effect: "ALLOW" },
        { key: "crm.activities.read", effect: "ALLOW" },
      ]);
    await apply(owner.auth, current).expect(403);
    expect(
      await t.db.client.activity.count({ where: { tenantId: owner.tenantId, type: "TASK" } })
    ).toBe(0);
  });
});
