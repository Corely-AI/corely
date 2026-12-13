import { BadRequestException, Inject, Injectable } from "@nestjs/common";
import {
  ExpenseClaimAllocationCode,
  type DimensionTypeDto,
  type EntityDimensionAssignment,
  type ExpenseClaimAllocationLabel,
  type ExpenseClaimAllocationOption,
} from "@corely/contracts";
import { DIMENSIONS_READ_PORT, type DimensionsReadPort } from "../../../platform-custom-attributes";

const ENTITY_TYPE = "expense";

/**
 * Claims use the cost dimensions already configured for expenses. Every reference is checked
 * against the active workspace, and the labels are kept with the submission so a later rename
 * does not change what was submitted.
 */
@Injectable()
export class ClaimAllocationService {
  constructor(
    @Inject(DIMENSIONS_READ_PORT)
    private readonly dimensions: Pick<DimensionsReadPort, "listTypes" | "listValues">
  ) {}

  /** Choices for the claim form. Employees do not need access to the settings API for this. */
  async options(workspaceId: string): Promise<ExpenseClaimAllocationOption[]> {
    return Promise.all(
      (await this.activeTypes(workspaceId)).map(async (type) => ({
        typeId: type.id,
        name: type.name,
        required: isRequired(type),
        allowMultiple: type.allowMultiple,
        values: (await this.activeValues(workspaceId, type.id)).map(({ id, name }) => ({
          id,
          name,
        })),
      }))
    );
  }

  async resolve(
    workspaceId: string,
    allocation: EntityDimensionAssignment[],
    complete: boolean
  ): Promise<ExpenseClaimAllocationLabel[]> {
    const chosen = allocation.filter(({ valueIds }) => valueIds.length > 0);
    if (!chosen.length && !complete) {
      return [];
    }
    const types = await this.activeTypes(workspaceId);
    const typeIds = new Set(chosen.map(({ typeId }) => typeId));
    if (typeIds.size !== chosen.length) {
      throw invalid("Choose each allocation once");
    }
    const missing = types.find((type) => isRequired(type) && !typeIds.has(type.id));
    if (complete && missing) {
      throw invalid(`Choose a value for ${missing.name}`);
    }
    const labels: ExpenseClaimAllocationLabel[] = [];
    for (const { typeId, valueIds } of chosen) {
      const type = types.find(({ id }) => id === typeId);
      if (!type || (!type.allowMultiple && valueIds.length > 1)) {
        throw invalid("The allocation is not available in this workspace");
      }
      const values = await this.activeValues(workspaceId, typeId);
      labels.push({
        type: type.name,
        values: valueIds.map((valueId) => {
          const value = values.find(({ id }) => id === valueId);
          if (!value) {
            throw invalid("The allocation is not available in this workspace");
          }
          return value.name;
        }),
      });
    }
    return labels;
  }

  private async activeTypes(workspaceId: string) {
    const types = await this.dimensions.listTypes(workspaceId, ENTITY_TYPE);
    return types.filter(({ isActive }) => isActive);
  }

  private async activeValues(workspaceId: string, typeId: string) {
    const values = await this.dimensions.listValues(workspaceId, typeId);
    return values.filter(({ isActive }) => isActive);
  }
}

const isRequired = ({ requiredFor }: DimensionTypeDto) =>
  requiredFor.some((entityType) => entityType === ENTITY_TYPE);

const invalid = (message: string) =>
  new BadRequestException({ code: ExpenseClaimAllocationCode, message });
