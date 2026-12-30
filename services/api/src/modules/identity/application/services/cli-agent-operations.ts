import { HttpException, Injectable } from "@nestjs/common";
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
  type TransactionContext,
} from "@corely/kernel";
import type { ZodType } from "zod";
import { zodToJsonSchema } from "zod-to-json-schema";

export type CliAgentActor = {
  tenantId: string;
  workspaceId: string;
  userId: string;
  agentId: string;
  runId?: string;
};

type Authorization = (actor: CliAgentActor, tx: TransactionContext) => Promise<void>;

/** An actionable failure from a validated and authorized CLI operation. */
export class CliAgentOperationError extends HttpException {}

/** Explicit operations contributed by the owning modules. */
@Injectable()
export class CliAgentOperations {
  private readonly operations = new Map<
    string,
    {
      audience?: "scheduled-support";
      capability: { id: string; description: string; inputSchema: Record<string, unknown> };
      authorize: Authorization;
      execute: (input: unknown, actor: CliAgentActor, tx: TransactionContext) => Promise<unknown>;
    }
  >();

  register<T>(definition: {
    id: string;
    audience?: "scheduled-support";
    description: string;
    input: ZodType<T>;
    authorize: Authorization;
    execute: (input: T, actor: CliAgentActor, tx: TransactionContext) => Promise<unknown>;
  }) {
    if (this.operations.has(definition.id) || definition.id === "workspace.describe") {
      throw new Error(`CLI agent operation already registered: ${definition.id}`);
    }
    this.operations.set(definition.id, {
      audience: definition.audience,
      capability: {
        id: definition.id,
        description: definition.description,
        inputSchema: zodToJsonSchema(definition.input, { $refStrategy: "none" }),
      },
      authorize: definition.authorize,
      execute: async (input, actor, tx) => {
        const parsed = definition.input.safeParse(input);
        if (!parsed.success) {
          throw new CliAgentOperationError(`Invalid ${definition.id} input`, 400);
        }
        try {
          return await definition.execute(parsed.data, actor, tx);
        } catch (error) {
          if (error instanceof HttpException && [400, 403, 404, 409].includes(error.getStatus())) {
            throw new CliAgentOperationError(error.message, error.getStatus());
          }
          if (error instanceof ConflictError) {
            throw new CliAgentOperationError(error.message, 409);
          }
          if (error instanceof ValidationError) {
            throw new CliAgentOperationError(error.message, 400);
          }
          if (error instanceof ForbiddenError || error instanceof NotFoundError) {
            throw new CliAgentOperationError(
              error.message,
              error instanceof ForbiddenError ? 403 : 404
            );
          }
          throw error;
        }
      },
    });
  }

  get(id: string, audience?: "scheduled-support") {
    const operation = this.operations.get(id);
    return operation?.audience === audience ? operation : undefined;
  }
}
