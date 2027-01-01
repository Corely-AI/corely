// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import i18n from "@corely/web-shared/shared/i18n";
import { ClientHistoryAssistant } from "./client-history-assistant";

function ask(answer: () => Promise<unknown>) {
  const request = vi.fn(answer);
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ClientHistoryAssistant ask={request} />
    </QueryClientProvider>
  );
  fireEvent.change(screen.getByLabelText("Your question"), {
    target: { value: "  What did I plan?  " },
  });
  fireEvent.click(screen.getByRole("button", { name: "Ask" }));
  return request;
}

describe("ClientHistoryAssistant", () => {
  beforeAll(() => i18n.changeLanguage("en"));
  afterEach(cleanup);

  it("shows the answer with its sessions and says when records were left out", async () => {
    const request = ask(async () => ({
      status: "answered",
      answer: "You planned to delegate the weekly report.",
      sources: [{ kind: "debrief", sequenceNo: 2, sessionAt: "2027-01-12T09:00:00.000Z" }],
      checkedAt: "2027-01-20T09:00:00.000Z",
      omittedRecords: 3,
    }));
    expect(await screen.findByText("You planned to delegate the weekly report.")).toBeTruthy();
    expect(screen.getByText(/Your debrief after session 2, Jan 12, 2027/)).toBeTruthy();
    expect(screen.getByText(/some older records were not read/)).toBeTruthy();
    expect(request).toHaveBeenCalledWith("What did I plan?");
  });

  it("says when the records hold no answer", async () => {
    ask(async () => ({ status: "insufficient" }));
    expect(await screen.findByText(/do not answer this question/)).toBeTruthy();
  });

  it("keeps the documents usable when the request fails", async () => {
    ask(() => Promise.reject(new Error("offline")));
    expect(await screen.findByText(/No answer is available right now/)).toBeTruthy();
  });
});
