import { Inject, Injectable } from "@nestjs/common";
import type { ListCrmIdentities } from "@corely/contracts";
import { NotFoundError } from "@corely/kernel";
import { PARTY_QUERY_PORT, type PartyQueryPort } from "../../../party/public";

@Injectable()
export class CrmIdentityQueryService {
  constructor(@Inject(PARTY_QUERY_PORT) private readonly parties: PartyQueryPort) {}

  list(tenantId: string, input: ListCrmIdentities) {
    return this.parties.listSalesIdentities(tenantId, input);
  }

  async get(tenantId: string, id: string) {
    const identity = await this.parties.getSalesIdentity(tenantId, id);
    if (!identity) {
      throw new NotFoundError("Identity not found");
    }
    return identity;
  }
}
