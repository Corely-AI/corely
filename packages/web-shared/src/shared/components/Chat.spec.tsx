import React from "react";
import { act, cleanup, render, screen } from "@testing-library/react";
import { lastAssistantMessageIsCompleteWithToolCalls, type ChatInit } from "ai";
import { afterEach, expect, it, vi } from "vitest";
import type { CopilotChatMessage } from "@corely/web-shared/lib/copilot-api";
import { Chat } from "./Chat";

const state = vi.hoisted(() => ({
  onData: undefined as ((data: unknown) => void) | undefined,
  onFinish: undefined as ChatInit<CopilotChatMessage>["onFinish"],
  setMessages: vi.fn(),
}));

vi.mock("@ai-sdk/react", () => ({
  useChat: (options: ChatInit<CopilotChatMessage>) => {
    state.onFinish = options.onFinish;
    return { messages: [], status: "ready", setMessages: state.setMessages };
  },
}));
vi.mock("@corely/web-shared/lib/copilot-api", () => ({
  fetchCopilotHistory: async () => [],
  shouldContinueCopilotTurn: (messages: CopilotChatMessage[]) =>
    lastAssistantMessageIsCompleteWithToolCalls({ messages }),
  useCopilotChatOptions: (options: { onData: (data: unknown) => void }) => {
    state.onData = options.onData;
    return { options: {}, runId: "draft", apiBase: "", workspaceId: "fixture", accessToken: "" };
  },
}));
vi.mock("@corely/web-shared/shared/i18n", () => ({ default: { t: (key: string) => key } }));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string, fallback?: string) => fallback ?? key }),
}));

afterEach(cleanup);

function finish(parts: CopilotChatMessage["parts"], isError = false) {
  const message: CopilotChatMessage = { id: "reply", role: "assistant", parts };
  act(() =>
    state.onFinish?.({ message, messages: [message], isError, isAbort: false, isDisconnect: false })
  );
}

it("keeps the first chat mounted until a successful response finishes", async () => {
  const resolveRun = vi.fn();
  await act(async () => {
    render(<Chat activeModule="assistant" runIdMode="controlled" onRunIdResolved={resolveRun} />);
  });
  act(() => state.onData?.({ type: "data-run", data: { runId: "thread-fixture" } }));
  expect(resolveRun).not.toHaveBeenCalled();
  finish([{ type: "text", text: "Synthetic answer" }]);
  expect(resolveRun).toHaveBeenCalledWith("thread-fixture");
  expect(screen.queryByRole("alert")).toBeNull();
});

it("keeps the original chat mounted through an automatic tool follow-up", async () => {
  const resolveRun = vi.fn();
  await act(async () => {
    render(<Chat activeModule="assistant" runIdMode="controlled" onRunIdResolved={resolveRun} />);
  });
  act(() => state.onData?.({ type: "data-run", data: { runId: "thread-fixture" } }));
  finish([
    { type: "step-start" },
    {
      type: "dynamic-tool",
      toolName: "lookup",
      toolCallId: "tool-1",
      state: "output-available",
      input: {},
      output: "found",
    },
  ]);
  expect(resolveRun).not.toHaveBeenCalled();
  finish([{ type: "text", text: "I found a match." }]);
  expect(resolveRun).toHaveBeenCalledTimes(1);
  expect(resolveRun).toHaveBeenCalledWith("thread-fixture");
});

it.each([false, true])(
  "shows a reply failure without navigating (stream error: %s)",
  async (isError) => {
    const resolveRun = vi.fn();
    await act(async () => {
      render(<Chat activeModule="assistant" runIdMode="controlled" onRunIdResolved={resolveRun} />);
    });
    act(() => state.onData?.({ type: "data-run", data: { runId: "thread-fixture" } }));
    finish([{ type: "step-start" }], isError);
    expect(resolveRun).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toContain(
      "The Assistant could not return a reply."
    );
  }
);
