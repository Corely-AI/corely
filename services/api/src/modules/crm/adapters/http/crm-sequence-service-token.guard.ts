import { EnvService } from "@corely/config";
import { Injectable } from "@nestjs/common";
import { CrmServiceTokenGuard } from "./crm-service-token.guard";
@Injectable()
export class CrmSequenceServiceTokenGuard extends CrmServiceTokenGuard {
  constructor(env: EnvService) {
    super(env);
  }
}
