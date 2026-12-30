import { ExpiredFinanceInboxCursor } from "../../../shared/finance-inbox/finance-inbox-source";
import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
} from "@nestjs/common";
import {
  CurrencyCodeSchema,
  FinanceInboxSourceSchema,
  SurfaceIdSchema,
  utcInstantSchema,
  type FinanceInboxItem,
  type FinanceRegisterRecord,
  type ListFinanceRegisterInput,
  type ListFinanceRegisterOutput,
  type FinanceInboxSource,
  type ListFinanceInboxInput,
  type ListFinanceInboxOutput,
} from "@corely/contracts";
import { TimeService, type UseCaseContext } from "@corely/kernel";
import { z } from "zod";
import { GetWorkspacePermissionsUseCase } from "../../identity/public";
import { AuthorizeWorkspaceUseCase } from "../../workspaces/public";
import { WorkspaceExperienceResolverService } from "../../platform/public/workspace-experience";
import {
  CLAIM_FINANCE_INBOX_READER,
  EXPENSE_FINANCE_INBOX_READER,
  RECEIPT_FINANCE_INBOX_READER,
  type ClaimFinanceInboxReader,
  type ExpenseFinanceInboxReader,
  type ReceiptFinanceInboxReader,
} from "../../expenses/public/finance-inbox-readers";
import {
  PURCHASING_FINANCE_INBOX_READER,
  type PurchasingFinanceInboxReader,
} from "../../purchasing/public/finance-inbox-reader";
import {
  computeEffectivePermissionSet,
  hasPermission,
} from "../../../shared/permissions/effective-permissions";
import type {
  FinanceInboxCandidate,
  FinanceInboxPosition,
  FinanceInboxSourcePage,
} from "../../../shared/finance-inbox/finance-inbox-source";

type ReadSource = (page: FinanceInboxSourcePage) => Promise<FinanceInboxCandidate[]>;
type OpenSource = () => Promise<ReadSource | null>;
const sources = FinanceInboxSourceSchema.options;
const batchSize = 25;
const maxBatchesPerSource = 4;
type SourceQueue = {
  source: FinanceInboxSource;
  status: ListFinanceInboxOutput["sources"][FinanceInboxSource];
  read?: ReadSource;
  queue: FinanceInboxCandidate[];
  more: boolean;
  batches: number;
};

const cursorSchema = z.object({
  scope: z.tuple([z.string(), z.string(), z.string()]),
  filters: z.string(),
  snapshotAt: utcInstantSchema,
  after: z.record(
    FinanceInboxSourceSchema,
    z
      .object({ id: z.string().min(1), createdAt: utcInstantSchema })
      .transform(({ id, createdAt }): FinanceInboxPosition => ({ id, createdAt }))
  ),
});

function readCursor(value: string) {
  try {
    return cursorSchema.parse(JSON.parse(Buffer.from(value, "base64url").toString("utf8")));
  } catch {
    throw new BadRequestException("Invalid finance inbox cursor");
  }
}

function matches(
  item: FinanceInboxItem | FinanceRegisterRecord,
  query: ListFinanceInboxInput,
  date: string | null = item.date
) {
  return (
    (!query.recordId || item.id === query.recordId) &&
    (!query.action || item.nextAction === query.action) &&
    (!query.fromDate || (date !== null && date >= query.fromDate)) &&
    (!query.toDate || (date !== null && date <= query.toDate)) &&
    (!query.q ||
      [
        item.label,
        item.counterparty,
        ...("register" in item
          ? [
              item.register.reference,
              item.register.invoiceNumber,
              item.register.category,
              item.register.description,
            ]
          : []),
      ].some((value) => value?.toLowerCase().includes(query.q?.toLowerCase() ?? "")))
  );
}

@Injectable()
export class ListFinanceInbox {
  private readonly logger = new Logger(ListFinanceInbox.name);

