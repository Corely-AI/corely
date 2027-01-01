// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { I18nextProvider } from "react-i18next";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import i18n from "@corely/web-shared/shared/i18n";
import en from "@corely/web-shared/shared/i18n/locales/en.json";
import CommunityTranslationsPage from "./community-translations-page";

const copy = en.ui["coaching-translations"];

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.location.hash = "";
});

it("keeps a translation that is being written when a background refresh fails", async () => {
  window.location.hash = "a".repeat(64);
  const fetchMock = vi.fn(async () => Response.json({ locale: "de", translations: [] }));
  vi.stubGlobal("fetch", fetchMock);
  const client = new QueryClient();
  render(
    <QueryClientProvider client={client}>
      <I18nextProvider i18n={i18n}>
        <MemoryRouter initialEntries={["/w/studio/coaching-translations/de"]}>
          <Routes>
            <Route
              path="/w/:workspaceSlug/coaching-translations/:locale"
              element={<CommunityTranslationsPage />}
            />
          </Routes>
        </MemoryRouter>
      </I18nextProvider>
    </QueryClientProvider>
  );
  const [suggest] = await screen.findAllByRole("button", { name: new RegExp(`^${copy.suggest}:`) });
  fireEvent.click(suggest);
  const draft = () => screen.getByLabelText<HTMLTextAreaElement>(copy["your-translation"]);
  fireEvent.change(draft(), { target: { value: "Mein Entwurf" } });

  fetchMock.mockImplementation(async () => new Response(null, { status: 429 }) as never);
  await act(async () => {
    await client.refetchQueries({ queryKey: ["community-translations"] });
    // The page renders the failure in a later task.
    await new Promise((resolve) => setTimeout(resolve, 20));
  });

  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(draft().value).toBe("Mein Entwurf");
});
