import {
  Controller,
  Get,
  Post,
  Patch,
  Body,
  Param,
  Query,
  UseGuards,
  Req,
  HttpException,
  HttpStatus,
} from "@nestjs/common";
import { ApiBody, ApiConflictResponse, ApiOperation } from "@nestjs/swagger";
import { z } from "zod";
import { AccountingApplication } from "../../application/accounting.application";
import { AccountingLedgerQueries } from "../../application/use-cases/accounting-ledger-queries";
import { OpeningBalancesService } from "../../application/services/opening-balances.service";
import { AuthGuard } from "../../../identity/adapters/http/auth.guard";
import { RbacGuard, RequirePermission } from "../../../identity/adapters/http/rbac.guard";
import { AllowSurfaces } from "../../../../shared/surface";
import { accountingPermissions } from "../../accounting.permissions";
import {
  AccountingAccessGuard,
  AccountingPilotScope,
  getAccountingContext,
  getAccountingPilotContext,
  type AccountingRequest,
} from "./accounting-access.guard";
import {
  SetupAccountingInputSchema,
  PreviewOpeningBalancesInputSchema,
  ApproveOpeningBalancesInputSchema,
  CreateLedgerAccountInputSchema,
  UpdateLedgerAccountInputSchema,
  ListLedgerAccountsInputSchema,
  CreateJournalEntryInputSchema,
  UpdateJournalEntryInputSchema,
  PostJournalEntryInputSchema,
  ReverseJournalEntryInputSchema,
  ListJournalEntriesInputSchema,
  GetTrialBalanceInputSchema,
  GetGeneralLedgerInputSchema,
  GetProfitLossInputSchema,
  GetBalanceSheetInputSchema,
  ClosePeriodInputSchema,
  ReopenPeriodInputSchema,
  UpdateAccountingSettingsInputSchema,
} from "@corely/contracts";
import { isOk } from "@corely/kernel";

function accountingCommandBody(body: unknown, req: AccountingRequest) {
  const parsed = body as Record<string, unknown> | undefined;
  return {
    ...parsed,
    idempotencyKey:
      req.get("Idempotency-Key") ?? req.get("X-Idempotency-Key") ?? parsed?.idempotencyKey,
  };
}

const listAccountsHttpQuery = ListLedgerAccountsInputSchema.extend({
  isActive: z.preprocess((value) => {
    if (value === "true" || value === "false") {
      return value === "true";
    }
    return value;
  }, ListLedgerAccountsInputSchema.shape.isActive),
  limit: z.preprocess(
    (value) => (typeof value === "string" && /^\d+$/.test(value) ? Number(value) : value),
    ListLedgerAccountsInputSchema.shape.limit
  ),
});

@Controller("accounting")
@AllowSurfaces("platform")
@UseGuards(AuthGuard, RbacGuard, AccountingAccessGuard)
@RequirePermission(accountingPermissions.read)
export class AccountingController {
  constructor(
    private readonly app: AccountingApplication,
    private readonly openingBalances: OpeningBalancesService,
    private readonly ledgerQueries: AccountingLedgerQueries
  ) {}

  // ===== Setup =====
  @Get("setup/status")
  async getSetupStatus(@Req() req: AccountingRequest) {
    const result = await this.app.getSetupStatus.execute(undefined, getAccountingContext(req));
    if (!isOk(result)) {
      throw new HttpException(result.error.message, HttpStatus.BAD_REQUEST);
    }
    return result.value;
  }

  @Post("setup")
  @AccountingPilotScope("setup")
  @RequirePermission(accountingPermissions.setup)
  async setup(@Body() body: unknown, @Req() req: AccountingRequest) {
    const input = SetupAccountingInputSchema.parse(body);
    const result = await this.app.setupAccounting.execute(input, getAccountingContext(req));
    if (!isOk(result)) {
      throw new HttpException(result.error.message, HttpStatus.BAD_REQUEST);
    }
    return result.value;
  }

  @Post("opening-balances/preview")
  @AccountingPilotScope("active")
  @RequirePermission(accountingPermissions.setup)
  async previewOpeningBalances(@Body() body: unknown, @Req() req: AccountingRequest) {
    return this.openingBalances.preview(
      PreviewOpeningBalancesInputSchema.parse(body),
      getAccountingPilotContext(req)
    );
  }

