import type { SequenceDto, SequenceStepDto } from "@corely/contracts";

type StoredSequence = Omit<SequenceDto, "createdAt" | "updatedAt" | "steps"> & {
  createdAt: Date;
  updatedAt: Date;
  steps: SequenceStepDto[];
};

export class SequenceAggregate {
  constructor(
    public readonly id: string,
    public readonly tenantId: string,
    public readonly steps: SequenceStepDto[],
    public readonly name: string,
    public readonly description?: string | null,
    public readonly ownerUserId?: string | null,
    public readonly createdAt?: Date,
    public readonly updatedAt?: Date
  ) {}

  static from(model: StoredSequence): SequenceAggregate {
    return new SequenceAggregate(
      model.id,
      model.tenantId,
      model.steps.sort((a, b) => a.stepOrder - b.stepOrder),
      model.name,
      model.description,
      model.ownerUserId,
      model.createdAt,
      model.updatedAt
    );
  }

  getStepByOrder(order: number): SequenceStepDto | undefined {
    return this.steps.find((s) => s.stepOrder === order);
  }

  isLastStep(order: number): boolean {
    const lastStep = this.steps[this.steps.length - 1];
    return lastStep ? lastStep.stepOrder === order : true;
  }
}
