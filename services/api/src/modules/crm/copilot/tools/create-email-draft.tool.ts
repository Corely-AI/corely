import { createHash } from "node:crypto";
import { Inject, Injectable } from "@nestjs/common";
import {
  TRANSACTIONAL_IDEMPOTENCY_PORT,
  ValidationError,
  type TransactionalIdempotencyPort,
} from "@corely/kernel";
import { z } from "zod";
import { CreateActivityUseCase } from "../../application/use-cases/create-activity/create-activity.usecase";
import { DomainToolPort, ToolKind } from "../../../ai-copilot/application/ports/domain-tool.port";

const InputSchema = z.object({
  dealId: z.string().optional().describe("ID of the deal to link context"),
  partyId: z.string().optional().describe("ID of the contact person"),
  subject: z.string().describe("Subject line of the email"),
  body: z.string().describe("Body content of the email (HTML or text)"),
  recipientEmail: z.string().email().optional().describe("Recipient email address if known"),
});

@Injectable()
export class CreateEmailDraftTool implements DomainToolPort {
  name = "crm_create_email_draft";
  description = "Creates a draft email activity in the CRM for later review/sending.";
  inputSchema = InputSchema;
  kind: ToolKind = "server";
  appId = "crm";
  requiredPermissions = ["crm.activities.manage", "crm.deals.read", "party.customers.read"];
  needsApproval = false; // Drafting is safe, sending requires approval

  constructor(
    private readonly createActivity: CreateActivityUseCase,
    @Inject(TRANSACTIONAL_IDEMPOTENCY_PORT)
    private readonly commands: TransactionalIdempotencyPort
  ) {}

  execute = async (params: {
    tenantId: string;
    workspaceId?: string;
    userId: string;
    input: unknown;
    toolCallId?: string;
    runId?: string;
  }) => {
    const input = InputSchema.parse(params.input);

    if (!params.toolCallId) {
      throw new ValidationError("CRM draft creation requires a tool call ID");
    }
    const key = JSON.stringify([
      this.name,
      params.tenantId,
      params.workspaceId,
      params.userId,
      params.runId,
      params.toolCallId,
    ]);
    const fingerprint = createHash("sha256").update(JSON.stringify(input)).digest("hex");
    return this.commands.runTransactional(
      key,
      async (transaction) => {
        const result = await this.createActivity.execute(
          {
            type: "COMMUNICATION",
            channelKey: "email",
            direction: "OUTBOUND",
            communicationStatus: "DRAFT",
            subject: input.subject,
            body: input.body,
            dealId: input.dealId,
            partyId: input.partyId,
            to: input.recipientEmail ? [input.recipientEmail] : undefined,
            metadata: {
              recipientEmail: input.recipientEmail,
            },
            // other fields optional
          },
          {
            tenantId: params.tenantId,
            workspaceId: params.workspaceId,
            userId: params.userId,
            transaction,
          }
        );

        if ("error" in result) {
          throw result.error;
        }

        return {
          activityId: result.value.activity!.id,
          message: "Draft created successfully",
        };
      },
      fingerprint
    );
  };
}
