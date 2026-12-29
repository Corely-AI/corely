import { SheetDigestSchema, SheetSourceSchema } from "@corely/contracts";
import { z } from "zod";
import {
  REGISTER_REQUESTED,
  GoogleSheetsRegisterService,
} from "../../../../integrations/application/google-sheets-register.service";
import type { EventHandler } from "./event-handler.interface";

const schema = z.object({
  workspaceId: z.string().min(1),
  source: SheetSourceSchema,
  id: SheetDigestSchema,
});
export function sheetRegisterHandler(register: GoogleSheetsRegisterService): EventHandler {
  return {
    eventType: REGISTER_REQUESTED,
    async handle(event) {
      const payload = schema.safeParse(event.payload);
      if (!payload.success)
        throw Object.assign(new Error("Invalid Sheets register job"), { permanent: true });
      const { workspaceId, source, id } = payload.data;
      await register.deliver({ tenantId: event.tenantId, workspaceId }, source, id);
    },
  };
}
