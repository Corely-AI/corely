import { ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import type { UseCaseContext } from "@corely/kernel";
import { OperationalRequestsUseCase } from "../../requests/public";
import type { EquipmentRequestLinksPort } from "../application/ports/equipment-request-links.port";

/** Reads through the Requests public use case, so its own visibility rules apply. */
@Injectable()
export class EquipmentRequestLinksAdapter implements EquipmentRequestLinksPort {
  constructor(private readonly requests: OperationalRequestsUseCase) {}

  async isLinkable(requestId: string, ctx: UseCaseContext): Promise<boolean> {
    try {
      return (await this.requests.detail(requestId, ctx)).kind === "EQUIPMENT";
    } catch (error) {
      if (error instanceof ForbiddenException || error instanceof NotFoundException) {
        return false;
      }
      throw error;
    }
  }
}
