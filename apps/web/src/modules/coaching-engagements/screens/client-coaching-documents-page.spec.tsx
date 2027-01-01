// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { I18nextProvider } from "react-i18next";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import i18n from "@corely/web-shared/shared/i18n";
import ClientCoachingDocumentsPage from "./ClientCoachingDocumentsPage";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.location.hash = "";
});

it("offers a new link when the current one expires before a question is asked", async () => {
  window.location.hash = "a".repeat(64);
  const fetchMock = vi.fn(async () => Response.json({ documents: ["invoice"], assistant: true }));
  vi.stubGlobal("fetch", fetchMock);
  render(
    <QueryClientProvider client={new QueryClient()}>
      <I18nextProvider i18n={i18n}>
        <MemoryRouter initialEntries={["/w/studio/coaching-documents/engagement"]}>
          <Routes>
            <Route
              path="/w/:workspaceSlug/coaching-documents/:engagementId"
              element={<ClientCoachingDocumentsPage />}
            />
          </Routes>
        </MemoryRouter>
      </I18nextProvider>
    </QueryClientProvider>
  );
  fireEvent.change(await screen.findByLabelText("Your question"), {
    target: { value: "What did I plan?" },
  });
  fetchMock.mockImplementation(async () => new Response(null, { status: 404 }) as never);
  fireEvent.click(screen.getByRole("button", { name: "Ask" }));

  expect(await screen.findByText(/has expired. Request a fresh link/)).toBeTruthy();
  expect(screen.getByLabelText("Email address")).toBeTruthy();
  expect(screen.queryByText(/Your documents above still work/)).toBeNull();
});
