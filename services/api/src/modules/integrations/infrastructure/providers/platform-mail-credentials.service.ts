import { Injectable } from "@nestjs/common";
import { EnvService } from "@corely/config";
import { ForbiddenError, ValidationError } from "@corely/kernel";
import {
  PlatformMailAvailabilitySchema,
  usesPlatformMailCredentials,
  type IntegrationKind,
  type PlatformMailAvailability,
} from "@corely/contracts";

/**
 * Corely's own email configuration (RESEND_API_KEY / RESEND_FROM). Only the Corely operator
 * tenant (CORELY_TENANT_ID) may send CRM mail with it; every other tenant uses its own
 * connections. Checked when a connection is saved and again on every send.
 */
@Injectable()
export class PlatformMailCredentialsService {
  constructor(private readonly env: EnvService) {}

  allows(tenantId: string | null | undefined): boolean {
    const operator = this.env.CORELY_TENANT_ID;
    return (
      !!tenantId &&
      !!operator &&
      tenantId === operator &&
      this.env.EMAIL_PROVIDER === "resend" &&
      !!this.env.RESEND_API_KEY
    );
  }

  availability(tenantId: string | null | undefined): PlatformMailAvailability {
    const available = this.allows(tenantId);
    return PlatformMailAvailabilitySchema.parse({
      available,
      fromAddress: available ? (this.env.RESEND_FROM?.trim() ?? null) || null : null,
    });
  }

  /** Validates a connection that asks for Corely's credentials before it is saved. */
  assertConnection(input: {
    tenantId: string;
    kind: IntegrationKind;
    config: Record<string, unknown>;
    secret?: string | null;
  }) {
    if (!usesPlatformMailCredentials(input.config)) {
      return;
    }
    if (input.kind !== "resend") {
      throw new ValidationError("Only Resend connections can use Corely's email configuration");
    }
    if (input.secret) {
      throw new ValidationError(
        "A connection that uses Corely's email configuration takes no API key"
      );
    }
    this.assertAllowed(input.tenantId);
  }

  apiKey(tenantId: string): string {
    this.assertAllowed(tenantId);
    return this.env.RESEND_API_KEY as string;
  }

  defaultFromAddress(): string | undefined {
    return this.env.RESEND_FROM?.trim() || undefined;
  }

  defaultReplyTo(): string | undefined {
    return this.env.RESEND_REPLY_TO?.trim() || undefined;
  }

  private assertAllowed(tenantId: string) {
    if (!this.allows(tenantId)) {
      throw new ForbiddenError("Only the Corely tenant can send with Corely's email configuration");
    }
  }
}