  constructor(
    @Inject(GetWorkspacePermissionsUseCase)
    private readonly permissions: Pick<GetWorkspacePermissionsUseCase, "execute">,
    @Inject(AuthorizeWorkspaceUseCase)
    private readonly workspaceAccess: Pick<AuthorizeWorkspaceUseCase, "execute">,
    @Inject(WorkspaceExperienceResolverService)
    private readonly experience: {
      resolve(input: Parameters<WorkspaceExperienceResolverService["resolve"]>[0]): Promise<{
        entitlement: Pick<
          Awaited<ReturnType<WorkspaceExperienceResolverService["resolve"]>>["entitlement"],
          "isAppEnabled"
        >;
        capabilities: Pick<
          Awaited<ReturnType<WorkspaceExperienceResolverService["resolve"]>>["capabilities"],
          "purchasing.purchaseOrders"
        >;
      }>;
    },
    @Inject(TimeService)
    private readonly time: Pick<TimeService, "nowUtc" | "instantToTenantLocalDate">,
    @Inject(PURCHASING_FINANCE_INBOX_READER)
    private readonly purchasing: PurchasingFinanceInboxReader,
    @Inject(EXPENSE_FINANCE_INBOX_READER) private readonly expenses: ExpenseFinanceInboxReader,
    @Inject(RECEIPT_FINANCE_INBOX_READER) private readonly receipts: ReceiptFinanceInboxReader,
    @Inject(CLAIM_FINANCE_INBOX_READER) private readonly claims: ClaimFinanceInboxReader
  ) {}

  async execute(
    query: ListFinanceInboxInput,
    ctx: UseCaseContext
  ): Promise<ListFinanceInboxOutput> {
    const { inboxItems, sources, nextCursor } = await this.collect(query, ctx);
    return { items: inboxItems, sources, nextCursor };
  }

  async register(
    query: ListFinanceRegisterInput,
    ctx: UseCaseContext
  ): Promise<ListFinanceRegisterOutput> {
    const { records, sources, nextCursor } = await this.collect(query, ctx, query);
    const totals = new Map<string, { scale: number; amount: bigint; outstanding: bigint }>();
    for (const record of records) {
      if (
        !record.currency ||
        record.amountMinor === null ||
        record.source === "RECEIPT_DRAFT" ||
        ["VOID", "REJECTED", "WITHDRAWN"].includes(record.register.ownerStatus)
      ) {
        continue;
      }
      const previous = totals.get(record.currency);
      const scale = Math.max(record.amountScale, previous?.scale ?? 0);
      const currentFactor = 10n ** BigInt(scale - record.amountScale);
      const previousFactor = 10n ** BigInt(scale - (previous?.scale ?? 0));
      totals.set(record.currency, {
        scale,
        amount:
          (previous?.amount ?? 0n) * previousFactor + BigInt(record.amountMinor) * currentFactor,
        outstanding:
          (previous?.outstanding ?? 0n) * previousFactor +
          BigInt(record.register.outstandingMinor ?? 0) * currentFactor,
      });
    }
    return {
      items: records,
      sources,
      nextCursor,
      pageTotals: [...totals].map(([currency, total]) => ({
        currency,
        scale: total.scale,
        amountMinor: total.amount.toString(),
        outstandingMinor: total.outstanding.toString(),
      })),
    };
  }

