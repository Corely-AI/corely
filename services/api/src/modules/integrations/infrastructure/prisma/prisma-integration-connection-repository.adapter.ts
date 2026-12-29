import { Injectable } from "@nestjs/common";
import { PrismaService, getPrismaClient } from "@corely/data";
import type { TransactionContext } from "@corely/kernel";
import { Prisma } from "@prisma/client";
import type {
  IntegrationAuthMethod,
  IntegrationConnectionStatus,
  IntegrationKind,
} from "@corely/contracts";
import {
  IntegrationConnectionEntity,
  type IntegrationConnectionProps,
} from "../../domain/integration-connection.entity";
import type { IntegrationConnectionRepositoryPort } from "../../application/ports/integration-connection-repository.port";

@Injectable()
export class PrismaIntegrationConnectionRepositoryAdapter implements IntegrationConnectionRepositoryPort {
  constructor(private readonly prisma: PrismaService) {}

  async findResendRecipientTenants(recipients: readonly string[]): Promise<string[]> {
    if (!recipients.length) {
      return [];
    }
    const rows = await this.prisma.$queryRaw<Array<{ tenantId: string }>>`
      SELECT DISTINCT tenant_id AS "tenantId" FROM platform.integration_connections
      WHERE kind='RESEND' AND status='ACTIVE' AND secret_encrypted IS NOT NULL
        AND EXISTS (SELECT 1 FROM unnest(ARRAY[
          lower(trim(config_json->>'fromAddress')), lower(trim(config_json->>'from')),
          lower(trim(config_json->>'replyTo')), lower(trim(config_json->>'reply_to'))
        ]) AS address WHERE address IN (${Prisma.join(recipients)}))
      ORDER BY tenant_id LIMIT 2
    `;
    return rows.map((row) => row.tenantId);
  }
  async create(connection: IntegrationConnectionEntity, tx?: TransactionContext): Promise<void> {
    const row = connection.toObject();
    await getPrismaClient(this.prisma, tx).integrationConnection.create({
      data: {
        id: row.id,
        tenantId: row.tenantId,
        workspaceId: row.workspaceId,
        kind: this.toPrismaKind(row.kind),
        authMethod: this.toPrismaAuthMethod(row.authMethod),
        status: this.toPrismaStatus(row.status),
        displayName: row.displayName,
        configJson: this.toNullableJsonInput(row.config),
        secretEncrypted: row.secretEncrypted,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
      },
    });
  }

  async update(connection: IntegrationConnectionEntity, tx?: TransactionContext): Promise<void> {
    const row = connection.toObject();
    await getPrismaClient(this.prisma, tx).integrationConnection.update({
      where: {
        id: row.id,
      },
      data: {
        status: this.toPrismaStatus(row.status),
        displayName: row.displayName,
        configJson: this.toNullableJsonInput(row.config),
        secretEncrypted: row.secretEncrypted,
        updatedAt: row.updatedAt,
      },
    });
  }

  async updateIfUnchanged(
    connection: IntegrationConnectionEntity,
    expected: IntegrationConnectionProps,
    tx?: TransactionContext
  ): Promise<boolean> {
    const row = connection.toObject();
    const result = await getPrismaClient(this.prisma, tx).integrationConnection.updateMany({
      where: {
        id: row.id,
        tenantId: row.tenantId,
        // Timestamps are read back at millisecond precision; match the whole millisecond.
        updatedAt: {
          gte: expected.updatedAt,
          lt: new Date(expected.updatedAt.getTime() + 1),
        },
        // Two writes can share a millisecond, so the credential state must match too: every
        // refresh, sign-in and disconnect changes the secret, the status or the config.
        status: this.toPrismaStatus(expected.status),
        secretEncrypted: expected.secretEncrypted ?? null,
        configJson: { equals: this.toNullableJsonInput(expected.config) },
      },
      data: {
        status: this.toPrismaStatus(row.status),
        displayName: row.displayName,
        configJson: this.toNullableJsonInput(row.config),
        secretEncrypted: row.secretEncrypted,
        updatedAt: row.updatedAt,
      },
    });
    return result.count === 1;
  }

  async replaceCredentialsIfUnchanged(input: {
    tenantId: string;
    id: string;
    expectedSecretEncrypted: string;
    secretEncrypted?: string;
    status?: IntegrationConnectionStatus;
  }): Promise<boolean> {
    const result = await this.prisma.integrationConnection.updateMany({
      where: {
        tenantId: input.tenantId,
        id: input.id,
        secretEncrypted: input.expectedSecretEncrypted,
      },
      data: {
        ...(input.secretEncrypted !== undefined ? { secretEncrypted: input.secretEncrypted } : {}),
        ...(input.status !== undefined ? { status: this.toPrismaStatus(input.status) } : {}),
        updatedAt: new Date(),
      },
    });
    return result.count === 1;
  }

