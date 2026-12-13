import {
  BadRequestException,
  ConflictException,
  HttpException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { createHash } from "node:crypto";
import { ShiftsIdempotencyKeyPattern, type ShiftsPermission } from "@corely/contracts";
import type { TransactionContext, UseCaseContext } from "@corely/kernel";
import { ShiftsRuleViolation } from "../domain/shifts-rule-violation";
import { ShiftsAccessService, type ShiftsAuthorization } from "./shifts-access.service";
import {
  SHIFTS_REPOSITORY,
  type ShiftsRepositoryPort,
  type ShiftsResultReference,
} from "./ports/shifts-repository.port";

/** Maps deterministic domain rule failures to HTTP semantics. */
export function toHttpError(error: unknown): unknown {
  if (!(error instanceof ShiftsRuleViolation)) {
    return error;
  }
  const body = { message: error.message, code: `Shifts:${error.code}` };
  if (error.kind === "not-found") {
    return new NotFoundException(body);
  }
  return error.kind === "conflict" ? new ConflictException(body) : new BadRequestException(body);
}

export async function mapRuleViolations<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    throw toHttpError(error);
  }
}

export function staleVersion(): HttpException {
  return new ConflictException({
    message: "The roster changed. Reload it before trying again.",
    code: "Shifts:STALE_VERSION",
  });
}

export interface ShiftsCommand<T> {
  ctx: UseCaseContext;
  permissions: readonly ShiftsPermission[];
  idempotencyKey: string | undefined;
  /** JSON-serializable command identity: name, target ids and the parsed input. */
  fingerprint: unknown;
  run: (
    auth: ShiftsAuthorization,
    tx: TransactionContext
  ) => Promise<{ result: T; reference: ShiftsResultReference }>;
  replay: (
    auth: ShiftsAuthorization,
    reference: ShiftsResultReference,
    tx: TransactionContext
  ) => Promise<T>;
}

/**
 * Shared command pipeline: idempotency key validation, authorization before and inside the
 * workspace-serialized transaction, replay detection, rule mapping and replay recording.
 * State, audit, outbox and replay rows commit or roll back together.
 */
@Injectable()
export class ShiftsCommandRunner {
  constructor(
    @Inject(SHIFTS_REPOSITORY) private readonly repo: ShiftsRepositoryPort,
    private readonly access: ShiftsAccessService
  ) {}

  async execute<T>(command: ShiftsCommand<T>): Promise<T> {
    const key = command.idempotencyKey;
    if (!key || !ShiftsIdempotencyKeyPattern.test(key)) {
      throw new BadRequestException("A valid Idempotency-Key is required");
    }
    const initial = await this.access.authorize(command.ctx, command.permissions);
    const fingerprint = digest(command.fingerprint);
    const commandKey = digest([initial.userId, key]);
    return mapRuleViolations(() =>
      this.repo.transaction(initial.scope, async (tx) => {
        const auth = await this.access.authorize(command.ctx, command.permissions, tx);
        const replay = await this.repo.getReplay(auth.scope, commandKey, tx);
        if (replay) {
          if (replay.fingerprint !== fingerprint) {
            throw new ConflictException({
              message: "The idempotency key was already used for another command",
              code: "Shifts:IDEMPOTENCY_KEY_REUSED",
            });
          }
          return command.replay(auth, replay.reference, tx);
        }
        const { result, reference } = await command.run(auth, tx);
        await this.repo.saveReplay(auth.scope, commandKey, { fingerprint, reference }, tx);
        return result;
      })
    );
  }
}

function digest(value: unknown) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}
