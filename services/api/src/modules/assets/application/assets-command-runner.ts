import {
  BadRequestException,
  ConflictException,
  HttpException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { createHash } from "node:crypto";
import { AssetsIdempotencyKeyPattern, type AssetsPermission } from "@corely/contracts";
import type { TransactionContext, UseCaseContext } from "@corely/kernel";
import { AssetsRuleViolation } from "../domain/assets-rule-violation";
import { AssetsAccessService, type AssetsAuthorization } from "./assets-access.service";
import {
  ASSETS_REPOSITORY,
  type AssetsRepositoryPort,
  type AssetsResultReference,
} from "./ports/assets-repository.port";

/** Maps deterministic domain rule failures to HTTP semantics. */
export function toHttpError(error: unknown): unknown {
  if (!(error instanceof AssetsRuleViolation)) {
    return error;
  }
  const body = { message: error.message, code: `Assets:${error.code}` };
  if (error.kind === "not-found") {
    return new NotFoundException(body);
  }
  return error.kind === "conflict" ? new ConflictException(body) : new BadRequestException(body);
}

export function staleVersion(): HttpException {
  return new ConflictException({
    message: "This equipment record changed. Reload it before trying again.",
    code: "Assets:STALE_VERSION",
  });
}

export interface AssetsCommand<T> {
  ctx: UseCaseContext;
  permissions: readonly AssetsPermission[];
  idempotencyKey: string | undefined;
  /** JSON-serializable command identity: name, target ids and the parsed input. */
  fingerprint: unknown;
  run: (
    auth: AssetsAuthorization,
    tx: TransactionContext
  ) => Promise<{ result: T; reference: AssetsResultReference }>;
  replay: (
    auth: AssetsAuthorization,
    reference: AssetsResultReference,
    tx: TransactionContext
  ) => Promise<T>;
}

/**
 * Shared command pipeline: idempotency key validation, authorization before and inside the
 * workspace-serialized transaction, replay detection, rule mapping and replay recording.
 * State, history, audit and replay rows commit or roll back together.
 */
@Injectable()
export class AssetsCommandRunner {
  constructor(
    @Inject(ASSETS_REPOSITORY) private readonly repo: AssetsRepositoryPort,
    private readonly access: AssetsAccessService
  ) {}

  async execute<T>(command: AssetsCommand<T>): Promise<T> {
    const key = command.idempotencyKey;
    if (!key || !AssetsIdempotencyKeyPattern.test(key)) {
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
              code: "Assets:IDEMPOTENCY_KEY_REUSED",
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
