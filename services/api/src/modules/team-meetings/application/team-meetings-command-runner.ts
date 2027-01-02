import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { createHash } from "node:crypto";
import { TeamMeetingsIdempotencyKeyPattern } from "@corely/contracts";
import type { TransactionContext, UseCaseContext } from "@corely/kernel";
import { TeamMeetingsRuleViolation } from "../domain/team-meetings-rule-violation";
import {
  TeamMeetingsAccessService,
  type TeamMeetingsAuthorization,
} from "./team-meetings-access.service";
import {
  TEAM_MEETINGS_REPOSITORY,
  type TeamMeetingsRepositoryPort,
  type TeamMeetingsResultReference,
} from "./ports/team-meetings-repository.port";

/** Maps deterministic domain rule failures to HTTP semantics. */
export function toHttpError(error: unknown): unknown {
  if (!(error instanceof TeamMeetingsRuleViolation)) {
    return error;
  }
  const body = { message: error.message, code: `TeamMeetings:${error.code}` };
  switch (error.kind) {
    case "not-found":
      return new NotFoundException(body);
    case "conflict":
      return new ConflictException(body);
    case "forbidden":
      return new ForbiddenException(body);
    default:
      return new BadRequestException(body);
  }
}

export function staleVersion(): HttpException {
  return new ConflictException({
    message: "This meeting changed. Reload it before trying again.",
    code: "TeamMeetings:STALE_VERSION",
  });
}

export interface TeamMeetingsCommand<T> {
  ctx: UseCaseContext;
  idempotencyKey: string | undefined;
  /** JSON-serializable command identity: name, target ids and the parsed input. */
  fingerprint: unknown;
  /**
   * Reads other apps before the transaction starts. Their read paths take connections of their
   * own, and a command that waits for one while it holds the workspace lock can stall every
   * other writer. It must not fail the command: a retry has to reach its recorded result.
   */
  prepare?: () => Promise<void>;
  run: (
    auth: TeamMeetingsAuthorization,
    tx: TransactionContext
  ) => Promise<{ result: T; reference: TeamMeetingsResultReference }>;
  replay: (
    auth: TeamMeetingsAuthorization,
    reference: TeamMeetingsResultReference,
    tx: TransactionContext
  ) => Promise<T>;
}

/**
 * Shared command pipeline: idempotency key validation, authorization before and inside the
 * workspace-serialized transaction, replay detection, rule mapping and replay recording.
 * State, audit and replay rows commit or roll back together.
 */
@Injectable()
export class TeamMeetingsCommandRunner {
  constructor(
    @Inject(TEAM_MEETINGS_REPOSITORY) private readonly repo: TeamMeetingsRepositoryPort,
    private readonly access: TeamMeetingsAccessService
  ) {}

  async execute<T>(command: TeamMeetingsCommand<T>): Promise<T> {
    const key = command.idempotencyKey;
    if (!key || !TeamMeetingsIdempotencyKeyPattern.test(key)) {
      throw new BadRequestException("A valid Idempotency-Key is required");
    }
    const initial = await this.access.authorize(command.ctx);
    const fingerprint = digest(command.fingerprint);
    const commandKey = digest([initial.actor.userId, key]);
    await command.prepare?.();
    try {
      return await this.repo.transaction(initial.scope, async (tx) => {
        const auth = await this.access.authorize(command.ctx, tx);
        const replay = await this.repo.getReplay(auth.scope, commandKey, tx);
        if (replay) {
          if (replay.fingerprint !== fingerprint) {
            throw new ConflictException({
              message: "The idempotency key was already used for another command",
              code: "TeamMeetings:IDEMPOTENCY_KEY_REUSED",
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
