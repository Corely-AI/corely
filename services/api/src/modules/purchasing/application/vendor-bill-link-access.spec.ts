import { describe, expect, it, vi } from "vitest";
import { VendorBillLinkAccess } from "./vendor-bill-link-access";

const ctx = { tenantId: "tenant", workspaceId: "workspace", userId: "user" };
interface Options {
  enabled?: boolean;
  allowed?: string[];
  denied?: string[];
  workspaceId?: string | null;
}
function setup({
  enabled = true,
  allowed = ["purchasing.read"],
  denied = [],
  workspaceId = "workspace",
}: Options = {}) {
  const findById = vi.fn(async () => ({
    id: "bill-1",
    workspaceId,
    billNumber: "RE-77",
    billDate: "2026-11-02",
    supplierName: "Secret supplier",
    totalCents: 129900,
  }));
  const access = new VendorBillLinkAccess(
    { findById } as never,
    { execute: async () => ({ permissions: { allowAll: false, allowed, denied } }) } as never,
    { isAppEnabled: async () => enabled } as never
  );
  return { access, findById };
}

describe("VendorBillLinkAccess", () => {
  it("returns only what identifies the bill", async () => {
    expect(await setup().access.find("bill-1", ctx)).toEqual({
      vendorBillId: "bill-1",
      billNumber: "RE-77",
      billDate: "2026-11-02",
    });
  });

  it.each<[string, Options]>([
    ["Purchasing is disabled", { enabled: false }],
    ["the reader lacks purchasing.read", { allowed: [] }],
    ["purchasing.read is denied", { denied: ["purchasing.read"] }],
  ])("does not read the bill when %s", async (_name, options) => {
    const { access, findById } = setup(options);
    expect(await access.find("bill-1", ctx)).toBeNull();
    expect(findById).not.toHaveBeenCalled();
  });

  it.each(["other", null])("hides a bill of workspace %s", async (workspaceId) => {
    expect(await setup({ workspaceId }).access.find("bill-1", ctx)).toBeNull();
  });

  it("needs a complete workspace context", async () => {
    expect(await setup().access.find("bill-1", { ...ctx, workspaceId: undefined })).toBeNull();
  });
});
