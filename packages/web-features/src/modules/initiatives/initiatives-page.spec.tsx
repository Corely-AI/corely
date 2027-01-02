import { render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { initiativeId, mockClient } from "./initiatives-fixtures";
import { InitiativesPage } from "./initiatives-page";

vi.mock("react-i18next", () => ({ useTranslation: () => ({ i18n: { language: "pt-PT" } }) }));
vi.mock("@corely/web-shared/lib/api-client", () => ({ apiClient: {} }));
vi.mock("@corely/web-shared/lib/auth-provider", () => ({
  useAuth: () => ({ user: { userId: "user-manager", activeTenantId: "tenant" } }),
}));
vi.mock("@corely/web-shared/shared/workspaces/workspace-provider", () => ({
  useWorkspace: () => ({ activeWorkspaceId: "workspace" }),
}));
vi.mock("@corely/web-shared/shared/workspaces/workspace-config-provider", () => ({
  useWorkspaceConfig: () => ({ hasCapability: () => false }),
}));
vi.mock("./initiatives-client", () => ({ createInitiativesClient: () => mockClient() }));

it("formats dates for the region of the selected language", async () => {
  render(
    <MemoryRouter initialEntries={[`/initiatives/${initiativeId}`]}>
      <Routes>
        <Route path="/initiatives/:initiativeId" element={<InitiativesPage view="detail" />} />
      </Routes>
    </MemoryRouter>
  );
  expect(await screen.findByText("30/06/2027")).toBeInTheDocument();
});
