import { describe, expect, it, vi } from "vitest";
import { InvitePortalUserUseCase } from "../invite-portal-user.usecase";

type Deps = ConstructorParameters<typeof InvitePortalUserUseCase>[0];

function setup(slug: string | null) {
  const sendInvite = vi.fn(async (_request: { portalUrl: string }) => undefined);
  const deps = {
    logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
    userRepo: { findByEmail: async () => ({ getId: () => "user-1", getPartyId: () => "party-1" }) },
    partyRepo: { findPartyById: async () => ({ displayName: "Synthetic Student" }) },
    roleRepo: { findBySystemKey: async () => ({ id: "role-1" }) },
    membershipRepo: { findByTenantAndUser: async () => ({ id: "membership-1" }) },
    emailSender: { sendInvite },
    workspaces: { getWorkspaceById: async () => ({ slug }) },
    webBaseUrl: "https://app.example.test",
  } as unknown as Deps;
  return { sendInvite, invite: new InvitePortalUserUseCase(deps) };
}

describe("InvitePortalUserUseCase", () => {
  it("links the invitation to the workspace portal in the web app", async () => {
    const { sendInvite, invite } = setup("studio");
    await invite.execute(
      { email: "student@example.test", partyId: "party-1", role: "STUDENT" },
      { tenantId: "tenant-1", workspaceId: "workspace-1" }
    );
    expect(sendInvite).toHaveBeenCalledWith(
      expect.objectContaining({ portalUrl: "https://app.example.test/w/studio/portal" })
    );
  });
});