  async updateWorkspaceStatus(
    tenantId: string,
    workspaceId: string,
    id: string,
    status: IntegrationConnectionStatus,
    tx: TransactionContext
  ) {
    await getPrismaClient(this.prisma, tx).integrationConnection.updateMany({
      where: { tenantId, workspaceId, id, status: { not: this.toPrismaStatus(status) } },
      data: { status: this.toPrismaStatus(status) },
    });
  }

  async findById(
    tenantId: string,
    id: string,
    tx?: TransactionContext
  ): Promise<IntegrationConnectionEntity | null> {
    const row = await getPrismaClient(this.prisma, tx).integrationConnection.findFirst({
      where: {
        id,
        tenantId,
      },
    });

    return row ? this.toDomain(row) : null;
  }

  async list(
    tenantId: string,
    filter: {
      workspaceId?: string;
      kind?: IntegrationKind;
    },
    tx?: TransactionContext
  ): Promise<IntegrationConnectionEntity[]> {
    const rows = await getPrismaClient(this.prisma, tx).integrationConnection.findMany({
      where: {
        tenantId,
        workspaceId: filter.workspaceId,
        kind: filter.kind ? this.toPrismaKind(filter.kind) : undefined,
      },
      orderBy: {
        createdAt: "desc",
      },
    });

    return rows.map((row) => this.toDomain(row));
  }

  async findActiveByKind(
    tenantId: string,
    workspaceId: string,
    kind: IntegrationKind
  ): Promise<IntegrationConnectionEntity | null> {
    const row = await this.prisma.integrationConnection.findFirst({
      where: {
        tenantId,
        workspaceId,
        kind: this.toPrismaKind(kind),
        status: "ACTIVE",
      },
      orderBy: {
        updatedAt: "desc",
      },
    });

    return row ? this.toDomain(row) : null;
  }

  private toDomain(row: {
    id: string;
    tenantId: string;
    workspaceId: string;
    kind: string;
    authMethod: string;
    status: string;
    displayName: string | null;
    configJson: unknown;
    secretEncrypted: string | null;
    createdAt: Date;
    updatedAt: Date;
  }): IntegrationConnectionEntity {
    return new IntegrationConnectionEntity({
      id: row.id,
      tenantId: row.tenantId,
      workspaceId: row.workspaceId,
      kind: this.fromPrismaKind(row.kind),
      authMethod: this.fromPrismaAuthMethod(row.authMethod),
      status: this.fromPrismaStatus(row.status),
      displayName: row.displayName,
      config: this.toConfig(row.configJson),
      secretEncrypted: row.secretEncrypted,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    });
  }

  private toConfig(value: unknown): Record<string, unknown> {
    return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
  }

  private toNullableJsonInput(value: unknown): Prisma.JsonNullValueInput | Prisma.InputJsonValue {
    if (value === null || value === undefined) {
      return Prisma.JsonNull;
    }

    return value as Prisma.InputJsonValue;
  }

  private toPrismaKind(
    kind: IntegrationKind
  ):
    | "SUMUP"
    | "ADYEN"
    | "MICROSOFT_GRAPH_MAIL"
    | "GOOGLE_GMAIL"
    | "RESEND"
    | "CLOCKIFY"
    | "GOOGLE_SHEETS" {
    switch (kind) {
      case "sumup":
        return "SUMUP";
      case "adyen":
        return "ADYEN";
      case "microsoft_graph_mail":
        return "MICROSOFT_GRAPH_MAIL";
      case "google_gmail":
        return "GOOGLE_GMAIL";
      case "resend":
        return "RESEND";
      case "google_sheets":
        return "GOOGLE_SHEETS";
      case "clockify":
        return "CLOCKIFY";
    }
  }

  private fromPrismaKind(value: string): IntegrationKind {
    switch (value) {
      case "SUMUP":
        return "sumup";
      case "ADYEN":
        return "adyen";
      case "MICROSOFT_GRAPH_MAIL":
        return "microsoft_graph_mail";
      case "RESEND":
        return "resend";
      case "GOOGLE_SHEETS":
        return "google_sheets";
      case "CLOCKIFY":
        return "clockify";
      default:
        return "google_gmail";
    }
  }

  private toPrismaAuthMethod(method: IntegrationAuthMethod): "API_KEY" | "OAUTH2" {
    return method === "api_key" ? "API_KEY" : "OAUTH2";
  }

  private fromPrismaAuthMethod(value: string): IntegrationAuthMethod {
    return value === "API_KEY" ? "api_key" : "oauth2";
  }

  private toPrismaStatus(status: IntegrationConnectionStatus): "ACTIVE" | "INVALID" | "DISABLED" {
    if (status === "invalid") {
      return "INVALID";
    }
    if (status === "disabled") {
      return "DISABLED";
    }
    return "ACTIVE";
  }

  private fromPrismaStatus(value: string): IntegrationConnectionStatus {
    if (value === "INVALID") {
      return "invalid";
    }
    if (value === "DISABLED") {
      return "disabled";
    }
    return "active";
  }
}
