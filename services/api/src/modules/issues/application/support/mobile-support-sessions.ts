import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { BadRequestException, Inject, Injectable, UnauthorizedException } from "@nestjs/common";
import { EnvService } from "@corely/config";
import {
  MobileSupportAccountBindingSchema,
  MobileSupportExternalSessionSchema,
  MobileSupportIntegrationIdSchema,
  MobileSupportIssueSessionSchema,
  MobileSupportSessionSchema,
} from "@corely/contracts";
import { EXT_KV_PORT, type ExtKvPort } from "@corely/data";
import {
  AUDIT_PORT,
  UNIT_OF_WORK,
  type AuditPort,
  type TransactionContext,
  type UnitOfWorkPort,
} from "@corely/kernel";
import { z } from "zod";
import { CLOCK_PORT_TOKEN, type ClockPort } from "../../../../shared/ports/clock.port";
import {
  CUSTOMER_CHANNEL_LOCK,
  type CustomerChannelLock,
  type CustomerChannelPrincipal,
} from "./customer-channel-conversations";
import { supportId } from "./support-projection";

const maximumLifetimeMs = 15 * 60_000;
const hashSchema = z.string().regex(/^[0-9a-f]{64}$/);
const registrationSchema = z
  .object({
    id: MobileSupportIntegrationIdSchema,
    tenantId: z.string().min(1).max(160),
    workspaceId: z.string().min(1).max(160),
    keyHash: hashSchema,
  })
  .strict();
const recordSchema = z
  .object({
    subjectId: hashSchema,
    secretHash: hashSchema.nullable(),
    accountBinding: MobileSupportAccountBindingSchema.nullable(),
    expiresAt: z.number(),
  })
  .strict();
type Registration = z.infer<typeof registrationSchema>;
type SessionRecord = z.infer<typeof recordSchema>;

const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const equalHash = (a: string, b: string) =>
  timingSafeEqual(Buffer.from(a, "hex"), Buffer.from(b, "hex"));

@Injectable()
export class MobileSupportSessions {
  private readonly registration?: Registration;

  constructor(
    env: EnvService,
    @Inject(EXT_KV_PORT) private readonly store: ExtKvPort,
    @Inject(CUSTOMER_CHANNEL_LOCK) private readonly lock: CustomerChannelLock,
    @Inject(UNIT_OF_WORK) private readonly uow: UnitOfWorkPort,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort,
    @Inject(CLOCK_PORT_TOKEN) private readonly clock: ClockPort
  ) {
    const config = env.getValue("SUPPORT_MOBILE_INTEGRATION_REGISTRATION");
    if (config) {
      try {
        this.registration = registrationSchema.parse(JSON.parse(config));
      } catch {
        throw new Error("Invalid mobile support integration registration");
      }
    }
  }

  async issue(id: string, credential: string, input: unknown) {
    const registration = this.integration(id, credential);
    const parsed = MobileSupportIssueSessionSchema.safeParse(input);
    if (!parsed.success) throw new BadRequestException("Check the signed-in mobile session");
    const { subject, sessionId, signedInUntil } = parsed.data;
    const subjectId = this.subject(registration, subject);
    const key = this.sessionId(registration, sessionId);
    return this.withSessionLock(registration, key, async (tx) => {
      const current = await this.get(registration, key, tx);
      if (current && (!current.secretHash || current.subjectId !== subjectId)) {
        throw new UnauthorizedException("Mobile session is unavailable");
      }
      const now = this.clock.now().getTime();
      const expiresAt = Math.min(now + maximumLifetimeMs, Date.parse(signedInUntil));
      if (expiresAt <= now) throw new UnauthorizedException("The product session expired");
      const secret = randomBytes(32).toString("base64url");
      const accountBinding = await this.accountBinding(registration, subjectId, tx);
      await this.save(
        registration,
        key,
        { subjectId, secretHash: hash(secret), accountBinding, expiresAt },
        tx
      );
      await this.record(registration, key, "issued", tx);
      return MobileSupportSessionSchema.parse({
        accessToken: key + "." + secret,
        expiresAt: new Date(expiresAt).toISOString(),
        accountBinding,
      });
    });
  }

  async revoke(id: string, credential: string, input: unknown) {
    const registration = this.integration(id, credential);
    const parsed = MobileSupportExternalSessionSchema.safeParse(input);
    if (!parsed.success) throw new BadRequestException("Check the mobile session");
    const key = this.sessionId(registration, parsed.data.sessionId);
    const subjectId = this.subject(registration, parsed.data.subject);
    await this.withSessionLock(registration, key, async (tx) => {
      const current = await this.get(registration, key, tx);
      if (current && current.subjectId !== subjectId) {
        throw new UnauthorizedException("Mobile session is unavailable");
      }
      if (current?.secretHash === null) return;
      await this.save(
        registration,
        key,
        {
          subjectId,
          secretHash: null,
          accountBinding: current?.accountBinding ?? null,
          expiresAt: current?.expiresAt ?? this.clock.now().getTime(),
        },
        tx
      );
      await this.record(registration, key, "revoked", tx);
    });
  }

