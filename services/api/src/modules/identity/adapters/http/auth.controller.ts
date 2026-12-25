import { randomUUID } from "node:crypto";
import type { ContextAwareRequest } from "../../../../shared/request-context";
import {
  Controller,
  HttpCode,
  Post,
  Get,
  Body,
  UseGuards,
  BadRequestException,
  Headers,
  Header,
  Req,
  Inject,
} from "@nestjs/common";
import { ApiTags, ApiBearerAuth } from "@nestjs/swagger";

// Use cases
import { SignUpUseCase } from "../../application/use-cases/sign-up.usecase";
import { SignInUseCase } from "../../application/use-cases/sign-in.usecase";
import { RefreshTokenUseCase } from "../../application/use-cases/refresh-token.usecase";
import { SignOutUseCase } from "../../application/use-cases/sign-out.usecase";
import { SwitchTenantUseCase } from "../../application/use-cases/switch-tenant.usecase";
import { RequestPasswordResetUseCase } from "../../application/use-cases/request-password-reset.usecase";
import { ConfirmPasswordResetUseCase } from "../../application/use-cases/confirm-password-reset.usecase";

// DTOs
import {
  SignUpDto,
  SignInDto,
  RefreshTokenDto,
  SwitchTenantDto,
  SignOutDto,
  SignUpResponseDto,
  SignInResponseDto,
  CurrentUserResponseDto,
  SwitchTenantResponseDto,
  MessageResponseDto,
} from "./auth.dto";

// Guards and decorators
import { AuthGuard } from "./auth.guard";
import { CurrentUserId, CurrentTenantId, CurrentWorkspaceId } from "./current-user.decorator";
import { buildRequestContext } from "../../../../shared/context/request-context";
import type { Request } from "express";
import {
  PasswordResetRequestInputSchema,
  SignupMetricSchema,
  PasswordResetConfirmInputSchema,
  type PasswordResetRequestResponse,
  type PasswordResetConfirmResponse,
} from "@corely/contracts";
import {
  USER_REPOSITORY_TOKEN,
  type UserRepositoryPort,
} from "../../application/ports/user-repository.port";
import {
  MEMBERSHIP_REPOSITORY_TOKEN,
  type MembershipRepositoryPort,
} from "../../application/ports/membership-repository.port";
import {
  TENANT_REPOSITORY_TOKEN,
  type TenantRepositoryPort,
} from "../../application/ports/tenant-repository.port";

/**
 * Auth Controller
 * Public and authenticated endpoints for authentication
 */
@ApiTags("Auth")
@Controller("auth")
export class AuthController {
  constructor(
    @Inject(SignUpUseCase) private readonly signUpUseCase: SignUpUseCase,
    @Inject(SignInUseCase) private readonly signInUseCase: SignInUseCase,
    @Inject(RefreshTokenUseCase) private readonly refreshTokenUseCase: RefreshTokenUseCase,
    @Inject(SignOutUseCase) private readonly signOutUseCase: SignOutUseCase,
    @Inject(SwitchTenantUseCase) private readonly switchTenantUseCase: SwitchTenantUseCase,
    @Inject(RequestPasswordResetUseCase)
    private readonly requestPasswordResetUseCase: RequestPasswordResetUseCase,
    @Inject(ConfirmPasswordResetUseCase)
    private readonly confirmPasswordResetUseCase: ConfirmPasswordResetUseCase,
    @Inject(USER_REPOSITORY_TOKEN) private readonly userRepo: UserRepositoryPort,
    @Inject(MEMBERSHIP_REPOSITORY_TOKEN)
    private readonly membershipRepo: MembershipRepositoryPort,
    @Inject(TENANT_REPOSITORY_TOKEN) private readonly tenantRepo: TenantRepositoryPort
  ) {}

  private metricMinute = -1;
  private metricCount = 0;

  @Post("signup-metrics")
  @HttpCode(204)
  signupMetric(@Body() body: unknown, @Headers("origin") origin?: string): void {
    if (process.env.SIGNUP_METRICS_ENABLED !== "true") {
      return;
    }
    const landing = origin === "https://corely.one" || origin === "https://www.corely.one";
    if (!landing && origin !== "https://app.corely.one") {
      return;
    }
    const minute = Math.floor(Date.now() / 60_000);
    if (minute !== this.metricMinute) {
      this.metricMinute = minute;
      this.metricCount = 0;
    }
    // Bound log volume without collecting client identifiers.
    if (this.metricCount >= 600) {
      return;
    }
    const metric = SignupMetricSchema.safeParse(body);
    if (!metric.success || landing !== (metric.data.surface === "landing")) {
      throw new BadRequestException("Invalid signup metric");
    }
    this.metricCount++;
    // No raw request, headers, account fields or client timestamps in this record.
    process.stdout.write(JSON.stringify({ event: "signup_funnel", ...metric.data }) + "\n");
  }

  /**
   * POST /auth/signup
   * Create new user and tenant
   */
  @Post("signup")
  async signup(
    @Body() input: SignUpDto,
    @Headers("x-idempotency-key") idempotencyKey?: string,
    @Req() req?: Request
  ): Promise<SignUpResponseDto> {
    if (!input.email || !input.password) {
      throw new BadRequestException("Missing required fields");
    }

    const tenantName =
      input.tenantName?.trim() ||
      input.userName?.trim() ||
      input.email.split("@")[0] ||
      "Workspace";

    const result = await this.signUpUseCase.execute({
      ...input,
      tenantName,
      // Without a key, the request is not a retry of any other request.
      idempotencyKey: idempotencyKey?.trim() || input.idempotencyKey?.trim() || randomUUID(),
      context: buildRequestContext({
        requestId: req?.headers["x-request-id"] as string | undefined,
        tenantId: undefined,
        actorUserId: undefined,
      }),
    });

    return {
      userId: result.userId,
      email: result.email,
      tenantId: result.tenantId,
      tenantName: result.tenantName,
      membershipId: result.membershipId,
      accessToken: result.accessToken,
      refreshToken: result.refreshToken,
    };
  }

