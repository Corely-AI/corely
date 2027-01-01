import { copilotPrompts } from "./copilot";
import { coachingPrompts } from "./coaching";
import { inventoryPrompts } from "./inventory";
import { purchasingPrompts } from "./purchasing";
import { crmPrompts } from "./crm";
import { approvalPrompts } from "./approvals";
import { workflowPrompts } from "./workflows";
import { cmsPrompts } from "./cms";
import { websitePrompts } from "./website";
import { invoicePrompts } from "./invoices";
import { restaurantPrompts } from "./restaurant";
import { cashPrompts } from "./cash";
import { expensePrompts } from "./expenses";
import { teamMeetingsPrompts } from "./team-meetings";

export const promptDefinitions = [
  ...copilotPrompts,
  ...coachingPrompts,
  ...inventoryPrompts,
  ...purchasingPrompts,
  ...crmPrompts,
  ...approvalPrompts,
  ...workflowPrompts,
  ...cmsPrompts,
  ...websitePrompts,
  ...invoicePrompts,
  ...restaurantPrompts,
  ...cashPrompts,
  ...expensePrompts,
  ...teamMeetingsPrompts,
];
