import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  type HttpException,
} from "@nestjs/common";
import { createHash } from "node:crypto";
import { InitiativesIdempotencyKeyPattern } from "@corely/contracts";
import type { TransactionContext, UseCaseContext } from "@corely/kernel";
import { InitiativesRuleViolation } from "../domain/initiatives-rule-violation";
import {
  InitiativesAccessService,
  type InitiativesAuthorization,
} from "./initiatives-access.service";
import {
  INITIATIVES_REPOSITORY,
  type InitiativesRepositoryPort,
} from "./ports/initiatives-repository.port";

/** Maps deterministic domain rule failures to HTTP semantics. */
function toHttpError(error: unknown): unknown {
  if (!(error instanceof InitiativesRuleViolation)) {
    return error;
  }
  const body = { message: error.message, code: `Initiatives:${error.code}` };
  return error.kind === "conflict" ? new ConflictException(body) : new BadRequestException(body);
}

export function staleVersion(): HttpException {
  return new ConflictException({
    message: "This initiative changed. Reload it before trying again.",
    code: "Initiatives:STALE_VERSION",
  });
}

export interface InitiativesCommand<T> {
  ctx: UseCaseContext;
  idempotencyKey: string | undefined;
  /** JSON-serializable command identity: name, target ids and the parsed input. */
  fingerprint: unknown;
  /** Returns the id of the affected initiative. */
  run: (auth: InitiativesAuthorization, tx: TransactionContext) => Promise<string>;
  /** Reads the response, both after the command ran and for a retry. */
  result: (
    auth: InitiativesAuthorization,
    initiativeId: string,
    tx: TransactionContext
  ) => Promise<T>;
}

/**
 * Shared command pipeline: idempotency key validation, authorization before and inside the
 * workspace-serialized transaction, replay detection, rule mapping and replay recording.
 * State, history, audit and replay rows commit or roll back together.
 */
@Injectable()
export class InitiativesCommandRunner {
  constructor(
    @Inject(INITIATIVES_REPOSITORY) private readonly repo: InitiativesRepositoryPort,
    private readonly access: InitiativesAccessService
  ) {}

  async execute<T>(command: InitiativesCommand<T>): Promise<T> {
    const key = command.idempotencyKey;
    if (!key || !InitiativesIdempotencyKeyPattern.test(key)) {
      throw new BadRequestException("A valid Idempotency-Key is required");
    }
    const initial = await this.access.authorize(command.ctx, "manage");
    const fingerprint = digest(command.fingerprint);
    const commandKey = digest([initial.userId, key]);
    try {
      return await this.repo.transaction(initial.scope, async (tx) => {
        const auth = await this.access.authorize(command.ctx, "manage", tx);
        const replay = await this.repo.getReplay(auth.scope, commandKey, tx);
        if (replay && replay.fingerprint !== fingerprint) {
          throw new ConflictException({
            message: "The idempotency key was already used for another command",
            code: "Initiatives:IDEMPOTENCY_KEY_REUSED",
          });
        }
        if (replay) {
          return command.result(auth, replay.initiativeId, tx);
        }
        const initiativeId = await command.run(auth, tx);
        await this.repo.saveReplay(auth.scope, commandKey, { fingerprint, initiativeId }, tx);
        return command.result(auth, initiativeId, tx);
      });
    } catch (error) {
      throw toHttpError(error);
    }
  }
}

function digest(value: unknown) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}