  @Post("opening-balances/approve")
  @AccountingPilotScope("active")
  @RequirePermission(accountingPermissions.approveOpening)
  async approveOpeningBalances(@Body() body: unknown, @Req() req: AccountingRequest) {
    return this.openingBalances.approve(
      ApproveOpeningBalancesInputSchema.parse(body),
      getAccountingPilotContext(req)
    );
  }

  // ===== Accounts =====
  @Get("accounts")
  async listAccounts(@Query() query: unknown, @Req() req: AccountingRequest) {
    const input = listAccountsHttpQuery.parse(query);
    const result = await this.app.listLedgerAccounts.execute(input, getAccountingContext(req));
    if (!isOk(result)) {
      throw new HttpException(result.error.message, HttpStatus.BAD_REQUEST);
    }
    return result.value;
  }

  @Post("accounts")
  @RequirePermission(accountingPermissions.manage)
  async createAccount(@Body() body: unknown, @Req() req: AccountingRequest) {
    const input = CreateLedgerAccountInputSchema.parse(body);
    const result = await this.app.createLedgerAccount.execute(input, getAccountingContext(req));
    if (!isOk(result)) {
      throw new HttpException(result.error.message, HttpStatus.BAD_REQUEST);
    }
    return result.value;
  }

  @Patch("accounts/:accountId")
  @RequirePermission(accountingPermissions.manage)
  async updateAccount(
    @Param("accountId") accountId: string,
    @Body() body: unknown,
    @Req() req: AccountingRequest
  ) {
    const input = UpdateLedgerAccountInputSchema.parse({
      ...(body as Record<string, unknown>),
      accountId,
    });
    const result = await this.app.updateLedgerAccount.execute(input, getAccountingContext(req));
    if (!isOk(result)) {
      throw new HttpException(result.error.message, HttpStatus.BAD_REQUEST);
    }
    return result.value;
  }

  // ===== Journal Entries =====
  @Get("journal-entries")
  async listEntries(@Query() query: unknown, @Req() req: AccountingRequest) {
    const input = ListJournalEntriesInputSchema.parse(query);
    const result = await this.app.listJournalEntries.execute(input, getAccountingContext(req));
    if (!isOk(result)) {
      throw new HttpException(result.error.message, HttpStatus.BAD_REQUEST);
    }
    return result.value;
  }

  @Get("journal-entries/:entryId")
  async getEntry(@Param("entryId") entryId: string, @Req() req: AccountingRequest) {
    return this.ledgerQueries.getEntry(getAccountingContext(req).tenantId, entryId);
  }

  @Post("journal-entries")
  @RequirePermission(accountingPermissions.manage)
  async createEntry(@Body() body: unknown, @Req() req: AccountingRequest) {
    const input = CreateJournalEntryInputSchema.parse(accountingCommandBody(body, req));
    const result = await this.app.createJournalEntry.execute(input, getAccountingContext(req));
    if (!isOk(result)) {
      throw result.error;
    }
    return result.value;
  }

  @Patch("journal-entries/:entryId")
  @RequirePermission(accountingPermissions.manage)
  async updateEntry(
    @Param("entryId") entryId: string,
    @Body() body: unknown,
    @Req() req: AccountingRequest
  ) {
    const input = UpdateJournalEntryInputSchema.parse({
      ...(body as Record<string, unknown>),
      entryId,
    });
    const result = await this.app.updateJournalEntry.execute(input, getAccountingContext(req));
    if (!isOk(result)) {
      throw new HttpException(result.error.message, HttpStatus.BAD_REQUEST);
    }
    return result.value;
  }

  @Post("journal-entries/:entryId/post")
  @RequirePermission(accountingPermissions.post)
  @ApiOperation({
    summary: "Post a journal entry",
    description:
      "For a Vietnamese pilot draft, fetch GET /accounting/journal-entries/{entryId}, review the draft, and submit its draftRevision as expectedDraftRevision. Legacy ledgers can post without a revision.",
  })
  @ApiBody({
    required: false,
    schema: {
      type: "object",
      properties: {
        expectedDraftRevision: {
          type: "string",
          description: PostJournalEntryInputSchema.shape.expectedDraftRevision.description,
        },
        idempotencyKey: { type: "string" },
      },
    },
  })
  @ApiConflictResponse({
    description:
      "A required draft revision is missing, a submitted revision is stale, or the idempotency key already belongs to a different request. For revision conflicts, fetch and review the current draft.",
  })
  async postEntry(
    @Param("entryId") entryId: string,
    @Body() body: unknown,
    @Req() req: AccountingRequest
  ) {
    const input = PostJournalEntryInputSchema.parse({
      ...accountingCommandBody(body, req),
      entryId,
    });
    const context = getAccountingContext(req);
    const result = await this.app.postJournalEntry.execute(input, {
      ...context,
      metadata: { ...context.metadata, requireJournalPostApproval: true },
    });
    if (!isOk(result)) {
      throw result.error;
    }
    return result.value;
  }

