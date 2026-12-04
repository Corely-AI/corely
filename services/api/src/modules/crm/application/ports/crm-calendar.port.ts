import type { CrmMeeting } from "@corely/contracts";
import type { TransactionContext } from "@corely/kernel";
export type CalendarOwner = { tenantId: string; workspaceId: string; userId: string };
export interface CrmCalendarPort {
  lock(owner: CalendarOwner, id: string, tx: TransactionContext): Promise<void>;
  get(owner: CalendarOwner, id: string, tx?: TransactionContext): Promise<CrmMeeting | null>;
  save(owner: CalendarOwner, meeting: CrmMeeting, tx: TransactionContext): Promise<void>;
  list(owner: CalendarOwner, from: string, to: string): Promise<CrmMeeting[]>;
}
export const CRM_CALENDAR_PORT = "crm/calendar";
