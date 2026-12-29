import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import type { UpdateWorkspaceInput, UpdateWorkspaceOutput } from "@corely/contracts";
import {
  AUDIT_PORT,
  UNIT_OF_WORK,
  type AuditPort,
  type TransactionContext,
  type UnitOfWorkPort,
} from "@corely/kernel";
import type {
  UpdateLegalEntityInput,
  UpdateWorkspaceInput as WorkspaceRecordUpdates,
  WorkspaceRepositoryPort,
} from "../ports/workspace-repository.port";
import { WORKSPACE_REPOSITORY_PORT } from "../ports/workspace-repository.port";
import type { IdempotencyStoragePort } from "../../../../shared/ports/idempotency-storage.port";
import { IDEMPOTENCY_STORAGE_PORT_TOKEN } from "../../../../shared/ports/idempotency-storage.port";

export interface UpdateWorkspaceCommand extends UpdateWorkspaceInput {
  tenantId: string;
  userId: string;
  workspaceId: string;
  idempotencyKey?: string;
}

@Injectable()
export class UpdateWorkspaceUseCase {
  constructor(
    @Inject(WORKSPACE_REPOSITORY_PORT)
    private readonly workspaceRepo: WorkspaceRepositoryPort,
    @Inject(IDEMPOTENCY_STORAGE_PORT_TOKEN)
    private readonly idempotency: IdempotencyStoragePort &
      Required<Pick<IdempotencyStoragePort, "lock">>,
    @Inject(UNIT_OF_WORK) private readonly uow: UnitOfWorkPort,
    @Inject(AUDIT_PORT) private readonly audit: AuditPort
  ) {}

  async execute(command: UpdateWorkspaceCommand): Promise<UpdateWorkspaceOutput> {
    // Check user has access
    const hasAccess = await this.workspaceRepo.checkUserHasWorkspaceAccess(
      command.tenantId,
      command.workspaceId,
      command.userId
    );

    if (!hasAccess) {
      throw new ForbiddenException("You do not have access to this workspace");
    }

    const updatesPublication =
      command.publicEnabled !== undefined || command.publicModules !== undefined;
    if (updatesPublication || command.kind !== undefined) {
      const member = await this.workspaceRepo.getMembershipByUserAndWorkspace(
        command.workspaceId,
        command.userId
      );
      if (!member || member.status !== "ACTIVE" || !["OWNER", "ADMIN"].includes(member.role)) {
        throw new ForbiddenException(
          "Only workspace owners/admins may change publication or legal entity type"
        );
      }
    }

    const { idempotencyKey, tenantId, workspaceId, userId } = command;
    const action = `update-workspace:${workspaceId}:${userId}`;
    return this.uow.withinTransaction(async (tx) => {
      if (idempotencyKey) {
        await this.idempotency.lock(action, tenantId, idempotencyKey, tx);
        const cached = await this.idempotency.get(action, tenantId, idempotencyKey, tx);
        if (cached) {
          return cached.body as UpdateWorkspaceOutput;
        }
      }

      const result = await this.updateProfile(command, tx);
      if (idempotencyKey) {
        await this.idempotency.store(
          action,
          tenantId,
          idempotencyKey,
          { statusCode: 200, body: result },
          tx
        );
      }
      return result;
    });
  }

