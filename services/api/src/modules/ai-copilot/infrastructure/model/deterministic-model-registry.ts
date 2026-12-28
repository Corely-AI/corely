import type { LanguageModel } from "ai";

type ProviderModel = Extract<LanguageModel, { specificationVersion: "v4" }>;
type StreamResult = Awaited<ReturnType<ProviderModel["doStream"]>>;
type StreamPart = StreamResult["stream"] extends ReadableStream<infer Part> ? Part : never;
type StreamOptions = Parameters<ProviderModel["doStream"]>[0];

const usage = {
  inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 10, text: 10, reasoning: 0 },
};

export type DeterministicScenario = {
  id: string;
  steps: Array<{
    expectedIntent?: string;
    assistantText?: string;
    toolCalls?: Array<{
      name: string;
      args: Record<string, unknown>;
    }>;
  }>;
};

// Global in-memory registry of scenarios keyed by tenantId
export const activeScenarios = new Map<
  string,
  { scenario: DeterministicScenario; currentStep: number }
>();

export function activateScenario(tenantId: string, scenario: DeterministicScenario) {
  activeScenarios.set(tenantId, { scenario, currentStep: 0 });
}

export function deactivateScenario(tenantId: string) {
  activeScenarios.delete(tenantId);
}

export class DeterministicLanguageModel implements ProviderModel {
  public readonly specificationVersion = "v4" as const;
  public readonly provider = "deterministic-provider";
  public readonly modelId = "deterministic-model";
  public readonly supportedUrls = {};

  constructor(private readonly tenantId: string) {}

  async doGenerate(): Promise<never> {
    throw new Error("The deterministic model only supports streaming");
  }

  async doStream(options: StreamOptions): Promise<StreamResult> {
    const active = activeScenarios.get(this.tenantId);
    if (!active) {
      throw new Error(`No active deterministic scenario found for tenant ${this.tenantId}`);
    }

    const { scenario, currentStep } = active;

    const stream = new ReadableStream<StreamPart>({
      async start(controller) {
        controller.enqueue({ type: "stream-start", warnings: [] });
        const step = scenario.steps[currentStep];

        if (!step) {
          await new Promise((r) => setTimeout(r, 500));
          controller.enqueue({
            type: "finish",
            finishReason: { unified: "stop", raw: "stop" },
            usage,
          });
          controller.close();
          return;
        }

        if (step.assistantText) {
          const id = `txt_${Math.random().toString(36).substring(2, 9)}`;
          await new Promise((r) => setTimeout(r, 500));
          controller.enqueue({ type: "text-start", id });
          await new Promise((r) => setTimeout(r, 500));
          controller.enqueue({
            type: "text-delta",
            id,
            delta: step.assistantText,
          });
          controller.enqueue({ type: "text-end", id });
        }

        // Dynamic variable substitution
        let latestConfirmationId: string | undefined;
        for (let i = options.prompt.length - 1; i >= 0; i--) {
          const msg = options.prompt[i];
          if (msg.role === "tool") {
            for (const contentPart of msg.content) {
              if (
                contentPart.type === "tool-result" &&
                contentPart.toolName === "prepare_cash_day_confirmation"
              ) {
                const result = contentPart.output;
                if (
                  result.type === "json" &&
                  result.value &&
                  typeof result.value === "object" &&
                  "id" in result.value &&
                  typeof result.value.id === "string"
                ) {
                  latestConfirmationId = result.value.id;
                }
                break;
              }
            }
          }
          if (latestConfirmationId) {
            break;
          }
        }

        if (step.toolCalls && step.toolCalls.length > 0) {
          for (const call of step.toolCalls) {
            let stringifiedArgs = JSON.stringify(call.args);
            if (latestConfirmationId) {
              stringifiedArgs = stringifiedArgs.replace(
                /\$\$LAST_CONFIRMATION_ID\$\$/g,
                latestConfirmationId
              );
              stringifiedArgs = stringifiedArgs.replace(
                /\$\$LAST_IDEMPOTENCY_KEY\$\$/g,
                `idemp-${latestConfirmationId}`
              );
            }
            await new Promise((r) => setTimeout(r, 500));
            controller.enqueue({
              type: "tool-call",
              toolCallId: `call_${Math.random().toString(36).substring(2, 9)}`,
              toolName: call.name,
              input: stringifiedArgs,
            });
          }
        }

        active.currentStep++;
        await new Promise((r) => setTimeout(r, 500));
        const reason = step.toolCalls?.length ? "tool-calls" : "stop";
        controller.enqueue({
          type: "finish",
          finishReason: { unified: reason, raw: reason },
          usage,
        });
        controller.close();
      },
    });

    return { stream };
  }
}
