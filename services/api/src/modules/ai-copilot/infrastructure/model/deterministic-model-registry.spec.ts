import { stepCountIs, streamText, tool } from "ai";
import { afterEach, expect, it, vi } from "vitest";
import { z } from "zod";
import {
  activateScenario,
  deactivateScenario,
  DeterministicLanguageModel,
} from "./deterministic-model-registry";

const tenantId = "deterministic-test";

afterEach(() => deactivateScenario(tenantId));

it("streams text and uses the prior confirmation result in a follow-up tool call", async () => {
  activateScenario(tenantId, {
    id: "confirmation",
    steps: [
      {
        assistantText: "Preparing.",
        toolCalls: [{ name: "prepare_cash_day_confirmation", args: {} }],
      },
      {
        assistantText: "Confirming.",
        toolCalls: [{ name: "confirm", args: { confirmationId: "$$LAST_CONFIRMATION_ID$$" } }],
      },
    ],
  });
  const confirm = vi.fn(async (_input: { confirmationId: string }) => ({ confirmed: true }));
  const { textStream, finishReason } = streamText({
    model: new DeterministicLanguageModel(tenantId),
    prompt: "Prepare and confirm.",
    stopWhen: stepCountIs(2),
    tools: {
      prepare_cash_day_confirmation: tool({
        inputSchema: z.object({}),
        execute: async () => ({ id: "confirmation-example" }),
      }),
      confirm: tool({
        inputSchema: z.object({ confirmationId: z.string() }),
        execute: confirm,
      }),
    },
  });
  const text: string[] = [];
  for await (const chunk of textStream) {
    text.push(chunk);
  }
  expect(text.join("")).toBe("Preparing.Confirming.");
  expect(await finishReason).toBe("tool-calls");
  expect(confirm).toHaveBeenCalledWith(
    { confirmationId: "confirmation-example" },
    expect.anything()
  );
}, 10_000);