  private async collect(
    query: ListFinanceInboxInput,
    ctx: UseCaseContext,
    register?: ListFinanceRegisterInput
  ) {
    const { tenantId, workspaceId, userId, tenantAdminRoleId } = ctx;
    if (!tenantId || !workspaceId || !userId) {
      throw new ForbiddenException("Select an authorized workspace");
    }
    const actor = { tenantId, workspaceId, userId, tenantAdminRoleId };
    const ownership = await this.workspaceAccess.execute(actor);
    const { permissions } = await this.permissions.execute(ctx);
    const grants = computeEffectivePermissionSet([
      ...(permissions.allowAll ? [{ key: "*", effect: "ALLOW" as const }] : []),
      ...permissions.allowed.map((key) => ({ key, effect: "ALLOW" as const })),
      ...permissions.denied.map((key) => ({ key, effect: "DENY" as const })),
    ]);
    const experience = await this.experience.resolve({
      ...actor,
      surfaceId: SurfaceIdSchema.catch("platform").parse(ctx.surfaceId),
    });
    const expensesEnabled = experience.entitlement.isAppEnabled("expenses");
    const canReadExpenses = expensesEnabled && hasPermission(grants, "expenses.read");
    const canReadBills =
      experience.entitlement.isAppEnabled("purchasing") &&
      experience.capabilities["purchasing.purchaseOrders"] &&
      hasPermission(grants, "purchasing.read");
    const openers: Record<FinanceInboxSource, OpenSource | null> = {
      VENDOR_BILL: canReadBills
        ? async () => {
            return async (page) =>
              this.purchasing.listFinanceInboxBills(
                tenantId,
                workspaceId,
                await this.time.instantToTenantLocalDate(tenantId, page.snapshotAt),
                page,
                hasPermission(grants, "purchasing.write")
              );
          }
        : null,
      RECEIPT_DRAFT: canReadExpenses
        ? async () => (page) =>
            this.receipts.listFinanceInboxReceipts(
              { ...actor, canReview: Boolean(ownership.canManage) },
              page
            )
        : null,
      EXPENSE: canReadExpenses
        ? async () => (page) => this.expenses.listFinanceInboxExpenses(workspaceId, page)
        : null,
      CLAIM:
        expensesEnabled && experience.entitlement.isAppEnabled("people")
          ? () => this.claims.openFinanceInboxClaims(ctx)
          : null,
    };
    const scope = [tenantId, workspaceId, userId] as const;
    const filters = JSON.stringify([
      query.source,
      query.action,
      query.fromDate,
      query.toDate,
      query.q,
      ...(register
        ? [
            "REGISTER",
            register.order,
            register.status,
            register.reviewStatus,
            register.dateField,
            register.recordId,
            ...(register.overdueOnly ? ["OVERDUE"] : []),
          ]
        : []),
    ]);
    const cursor = query.cursor ? readCursor(query.cursor) : undefined;
    if (
      cursor &&
      (cursor.scope.some((id, index) => id !== scope[index]) || cursor.filters !== filters)
    ) {
      throw new BadRequestException(
        "Restart finance inbox pagination in this workspace with these filters"
      );
    }
    const snapshotAt = cursor ? new Date(cursor.snapshotAt) : this.time.nowUtc();
    const positions = { ...cursor?.after };
    const direction = register?.order === "OLDEST" ? "asc" : "desc";
    const ownerOptions: Pick<FinanceInboxSourcePage, "recordId" | "register"> = {
      ...(query.recordId ? { recordId: query.recordId } : {}),
      ...(register ? { register: { order: direction } } : {}),
    };
    const available = await Promise.all(
      sources.map(async (source): Promise<SourceQueue> => {
        const entry: SourceQueue = {
          source,
          status: "UNAVAILABLE",
          queue: [],
          batches: 0,
          more: false,
        };
        try {
          const read = await openers[source]?.();
          if (read) {
            entry.status = "AVAILABLE";
            entry.read = read;
            if (!query.source || query.source === source) {
              await this.fill(entry, snapshotAt, positions[source], ownerOptions);
            }
          }
        } catch (error) {
          this.markFailed(entry, error);
        }
        return entry;
      })
    );
    if (available.every(({ status }) => status === "UNAVAILABLE")) {
      throw new ForbiddenException("No finance inbox sources are available to this role");
    }

    // Each queue stays in database order, including ties below JavaScript Date precision.
    // Once an unseen row could precede queued rows, continue from the scan positions on
    // the next request. Carry examined positions even for rows discarded by the filters.
    const inboxItems: FinanceInboxItem[] = [];
    const records: FinanceRegisterRecord[] = [];
    const count = () => inboxItems.length + records.length;
    while (count() < query.pageSize) {
      const next = available.reduce<SourceQueue | undefined>((latest, entry) => {
        const row = entry.queue[0];
        if (!row) {
          return latest;
        }
        if (!latest) {
          return entry;
        }
        const compared = row.position.createdAt.localeCompare(latest.queue[0].position.createdAt);
        return (direction === "asc" ? compared < 0 : compared > 0) ? entry : latest;
      }, undefined);
      const row = next?.queue.shift();
      if (!next || !row) {
        break;
      }
      positions[next.source] = row.position;
      if (register && row.record && this.registerMatches(row.record, register)) {
        const currency = CurrencyCodeSchema.nullable().safeParse(row.record.currency);
        records.push({ ...row.record, currency: currency.success ? currency.data : null });
      }
      if (!register && row.item && matches(row.item, query)) {
        const currency = CurrencyCodeSchema.nullable().safeParse(row.item.currency);
        inboxItems.push({ ...row.item, currency: currency.success ? currency.data : null });
      }
      if (!next.queue.length && next.more) {
        if (count() === query.pageSize || next.batches === maxBatchesPerSource) {
          break;
        }
        try {
          await this.fill(next, snapshotAt, row.position, ownerOptions);
        } catch (error) {
          this.markFailed(next, error);
        }
      }
    }
    const hasMore = available.some(({ queue, more }) => queue.length > 0 || more);
    const hasError = available.some(
      ({ source, status }) => status === "FAILED" && (!query.source || query.source === source)
    );
    return {
      inboxItems,
      records,
      sources: Object.fromEntries(
        available.map(({ source, status }) => [source, status])
      ) as ListFinanceInboxOutput["sources"],
      nextCursor:
        hasMore && !hasError
          ? Buffer.from(
              JSON.stringify({
                scope,
                filters,
                snapshotAt: snapshotAt.toISOString(),
                after: positions,
              })
            ).toString("base64url")
          : null,
    };
  }

