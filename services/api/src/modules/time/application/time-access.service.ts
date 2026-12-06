import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { createHash } from "node:crypto";
import type { TransactionContext, UseCaseContext } from "@corely/kernel";
import { GetWorkspacePermissionsUseCase } from "../../identity/public";
import { TenantEntitlementService } from "../../platform/public";
import { StaffOperationsLookup, type OperationalStaff } from "../../people/public";
import { TimeRuleError } from "../domain/time-correction";
import type { TimeScope } from "./ports/time-repository.port";
import { TIME_ZONE_LOOKUP, type TimeZoneLookupPort } from "./ports/time-timezone.port";

export const TIME_PERMISSIONS = {
  selfRead: "time.self.read",
  selfCorrect: "time.self.correct",
  recordsRead: "time.records.read",
  correctionsReview: "time.corrections.review",
  sourcesManage: "time.sources.manage",
} as const;

export interface TimeAuthorization {
  scope: TimeScope;
  userId: string;
  can: (key: string) => boolean;
}

/**
 * Backend authorization shared by every Time use case: workspace membership, the
 * Time and People app entitlements and the specific permission. Menu visibility is not
 * authorization; every command rechecks inside its transaction.
 */
@Injectable()
export class TimeAccessService {
  constructor(
    private readonly permissions: GetWorkspacePermissionsUseCase,
    @Inject(TenantEntitlementService)
    private readonly entitlements: Pick<TenantEntitlementService, "getTenantEntitlement">,
    @Inject(StaffOperationsLookup)
    private readonly staff: Pick<
      StaffOperationsLookup,
      "list" | "get" | "forAccount" | "accountOf"
    >,
    @Inject(TIME_ZONE_LOOKUP) private readonly zones: TimeZoneLookupPort
  ) {}

  async authorize(
    ctx: UseCaseContext,
    required: string[],
    tx?: TransactionContext
  ): Promise<TimeAuthorization> {
    const { tenantId, workspaceId, userId } = ctx;
    if (!tenantId || !workspaceId || !userId) {
      throw new ForbiddenException("Workspace membership required");
    }
    const { permissions } = await this.permissions.execute(ctx, tx);
    const can = (key: string) =>
      !permissions.denied?.includes(key) &&
      Boolean(permissions.allowAll || permissions.allowed?.includes(key));
    if (!required.every(can)) {
      throw new ForbiddenException("Time access denied");
    }
    const entitlement = await this.entitlements.getTenantEntitlement(tenantId, tx);
    if (!entitlement.isAppEnabled("time") || !entitlement.isAppEnabled("people")) {
      throw new ForbiddenException("Time app is disabled");
    }
    return { scope: { tenantId, workspaceId }, userId, can };
  }

  /** The caller's own active staff profile in this workspace. */
  async ownStaff(auth: TimeAuthorization, tx?: TransactionContext): Promise<OperationalStaff> {
    const staff = await this.staff.forAccount(auth.scope, auth.userId, tx);
    if (!staff) {
      throw new NotFoundException("No staff profile is linked to your account");
    }
    return staff;
  }

  /** True when the staff profile is linked to the caller's account, even if it is archived. */
  async isOwnStaff(auth: TimeAuthorization, staffId: string, tx?: TransactionContext) {
    return (await this.staff.accountOf(auth.scope, staffId, tx)) === auth.userId;
  }

  async staffMember(
    scope: TimeScope,
    staffId: string,
    tx?: TransactionContext
  ): Promise<OperationalStaff> {
    const staff = await this.staff.get(scope, staffId, tx);
    if (!staff) {
      throw new NotFoundException("Staff profile not found");
    }
    return staff;
  }

  listStaff(scope: TimeScope, tx?: TransactionContext) {
    return this.staff.list(scope, tx);
  }

  timeZone(scope: TimeScope) {
    return this.zones.timeZone(scope.tenantId, scope.workspaceId);
  }

  /** Request identity: same key + same payload replays; same key + other payload conflicts. */
  commandIdentity(kind: string, input: unknown, key: string | undefined, userId: string) {
    if (!key || !/^[\w-]{1,160}$/.test(key)) {
      throw new BadRequestException("A valid Idempotency-Key is required");
    }
    const hash = (value: unknown) =>
      createHash("sha256").update(JSON.stringify(value)).digest("hex");
    return { commandKey: hash(["time", userId, key]), fingerprint: hash([kind, input]) };
  }
}

/** Map deterministic domain rule errors to HTTP semantics. */
export function toHttpError(error: unknown): unknown {
  if (!(error instanceof TimeRuleError)) {
    return error;
  }
  switch (error.code) {
    case "record_not_found":
      return new NotFoundException("Time record not found");
    case "own_request":
      return new ForbiddenException("You cannot decide your own correction request");
    case "no_change":
      return new BadRequestException("The correction does not change the record");
    default:
      return new ConflictException(`Time correction conflict: ${error.code}`);
  }
}
