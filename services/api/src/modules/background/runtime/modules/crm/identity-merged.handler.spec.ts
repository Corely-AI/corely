import { describe, expect, it } from "vitest";
import { createIdentityMergeHandlers } from "./identity-merged.handler";
describe("identity merge outbox delivery", () => {
  it("acknowledges recorded facts and permanently rejects malformed deliveries", async () => {
    const [handler] = createIdentityMergeHandlers();
    const event = {
      id: "event",
      tenantId: "tenant",
      eventType: "party.identity.merged",
      payload: { sourceId: "source", targetId: "target" },
    };
    await expect(handler.handle(event)).resolves.toBeUndefined();
    for (const invalid of [
      { ...event, tenantId: "" },
      { ...event, eventType: "other" },
      { ...event, payload: {} },
      { ...event, payload: { sourceId: "same", targetId: "same" } },
    ]) {
      await expect(handler.handle(invalid)).rejects.toMatchObject({ permanent: true });
    }
  });
});
