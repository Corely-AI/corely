import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { ClaimPaymentSource } from "../../application/claims/claim-payment-source";
import { claimDatabase, claimReviewSettings, createClaimFixture } from "./claim-fixture";

describe.skipIf(!claimDatabase)("payment batch claim candidates", () => {
  it("uses a stable cursor when claims are edited and excludes an empty payee from selection", async () => {
    const f = await createClaimFixture();
    try {
      await f.settings.save(claimReviewSettings(), randomUUID(), f.ctx("root"));
      const submitted = await f.submitted();
      await f.approve(submitted);
      const original = (await f.repo.get(f, submitted.id))!;
      const copies = Array.from({ length: 28 }, () => ({ ...original, id: randomUUID() }));
      await f.repo.transaction(f, async (tx) => {
        for (const claim of copies) {
          await f.repo.save(f, claim, tx);
        }
      });
      const actor = {
        ...f.ctx("bea"),
        tenantId: f.tenantId,
        workspaceId: f.workspaceId,
        userId: "bea",
      };
      const reader = new ClaimPaymentSource(f.repo, f.access);
      const first = await reader.list(actor);
      expect(first.lines).toHaveLength(25);
      expect(first.nextCursor).toBe(first.lines.at(-1)?.source.id);

      const anchor = (await f.repo.get(f, first.nextCursor!))!;
      const edited = (await f.repo.get(f, first.lines[0].source.id))!;
      await f.repo.transaction(f, async (tx) => {
        await f.repo.save(f, { ...anchor, status: "WITHDRAWN" }, tx);
        await f.repo.save(f, { ...edited, employeeName: "  ", version: edited.version + 1 }, tx);
      });
      const second = await reader.list(actor, first.nextCursor!);
      expect(second.nextCursor).toBeNull();
      expect(second.lines).toHaveLength(4);
      expect(new Set([...first.lines, ...second.lines].map(({ source }) => source.id))).toEqual(
        new Set([original, ...copies].map(({ id }) => id))
      );
      await expect(reader.find(actor, edited.id)).resolves.toMatchObject({
        payee: null,
        issue: "MISSING_PAYEE",
      });
      const third = await reader.list(actor);
      expect(third.lines.find(({ source }) => source.id === edited.id)?.issue).toBe(
        "MISSING_PAYEE"
      );
    } finally {
      await f.close();
    }
  });
});
