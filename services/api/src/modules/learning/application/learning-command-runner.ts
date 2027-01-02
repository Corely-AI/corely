import {
  BadRequestException,
  ConflictException,
  HttpException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { createHash } from "node:crypto";
import { LearningIdempotencyKeyPattern, type LearningPermission } from "@corely/contracts";
import type { TransactionContext, UseCaseContext } from "@corely/kernel";
import { LearningRuleViolation } from "../domain/learning-rule-violation";
import { LearningAccessService, type LearningAuthorization } from "./learning-access.service";
import {
  LEARNING_REPOSITORY,
  type LearningRepositoryPort,
  type LearningResultReference,
} from "./ports/learning-repository.port";

/** Maps deterministic domain rule failures to HTTP semantics. */
export function toHttpError(error: unknown): unknown {
  if (!(error instanceof LearningRuleViolation)) {
    return error;
  }
  const body = { message: error.message, code: `Learning:${error.code}` };
  if (error.kind === "not-found") {
    return new NotFoundException(body);
  }
  return error.kind === "conflict" ? new ConflictException(body) : new BadRequestException(body);
}

export function staleVersion(): HttpException {
  return new ConflictException({
    message: "This training path changed. Reload it before trying again.",
    code: "Learning:STALE_VERSION",
  });
}

export interface LearningCommand<T> {
  ctx: UseCaseContext;
  permissions: readonly LearningPermission[];
  idempotencyKey: string | undefined;
  /** JSON-serializable command identity: name, target ids and the parsed input. */
  fingerprint: unknown;
  run: (
    auth: LearningAuthorization,
    tx: TransactionContext
  ) => Promise<{ result: T; reference: LearningResultReference }>;
  replay: (
    auth: LearningAuthorization,
    reference: LearningResultReference,
    tx: TransactionContext
  ) => Promise<T>;
}

/**
 * Shared command pipeline: idempotency key validation, authorization before and inside the
 * workspace-serialized transaction, replay detection, rule mapping and replay recording.
 * State, audit and replay rows commit or roll back together.
 */
@Injectable()
export class LearningCommandRunner {
  constructor(
    @Inject(LEARNING_REPOSITORY) private readonly repo: LearningRepositoryPort,
    private readonly access: LearningAccessService
  ) {}

  async execute<T>(command: LearningCommand<T>): Promise<T> {
    const key = command.idempotencyKey;
    if (!key || !LearningIdempotencyKeyPattern.test(key)) {
      throw new BadRequestException("A valid Idempotency-Key is required");
    }
    const initial = await this.access.authorize(command.ctx, command.permissions);
    const fingerprint = digest(command.fingerprint);
    const commandKey = digest([initial.userId, key]);
    try {
      return await this.repo.transaction(initial.scope, async (tx) => {
        const auth = await this.access.authorize(command.ctx, command.permissions, tx);
        const replay = await this.repo.getReplay(auth.scope, commandKey, tx);
        if (replay) {
          if (replay.fingerprint !== fingerprint) {
            throw new ConflictException({
              message: "The idempotency key was already used for another command",
              code: "Learning:IDEMPOTENCY_KEY_REUSED",
            });
          }
          return command.replay(auth, replay.reference, tx);
        }
        const { result, reference } = await command.run(auth, tx);
        await this.repo.saveReplay(auth.scope, commandKey, { fingerprint, reference }, tx);
        return result;
      });
    } catch (error) {
      throw toHttpError(error);
    }
  }
}

function digest(value: unknown) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}
