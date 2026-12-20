import { BadRequestException, Injectable } from "@nestjs/common";
import type { CliGrantScope } from "@corely/contracts";
import type { TransactionContext } from "@corely/kernel";
import type { ZodType } from "zod";
import { zodToJsonSchema } from "zod-to-json-schema";

export type CliAgentActor = CliGrantScope & { userId: string; agentId: string };

type Authorization = (actor: CliAgentActor, tx: TransactionContext) => Promise<void>;

/** Explicit operations contributed by the owning modules. */
@Injectable()
export class CliAgentOperations {
  private readonly operations = new Map<
    string,
    {
      capability: { id: string; description: string; inputSchema: Record<string, unknown> };
      authorize: Authorization;
      execute: (input: unknown, actor: CliAgentActor, tx: TransactionContext) => Promise<unknown>;
    }
  >();

  register<T>(definition: {
    id: string;
    description: string;
    input: ZodType<T>;
    authorize: Authorization;
    execute: (input: T, actor: CliAgentActor, tx: TransactionContext) => Promise<unknown>;
  }) {
    if (this.operations.has(definition.id) || definition.id === "workspace.describe") {
      throw new Error(`CLI agent operation already registered: ${definition.id}`);
    }
    this.operations.set(definition.id, {
      capability: {
        id: definition.id,
        description: definition.description,
        inputSchema: zodToJsonSchema(definition.input, { $refStrategy: "none" }),
      },
      authorize: definition.authorize,
      execute: (input, actor, tx) => {
        const parsed = definition.input.safeParse(input);
        if (!parsed.success) {
          throw new BadRequestException(`Invalid ${definition.id} input`);
        }
        return definition.execute(parsed.data, actor, tx);
      },
    });
  }

  get(id: string) {
    return this.operations.get(id);
  }
}
