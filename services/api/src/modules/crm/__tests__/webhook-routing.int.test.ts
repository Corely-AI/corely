import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createImportTestContext, type ImportTestContext } from "./crm-import-test-context";
import { IntegrationConnectionResolverService } from "../../integrations";
vi.setConfig({ hookTimeout: 120_000, testTimeout: 120_000 });
describe("Verified inbound recipient routing (PostgreSQL)", () => {
  let t: ImportTestContext;
  beforeAll(async () => {
    t = await createImportTestContext();
  });
  afterAll(async () => {
    await t?.close();
  });
  it("resolves only one tenant from active credentialed recipient configuration and rejects ambiguity", async () => {
    const owner = await t.org("routing-owner"),
      foreign = await t.org("routing-foreign");
    const create = async (
      auth: Record<string, string>,
      workspaceId: string,
      fromAddress: string,
      secret?: string
    ) => {
      const result = await t.api
        .post("/integrations/connections")
        .set(auth)
        .send({
          workspaceId,
          kind: "resend",
          authMethod: "api_key",
          displayName: "Synthetic inbound",
          config: { fromAddress },
          secret,
        })
        .expect(201);
      return result.body.connection.id as string;
    };
    const resolver = t.module.get(IntegrationConnectionResolverService);
    await create(owner.auth, owner.workspaceId, "sales@example.test", "synthetic-key");
    expect(await resolver.resolveResendWebhookTenant(["SALES@example.test"])).toBe(owner.tenantId);
    expect(await resolver.resolveResendWebhookTenant(["other@example.test"])).toBeNull();
    const duplicate = await create(
      foreign.auth,
      foreign.workspaceId,
      "sales@example.test",
      "synthetic-foreign-key"
    );
    expect(await resolver.resolveResendWebhookTenant(["sales@example.test"])).toBeNull();
    await t.api
      .patch("/integrations/connections/" + duplicate)
      .set(foreign.auth)
      .send({ status: "disabled" })
      .expect(200);
    expect(await resolver.resolveResendWebhookTenant(["sales@example.test"])).toBe(owner.tenantId);
    await create(foreign.auth, foreign.workspaceId, "uncredentialed@example.test");
    expect(await resolver.resolveResendWebhookTenant(["uncredentialed@example.test"])).toBeNull();
    expect(await resolver.resolveResendWebhookTenant([])).toBeNull();
    expect(
      await resolver.resolveResendWebhookTenant(
        Array.from({ length: 101 }, () => "sales@example.test")
      )
    ).toBeNull();
  });
});
