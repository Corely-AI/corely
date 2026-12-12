import { ForbiddenException, NotFoundException } from "@nestjs/common";
import { describe, expect, it, vi } from "vitest";
import type { UseCaseContext } from "@corely/kernel";
import type { OperationalRequestsUseCase } from "../../requests/public";
import { EquipmentRequestLinksAdapter } from "../infrastructure/equipment-request-links.adapter";

const ctx: UseCaseContext = { tenantId: "t", workspaceId: "w", userId: "u" };
const adapter = (detail: () => Promise<unknown>) => {
  const spy = vi.fn(detail);
  return {
    spy,
    links: new EquipmentRequestLinksAdapter({
      detail: spy,
    } as unknown as OperationalRequestsUseCase),
  };
};

describe("EquipmentRequestLinksAdapter", () => {
  it("accepts only an equipment request the caller can open, in any status", async () => {
    const { links, spy } = adapter(async () => ({ kind: "EQUIPMENT", status: "SUBMITTED" }));
    expect(await links.isLinkable("req-1", ctx)).toBe(true);
    expect(spy).toHaveBeenCalledWith("req-1", ctx);
    for (const kind of ["GENERAL", "ABSENCE"]) {
      expect(await adapter(async () => ({ kind })).links.isLinkable("req-1", ctx)).toBe(false);
    }
  });

  it("treats a hidden, unknown or disabled request source as not linkable", async () => {
    for (const error of [new NotFoundException(), new ForbiddenException()]) {
      const { links } = adapter(async () => {
        throw error;
      });
      expect(await links.isLinkable("req-1", ctx)).toBe(false);
    }
  });

  it("does not hide an unexpected failure", async () => {
    const { links } = adapter(async () => {
      throw new Error("database unavailable");
    });
    await expect(links.isLinkable("req-1", ctx)).rejects.toThrow("database unavailable");
  });
});
