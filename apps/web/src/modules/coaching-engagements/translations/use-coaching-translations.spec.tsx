// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { I18nextProvider, useTranslation } from "react-i18next";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import i18n from "@corely/web-shared/shared/i18n";
import de from "@corely/web-shared/shared/i18n/locales/de.json";
import en from "@corely/web-shared/shared/i18n/locales/en.json";
import { useWorkspacePageTranslations } from "./use-coaching-translations";

const key = "coachingDocuments.title";
const shipped = de.coachingDocuments.title;

function Title({ workspaceSlug }: { workspaceSlug: string }) {
  useWorkspacePageTranslations(workspaceSlug);
  return <h1>{useTranslation().t(key)}</h1>;
}

function Plain() {
  return <h1>{useTranslation().t(key)}</h1>;
}

const wrap = (client: QueryClient, page: React.ReactNode) => (
  <QueryClientProvider client={client}>
    <I18nextProvider i18n={i18n}>{page}</I18nextProvider>
  </QueryClientProvider>
);

beforeAll(async () => {
  await i18n.changeLanguage("de");
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("drops a workspace's approved text when another workspace or page is shown", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) =>
      url.includes("/w/first/")
        ? Response.json({
            translations: [{ key, source: en.coachingDocuments.title, text: "Deine Unterlagen" }],
          })
        : new Response(null, { status: 503 })
    )
  );
  const client = new QueryClient();
  const heading = () => screen.getByRole("heading").textContent;
  const view = render(wrap(client, <Title workspaceSlug="first" />));
  await waitFor(() => expect(heading()).toBe("Deine Unterlagen"));

  // The second workspace's own texts cannot be loaded.
  view.rerender(wrap(client, <Title workspaceSlug="second" />));
  await waitFor(() => expect(heading()).toBe(shipped));

  view.rerender(wrap(client, <Title workspaceSlug="first" />));
  await waitFor(() => expect(heading()).toBe("Deine Unterlagen"));
  view.rerender(wrap(client, <Plain />));
  await waitFor(() => expect(heading()).toBe(shipped));
});