  /**
   * POST /auth/login
   */
  @Post("login")
  async login(@Body() input: SignInDto): Promise<SignInResponseDto> {
    if (!input.email || !input.password) {
      throw new BadRequestException("Missing required fields");
    }

    const result = await this.signInUseCase.execute({
      ...input,
      idempotencyKey: input.idempotencyKey,
      context: buildRequestContext({
        tenantId: input.tenantId ?? undefined,
        actorUserId: undefined,
      }),
    });

    return {
      userId: result.userId,
      partyId: result.partyId,
      email: result.email,
      tenantId: result.tenantId,
      accessToken: result.accessToken,
      refreshToken: result.refreshToken,
      memberships: result.memberships,
    };
  }

  /**
   * POST /auth/password-reset/request
   */
  @Post("password-reset/request")
  async requestPasswordReset(
    @Body() body: unknown,
    @Req() req?: Request
  ): Promise<PasswordResetRequestResponse> {
    const parsed = PasswordResetRequestInputSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException(parsed.error.message);
    }

    await this.requestPasswordResetUseCase.execute({
      email: parsed.data.email,
      context: buildRequestContext({
        requestId: req?.headers["x-request-id"] as string | undefined,
      }),
    });

    return { ok: true };
  }

  /**
   * POST /auth/password-reset/confirm
   */
  @Post("password-reset/confirm")
  async confirmPasswordReset(
    @Body() body: unknown,
    @Req() req?: Request
  ): Promise<PasswordResetConfirmResponse> {
    const parsed = PasswordResetConfirmInputSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException(parsed.error.message);
    }

    await this.confirmPasswordResetUseCase.execute({
      token: parsed.data.token,
      newPassword: parsed.data.newPassword,
      context: buildRequestContext({
        requestId: req?.headers["x-request-id"] as string | undefined,
      }),
    });

    return { ok: true };
  }

  /**
   * POST /auth/refresh
   */
  @Post("refresh")
  async refresh(
    @Body() input: RefreshTokenDto
  ): Promise<{ accessToken: string; refreshToken: string }> {
    if (!input.refreshToken) {
      throw new BadRequestException("Refresh token is required");
    }

    return this.refreshTokenUseCase.execute(input);
  }

  /**
   * POST /auth/logout
   */
  @Post("logout")
  @UseGuards(AuthGuard)
  @ApiBearerAuth()
  async logout(
    @CurrentUserId() userId: string,
    @CurrentTenantId() tenantId: string | null,
    @Body() input: SignOutDto
  ): Promise<MessageResponseDto> {
    if (!userId || tenantId === undefined) {
      throw new BadRequestException("User or tenant not found");
    }

    await this.signOutUseCase.execute({
      userId,
      tenantId,
      refreshTokenHash: input.refreshToken,
    });

    return { message: "Successfully logged out" };
  }

  /**
   * GET /auth/me
   * Get current user info
   * TODO: Implement with proper repository injection
   */
  @Get("me")
  @Header("Cache-Control", "no-store")
  @UseGuards(AuthGuard)
  @ApiBearerAuth()
  async getMe(
    @Req() request: ContextAwareRequest,
    @CurrentUserId() userId: string,
    @CurrentTenantId() tenantId: string | null,
    @CurrentWorkspaceId() workspaceId: string | null
  ): Promise<CurrentUserResponseDto> {
    if (!userId) {
      throw new BadRequestException("User not found");
    }

    const user = await this.userRepo.findById(userId);
    if (!user) {
      throw new BadRequestException("User not found");
    }

    const memberships = await this.membershipRepo.findByUserId(userId);
    const membershipDtos = await Promise.all(
      memberships.map(async (membership) => {
        const tId = membership.getTenantId();
        if (!tId) {
          return {
            tenantId: null,
            tenantName: "Platform Admin",
            roleId: membership.getRoleId(),
          };
        }
        const tenant = await this.tenantRepo.findById(tId);
        return {
          tenantId: tId,
          tenantName: tenant?.getName() ?? tId,
          roleId: membership.getRoleId(),
        };
      })
    );

    return {
      userId,
      partyId: user.getPartyId(),
      email: user.getEmail().getValue(),
      name: user.getName(),
      activeTenantId: tenantId ?? null,
      activeWorkspaceId: tenantId === null ? undefined : (workspaceId ?? undefined),
      memberships:
        request.user?.tenantAdminRoleId && tenantId
          ? [
              {
                tenantId,
                roleId: request.user.tenantAdminRoleId,
                tenantName: (await this.tenantRepo.findById(tenantId))?.getName() ?? tenantId,
              },
            ]
          : membershipDtos,
    };
  }

  /**
   * POST /auth/switch-tenant
   */
  @Post("switch-tenant")
  @UseGuards(AuthGuard)
  @ApiBearerAuth()
  async switchTenant(
    @Req() req: ContextAwareRequest,
    @CurrentUserId() userId: string,
    @CurrentTenantId() fromTenantId: string | null,
    @Body() input: SwitchTenantDto
  ): Promise<SwitchTenantResponseDto> {
    if (!userId || fromTenantId === undefined || input.tenantId === undefined) {
      throw new BadRequestException("Missing required fields");
    }

    if (req.user?.tenantAdminRoleId) {
      throw new BadRequestException("End the tenant admin session before switching tenants");
    }
    const result = await this.switchTenantUseCase.execute({
      userId,
      fromTenantId,
      toTenantId: input.tenantId,
    });

    return result;
  }
}