  private async updateProfile(
    command: UpdateWorkspaceCommand,
    tx: TransactionContext
  ): Promise<UpdateWorkspaceOutput> {
    // Get workspace to access legalEntityId
    const existing = await this.workspaceRepo.getWorkspaceByIdWithLegalEntity(
      command.tenantId,
      command.workspaceId,
      tx
    );

    if (!existing) {
      throw new NotFoundException("Workspace not found");
    }

    // Update legal entity fields
    const legalEntityUpdates: UpdateLegalEntityInput = {};
    if (command.kind !== undefined) {
      legalEntityUpdates.kind = command.kind;
    }
    if (command.legalName !== undefined) {
      legalEntityUpdates.legalName = command.legalName;
    }
    if (command.countryCode !== undefined) {
      legalEntityUpdates.countryCode = command.countryCode;
    }
    if (command.currency !== undefined) {
      legalEntityUpdates.currency = command.currency;
    }
    if (command.taxId !== undefined) {
      legalEntityUpdates.taxId = command.taxId;
    }
    if (command.vatId !== undefined) {
      legalEntityUpdates.vatId = command.vatId;
    }
    if (command.phone !== undefined) {
      legalEntityUpdates.phone = command.phone;
    }
    if (command.email !== undefined) {
      legalEntityUpdates.email = command.email;
    }
    if (command.website !== undefined) {
      legalEntityUpdates.website = command.website;
    }
    if (command.address !== undefined) {
      legalEntityUpdates.address = command.address;
    }
    if (command.bankAccount !== undefined) {
      legalEntityUpdates.bankAccount = command.bankAccount;
    }

    // Update workspace fields
    const workspaceUpdates: WorkspaceRecordUpdates = {};
    if (command.name !== undefined) {
      workspaceUpdates.name = command.name;
    }
    if (command.slug !== undefined) {
      const normalizedSlug = slugify(command.slug);
      if (!normalizedSlug) {
        throw new BadRequestException("Invalid workspace slug");
      }
      if (existing.slug !== normalizedSlug) {
        const conflict = await this.workspaceRepo.getWorkspaceBySlug(normalizedSlug, tx);
        if (conflict && conflict.id !== existing.id) {
          throw new ConflictException("Workspace slug already in use");
        }
      }
      workspaceUpdates.slug = normalizedSlug;
    }
    if (command.publicEnabled !== undefined) {
      workspaceUpdates.publicEnabled = command.publicEnabled;
    }
    if (command.verticalId !== undefined) {
      workspaceUpdates.verticalId = command.verticalId;
    }
    if (command.publicModules !== undefined) {
      workspaceUpdates.publicModules = command.publicModules;
    }
    if (command.invoiceSettings !== undefined) {
      workspaceUpdates.invoiceSettings = command.invoiceSettings;
    }

    if (Object.keys(legalEntityUpdates).length > 0) {
      await this.workspaceRepo.updateLegalEntity(
        command.tenantId,
        existing.legalEntityId,
        legalEntityUpdates,
        tx
      );
    }

    if (Object.keys(workspaceUpdates).length > 0) {
      await this.workspaceRepo.updateWorkspace(
        command.tenantId,
        command.workspaceId,
        workspaceUpdates,
        tx
      );
    }

    if (command.kind !== undefined) {
      await this.audit.log(
        {
          tenantId: command.tenantId,
          userId: command.userId,
          action: "workspaces.legal-entity-kind.update",
          entityType: "Workspace",
          entityId: command.workspaceId,
          metadata: { kind: command.kind },
        },
        tx
      );
    }

    const updated = await this.workspaceRepo.getWorkspaceByIdWithLegalEntity(
      command.tenantId,
      command.workspaceId,
      tx
    );
    if (!updated?.legalEntity) {
      throw new NotFoundException("Workspace not found");
    }

    return {
      workspace: {
        id: updated.id,
        legalEntityId: updated.legalEntityId,
        name: updated.name,
        slug: updated.slug,
        verticalId: updated.verticalId,
        publicEnabled: updated.publicEnabled ?? false,
        publicModules: updated.publicModules ?? undefined,
        kind: updated.legalEntity.kind,
        legalName: updated.legalEntity.legalName,
        countryCode: updated.legalEntity.countryCode,
        currency: updated.legalEntity.currency,
        taxId: updated.legalEntity.taxId,
        vatId: updated.legalEntity.vatId,
        phone: updated.legalEntity.phone,
        email: updated.legalEntity.email,
        website: updated.legalEntity.website,
        address: updated.legalEntity.address,
        bankAccount: updated.legalEntity.bankAccount,
        invoiceSettings: updated.invoiceSettings,
        onboardingStatus: updated.onboardingStatus,
        onboardingCompletedAt: updated.onboardingCompletedAt?.toISOString(),
        createdAt: updated.createdAt.toISOString(),
        updatedAt: updated.updatedAt.toISOString(),
      },
    };
  }
}

const slugify = (value: string) =>
  value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\s-]/g, "")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .substring(0, 80);