  @Post("journal-entries/:entryId/reverse")
  @RequirePermission(accountingPermissions.post)
  async reverseEntry(
    @Param("entryId") entryId: string,
    @Body() body: unknown,
    @Req() req: AccountingRequest
  ) {
    const input = ReverseJournalEntryInputSchema.parse({
      ...(body as Record<string, unknown>),
      entryId,
    });
    const result = await this.app.reverseJournalEntry.execute(input, getAccountingContext(req));
    if (!isOk(result)) {
      throw new HttpException(result.error.message, HttpStatus.BAD_REQUEST);
    }
    return result.value;
  }

  // ===== Reports =====
  @Get("reports/trial-balance")
  async getTrialBalance(@Query() query: unknown, @Req() req: AccountingRequest) {
    const input = GetTrialBalanceInputSchema.parse(query);
    const result = await this.app.getTrialBalance.execute(input, getAccountingContext(req));
    if (!isOk(result)) {
      throw new HttpException(result.error.message, HttpStatus.BAD_REQUEST);
    }
    return result.value;
  }

  @Get("reports/general-ledger")
  async getGeneralLedger(@Query() query: unknown, @Req() req: AccountingRequest) {
    const input = GetGeneralLedgerInputSchema.parse(query);
    const result = await this.app.getGeneralLedger.execute(input, getAccountingContext(req));
    if (!isOk(result)) {
      throw new HttpException(result.error.message, HttpStatus.BAD_REQUEST);
    }
    return result.value;
  }

  @Get("reports/profit-loss")
  async getProfitLoss(@Query() query: unknown, @Req() req: AccountingRequest) {
    const input = GetProfitLossInputSchema.parse(query);
    const result = await this.app.getProfitLoss.execute(input, getAccountingContext(req));
    if (!isOk(result)) {
      throw new HttpException(result.error.message, HttpStatus.BAD_REQUEST);
    }
    return result.value;
  }

  @Get("reports/balance-sheet")
  async getBalanceSheet(@Query() query: unknown, @Req() req: AccountingRequest) {
    const input = GetBalanceSheetInputSchema.parse(query);
    const result = await this.app.getBalanceSheet.execute(input, getAccountingContext(req));
    if (!isOk(result)) {
      throw new HttpException(result.error.message, HttpStatus.BAD_REQUEST);
    }
    return result.value;
  }

  // ===== Periods & Settings =====
  @Get("periods")
  async listPeriods(@Req() req: AccountingRequest) {
    return this.ledgerQueries.listPeriods(getAccountingContext(req).tenantId);
  }

  @Get("settings")
  async getSettings(@Req() req: AccountingRequest) {
    return this.ledgerQueries.getSettings(getAccountingContext(req).tenantId);
  }

  @Post("periods/:periodId/close")
  @RequirePermission(accountingPermissions.period)
  async closePeriod(
    @Param("periodId") periodId: string,
    @Body() body: unknown,
    @Req() req: AccountingRequest
  ) {
    const input = ClosePeriodInputSchema.parse({
      ...accountingCommandBody(body, req),
      periodId,
    });
    const result = await this.app.closePeriod.execute(input, getAccountingContext(req));
    if (!isOk(result)) {
      throw result.error;
    }
    return result.value;
  }

  @Post("periods/:periodId/reopen")
  @RequirePermission(accountingPermissions.period)
  async reopenPeriod(
    @Param("periodId") periodId: string,
    @Body() body: unknown,
    @Req() req: AccountingRequest
  ) {
    const input = ReopenPeriodInputSchema.parse({
      ...accountingCommandBody(body, req),
      periodId,
    });
    const result = await this.app.reopenPeriod.execute(input, getAccountingContext(req));
    if (!isOk(result)) {
      throw result.error;
    }
    return result.value;
  }

  @Patch("settings")
  @RequirePermission(accountingPermissions.manage)
  async updateSettings(@Body() body: unknown, @Req() req: AccountingRequest) {
    const input = UpdateAccountingSettingsInputSchema.parse(body);
    const result = await this.app.updateSettings.execute(input, getAccountingContext(req));
    if (!isOk(result)) {
      throw result.error;
    }
    return result.value;
  }
}