  async logout(id: string, token: string, accountBinding: string) {
    const registration = this.getRegistration(id);
    const { key, secret } = this.tokenParts(token);
    await this.withSessionLock(registration, key, async (tx) => {
      const current = await this.requireSession(registration, key, secret, accountBinding, tx);
      await this.save(registration, key, { ...current, secretHash: null }, tx);
      await this.record(registration, key, "revoked", tx);
    });
  }

  async principal(
    id: string,
    token: string,
    accountBinding: string
  ): Promise<CustomerChannelPrincipal> {
    const registration = this.getRegistration(id);
    const { key, secret } = this.tokenParts(token);
    const current = await this.requireSession(registration, key, secret, accountBinding);
    return {
      tenantId: registration.tenantId,
      workspaceId: registration.workspaceId,
      channel: "MOBILE",
      subjectId: current.subjectId,
    };
  }

  private getRegistration(id: string) {
    if (this.registration?.id !== id)
      throw new UnauthorizedException("Mobile support is unavailable");
    return this.registration;
  }

  private integration(id: string, credential: string) {
    const registration = this.getRegistration(id);
    if (
      !/^[A-Za-z0-9_-]{43}$/.test(credential) ||
      !equalHash(hash(credential), registration.keyHash)
    ) {
      throw new UnauthorizedException("Mobile integration credential required");
    }
    return registration;
  }

  private tokenParts(token: string) {
    const match = /^([0-9a-f]{64})\.([A-Za-z0-9_-]{43})$/.exec(token);
    if (!match) throw new UnauthorizedException("Mobile support session required");
    return { key: match[1], secret: match[2] };
  }

  private async requireSession(
    registration: Registration,
    key: string,
    secret: string,
    accountBinding: string,
    tx?: TransactionContext
  ) {
    const record = await this.get(registration, key, tx);
    if (
      !record?.secretHash ||
      record.accountBinding !== accountBinding ||
      record.expiresAt <= this.clock.now().getTime() ||
      !equalHash(hash(secret), record.secretHash)
    ) {
      throw new UnauthorizedException("Mobile support session expired");
    }
    return record;
  }

  private async get(registration: Registration, key: string, tx?: TransactionContext) {
    const entry = await this.store.get(this.key(registration, key), tx);
    return entry ? recordSchema.parse(entry.value) : null;
  }

  private save(
    registration: Registration,
    key: string,
    value: SessionRecord,
    tx: TransactionContext
  ) {
    return this.store.set({ ...this.key(registration, key), value }, tx);
  }

  private key(registration: Registration, key: string) {
    const { tenantId, workspaceId, id, keyHash } = registration;
    return {
      tenantId,
      moduleId: "issues",
      scope: `workspace:${workspaceId}:mobile-sessions:${id}:${keyHash}`,
      key,
    };
  }

  private async accountBinding(
    registration: Registration,
    subjectId: string,
    tx: TransactionContext
  ) {
    const { tenantId, workspaceId, id } = registration;
    await this.lock.lock([tenantId, workspaceId, "mobile-support-account", subjectId], tx);
    const key = {
      tenantId,
      moduleId: "issues",
      scope: `workspace:${workspaceId}:mobile-accounts:${id}`,
      key: subjectId,
    };
    const entry = await this.store.get(key, tx);
    if (entry) return MobileSupportAccountBindingSchema.parse(entry.value);
    const accountBinding = randomBytes(32).toString("base64url");
    await this.store.set({ ...key, value: accountBinding }, tx);
    return accountBinding;
  }

  private subject(registration: Registration, subject: string) {
    return supportId([
      "mobile-support-subject",
      registration.tenantId,
      registration.workspaceId,
      registration.id,
      subject,
    ]);
  }

  private sessionId(registration: Registration, sessionId: string) {
    return supportId([
      "mobile-support-session",
      registration.tenantId,
      registration.workspaceId,
      registration.id,
      sessionId,
    ]);
  }

  private withSessionLock<T>(
    registration: Registration,
    key: string,
    work: (tx: TransactionContext) => Promise<T>
  ) {
    return this.uow.withinTransaction(async (tx) => {
      await this.lock.lock(
        [registration.tenantId, registration.workspaceId, "mobile-support", key],
        tx
      );
      return work(tx);
    });
  }

  private record(
    registration: Registration,
    key: string,
    action: "issued" | "revoked",
    tx: TransactionContext
  ) {
    return this.audit.log(
      {
        tenantId: registration.tenantId,
        userId: "system",
        action: `helpdesk.mobile-session.${action}`,
        entityType: "MobileSupportSession",
        entityId: key,
        metadata: { workspaceId: registration.workspaceId, integrationId: registration.id },
      },
      tx
    );
  }
}