  private registerMatches(row: FinanceRegisterRecord, query: ListFinanceRegisterInput) {
    if (query.overdueOnly && !row.overdue) {
      return false;
    }
    if (query.recordId && query.recordId !== row.id) {
      return false;
    }
    if (query.reviewStatus && query.reviewStatus !== row.reviewStatus) {
      return false;
    }
    const date =
      query.dateField === "DUE"
        ? row.register.dueDate
        : query.dateField === "DOCUMENT"
          ? row.register.invoiceDate
          : row.register.receivedAt.slice(0, 10);
    if (!matches(row, query, date)) {
      return false;
    }
    switch (query.status) {
      case "OPEN":
        return row.paymentStatus === "OUTSTANDING" || row.paymentStatus === "PARTIAL";
      case "SETTLED":
        return row.paymentStatus === "SETTLED";
      case "EXCEPTION":
        return row.paymentStatus === "EXCEPTION";
      case "NOT_DUE":
        return row.paymentStatus === "NOT_DUE";
      default:
        return true;
    }
  }

  private async fill(
    source: SourceQueue,
    snapshotAt: Date,
    after: FinanceInboxPosition | undefined,
    selectors: Pick<FinanceInboxSourcePage, "recordId" | "register">
  ) {
    if (!source.read) {
      return;
    }
    source.batches++;
    const candidates = await source.read({
      snapshotAt,
      after,
      take: batchSize + 1,
      ...selectors,
    });
    source.queue = candidates.slice(0, batchSize);
    if (after && source.queue.some(({ position }) => position.id === after.id)) {
      throw new Error("Finance inbox owner did not advance its cursor");
    }
    source.more = candidates.length > batchSize;
  }

  private markFailed(source: SourceQueue, error: unknown) {
    if (error instanceof ExpiredFinanceInboxCursor) {
      throw new BadRequestException(
        "Restart finance inbox pagination. A cursor record is no longer available."
      );
    }
    source.status = "FAILED";
    source.queue = [];
    source.more = false;
    this.logger.warn(`Could not read the finance inbox source ${source.source}`);
  }
}
