// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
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

async function openPage() {
  window.location.hash = "a".repeat(64);
  const fetchMock = vi.fn(async () => Response.json({ documents: ["invoice"], assistant: true }));
  vi.stubGlobal("fetch", fetchMock);
  const queries = new QueryClient();
  render(
    <QueryClientProvider client={queries}>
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
  return { fetchMock, queries };
}

async function failRefresh(
  fetchMock: Awaited<ReturnType<typeof openPage>>["fetchMock"],
  queries: QueryClient
) {
  fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
  await act(async () => {
    await queries.refetchQueries({ queryKey: ["coaching-document-list"] });
    // React Query renders the failure after the refetch has resolved.
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
}

it("offers a new link when the current one expires before a question is asked", async () => {
  const { fetchMock, queries } = await openPage();
  fetchMock.mockImplementation(async () => new Response(null, { status: 404 }) as never);
  fireEvent.click(screen.getByRole("button", { name: "Ask" }));

  expect(await screen.findByText(/has expired. Request a fresh link/)).toBeTruthy();
  expect(screen.getByLabelText("Email address")).toBeTruthy();
  expect(screen.queryByLabelText("Your question")).toBeNull();
  expect(screen.queryByRole("button", { name: /Download/ })).toBeNull();

  await failRefresh(fetchMock, queries);
  expect(screen.getByLabelText("Email address")).toBeTruthy();
  expect(screen.queryByLabelText("Your question")).toBeNull();
});

it("keeps the question when a background refresh fails", async () => {
  const { fetchMock, queries } = await openPage();
  await failRefresh(fetchMock, queries);

  expect(screen.getByLabelText<HTMLTextAreaElement>("Your question").value).toBe(
    "What did I plan?"
  );
  expect(screen.queryByText(/has expired/)).toBeNull();
});
