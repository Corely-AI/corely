import { expect, type Browser, type BrowserContext, type Route } from "@playwright/test";
import type {
  CorelyLocale,
  DecideExpenseClaim,
  ExpenseClaim,
  ExpenseClaimAllocationOption,
  ExpenseClaimDraft,
  ExpenseClaimDuplicates,
  ExpenseClaimEvent,
  ExpenseClaimException,
  ExpenseClaimExport,
  ExpenseClaimReading,
  ExpenseClaimReimbursement,
  ExpenseClaimReviewSettings,
  ExpenseClaimStatus,
  ExpenseClaimSummary,
  SpendSafetyReview,
} from "@corely/contracts";
import {
  bookkeepingView,
  createExport,
  exportsList,
  exportStateOf,
  payment,
  wasApproved,
} from "./claims-bookkeeping-mock";
import { legacyInvoiceTransport } from "../invoice-links/legacy-invoice-fixture";

// Synthetic, stateful stand-in for the claims API. No real person, receipt or account is used.
export type Role = "employee" | "reviewer" | "admin" | "bookkeeper";
const users: Record<Role, { userId: string; name: string }> = {
  employee: { userId: "user-ada", name: "Ada Synthetic" },
  reviewer: { userId: "user-rita", name: "Rita Reviewer" },
  admin: { userId: "user-omar", name: "Omar Admin" },
  bookkeeper: { userId: "user-bea", name: "Bea Books" },
};
export type StoredClaim = ExpenseClaim & {
  owner: string;
  workingDraft: ExpenseClaimDraft;
  payments: ExpenseClaimReimbursement[];
};
const START = Date.parse("2026-12-10T09:00:00.000Z");

export class ClaimsApiState {
  claims: StoredClaim[] = [];
  allocations: ExpenseClaimAllocationOption[] = [];
  settings: ExpenseClaimReviewSettings = {
    version: 1,
    reviewerUserId: users.reviewer.userId,
    alternateReviewerUserId: null,
    thresholds: [],
    limits: [],
    unavailableReviewerIds: [],
  };
  batches: ExpenseClaimExport[] = [];
  /** Null means that AI is switched off. */
  reading: Omit<ExpenseClaimReading, "receiptId" | "readAt"> | null = null;
  duplicates = new Map<string, ExpenseClaimDuplicates["items"]>();
  failures = new Map<string, number>();
  readonly failuresAfterCommit = new Map<string, number>();
  /** Pause list responses to review the first load. */
  hold: Promise<void> | null = null;
  commandKeys: string[] = [];
  private replays = new Map<string, unknown>();
  private ticks = 0;

  now() {
    return new Date(START + this.ticks++ * 60_000).toISOString();
  }

  draft(patch: Partial<ExpenseClaimDraft> = {}): ExpenseClaimDraft {
    return {
      merchant: "Synthetic Rail",
      expenseDate: "2026-12-08",
      amountCents: 8950,
      currency: "EUR",
      category: "travel",
      purpose: "Train to the synthetic customer workshop",
      allocation: [],
      paidPersonally: true,
      missingReceiptReason: null,
      overLimitReason: null,
      ...patch,
    };
  }

  create(draft: ExpenseClaimDraft, role: Role = "employee"): StoredClaim {
    const at = this.now();
    const claim: StoredClaim = {
      id: `00000000-0000-4000-8000-${String(this.claims.length + 1).padStart(12, "0")}`,
      owner: users[role].userId,
      status: "DRAFT",
      version: 1,
      isOwn: true,
      employeeName: users[role].name,
      createdAt: at,
      updatedAt: at,
      draft,
      workingDraft: draft,
      receipts: [],
      submissions: [],
      history: [],
      reviewer: null,
      bookkeeping: null,
      payments: [],
      actions: {
        canEdit: true,
        canSubmit: true,
        canRecall: false,
        canWithdraw: true,
        canDecide: false,
        canReimburse: false,
        canVoidReimbursement: false,
        canReopen: false,
      },
    };
    this.claims.unshift(claim);
    return claim;
  }

  attach(claim: StoredClaim, name = "ticket.pdf", mediaType = "application/pdf") {
    claim.receipts = [
      ...claim.receipts,
      {
        id: `10000000-0000-4000-8000-${String(claim.version).padStart(12, "0")}`,
        name,
        mediaType,
        size: 48_200,
        sha256: "a".repeat(64),
        addedAt: this.now(),
      },
    ];
    claim.version += 1;
  }

  submit(claim: StoredClaim) {
    const { merchant, expenseDate, amountCents, currency, category, purpose, allocation } =
      claim.workingDraft;
    if (!expenseDate || !amountCents || !category) {
      throw new Error("The synthetic claim is incomplete");
    }
    const { missingReceiptReason, overLimitReason } = claim.workingDraft;
    const limit = this.settings.limits.find((item) => item.currency === currency);
    const exceptions: ExpenseClaimException[] = [
      ...(!claim.receipts.length && missingReceiptReason
        ? [{ code: "MISSING_RECEIPT" as const, reason: missingReceiptReason, limitCents: null }]
        : []),
      ...(limit && amountCents > limit.amountCents && overLimitReason
        ? [
            {
              code: "OVER_LIMIT" as const,
              reason: overLimitReason,
              limitCents: limit.amountCents,
            },
          ]
        : []),
    ];
    const at = this.now();
    claim.version += 1;
    claim.status = "SUBMITTED";
    claim.updatedAt = at;
    claim.submissions = [
      ...claim.submissions,
      {
        number: claim.submissions.length + 1,
        version: claim.version,
        submittedAt: at,
        facts: {
          merchant,
          expenseDate,
          amountCents,
          currency,
          category,
          purpose,
          mealDetails: claim.workingDraft.mealDetails,
          allocation,
          missingReceiptReason: claim.receipts.length
            ? null
            : claim.workingDraft.missingReceiptReason,
        },
        allocationLabels: allocation.flatMap(({ typeId, valueIds }) => {
          const option = this.allocations.find((item) => item.typeId === typeId);
          return option
            ? [
                {
                  type: option.name,
                  values: option.values
                    .filter(({ id }) => valueIds.includes(id))
                    .map(({ name }) => name),
                },
              ]
            : [];
        }),
        receipts: claim.receipts,
        exceptions,
      },
    ];
    this.record(claim, "SUBMIT", at);
  }

  decide(claim: StoredClaim, { decision, note, acceptedExceptions }: DecideExpenseClaim) {
    claim.version += 1;
    claim.status = ({ APPROVE: "APPROVED", RETURN: "RETURNED", REJECT: "REJECTED" } as const)[
      decision
    ];
    this.record(claim, decision, this.now(), {
      note,
      actorName: users.reviewer.name,
      acceptedExceptions,
    });
  }

  record(
    claim: StoredClaim,
    action: ExpenseClaimEvent["action"],
    at = this.now(),
    details: Partial<ExpenseClaimEvent> = {}
  ) {
    claim.history = [
      ...claim.history,
      {
        action,
        version: claim.version,
        at,
        note: null,
        actorName: null,
        acceptedExceptions: [],
        ...details,
      },
    ];
  }

  view(claim: StoredClaim, role: Role): ExpenseClaim {
    const { owner, workingDraft, payments, ...stored } = claim;
    const isOwn = owner === users[role].userId;
    const bookkept = role === "bookkeeper" && !isOwn && wasApproved(claim);
    const bookkeeping =
      bookkept || (isOwn && wasApproved(claim))
        ? bookkeepingView(claim, this.batches, bookkept)
        : null;
    const editable = isOwn && (claim.status === "DRAFT" || claim.status === "RETURNED");
    return structuredClone({
      ...stored,
      submissions:
        isOwn || role === "reviewer"
          ? claim.submissions
          : claim.submissions.map((submission) => {
              const facts = { ...submission.facts };
              delete facts.mealDetails;
              return { ...submission, facts };
            }),
      isOwn,
      draft: isOwn ? workingDraft : null,
      reviewer:
        claim.status === "SUBMITTED"
          ? {
              name: users.reviewer.name,
              available: !this.settings.unavailableReviewerIds.includes(users.reviewer.userId),
            }
          : null,
      bookkeeping,
      receipts: isOwn ? claim.receipts : (claim.submissions.at(-1)?.receipts ?? []),
      actions: {
        canEdit: editable,
        canSubmit: editable,
        canRecall: isOwn && claim.status === "SUBMITTED",
        canWithdraw: editable,
        canDecide: role === "reviewer" && !isOwn && claim.status === "SUBMITTED",
        canReimburse:
          bookkept && claim.status === "APPROVED" && (bookkeeping?.outstandingCents ?? 0) > 0,
        canVoidReimbursement: bookkept,
        canReopen: bookkept && claim.status === "APPROVED",
      },
    });
  }

  summary(claim: StoredClaim, role: Role): ExpenseClaimSummary {
    const facts = claim.status === "SUBMITTED" ? claim.submissions.at(-1)?.facts : undefined;
    const { merchant, expenseDate, amountCents, currency } = facts ?? claim.workingDraft;
    return {
      id: claim.id,
      status: claim.status,
      employeeName: claim.employeeName,
      merchant,
      expenseDate,
      amountCents,
      currency,
      submittedAt: claim.submissions.at(-1)?.submittedAt ?? null,
      updatedAt: claim.updatedAt,
      reimbursementState: this.view(claim, role).bookkeeping?.reimbursementState ?? null,
      exportState: role === "bookkeeper" ? exportStateOf(claim, this.batches) : null,
    };
  }

  replay(key: string, work: () => unknown) {
    this.commandKeys.push(key);
    const result = this.replays.get(key) ?? work();
    this.replays.set(key, result);
    return result;
  }

  hasReplay(key: string) {
    return this.replays.has(key);
  }
}

async function handle(route: Route, state: ClaimsApiState, role: Role) {
  const sent = route.request();
  const url = new URL(sent.url());
  const path = url.pathname.replace(/^\/api\/expense-claims/, "");
  const method = sent.method();
  const commandPath = `${method} ${path}`;
  const headers = await sent.allHeaders();
  expect(headers["x-workspace-id"]).toBe("workspace-a");
  const failure = state.failures.get(commandPath);
  if (failure) {
    return route.fulfill({ status: failure, json: { message: "Synthetic failure" } });
  }
  if (path === "/options") {
    return route.fulfill({
      json: {
        allocations: state.allocations,
        limits: state.settings.limits,
        receiptReading: state.reading !== null,
        requireMealParticipants: state.settings.requireMealParticipants,
      },
    });
  }
  if (path === "/review-settings") {
    if (method === "PUT") {
      const { version, ...input } = sent.postDataJSON();
      if (version !== state.settings.version) {
        return route.fulfill({ status: 409, json: { message: "stale" } });
      }
      state.settings = { ...input, version: version + 1, unavailableReviewerIds: [] };
    }
    return route.fulfill({ json: state.settings });
  }
  if (path === "" && method === "GET") {
    await state.hold;
    const view = url.searchParams.get("view");
    const review = view === "review";
    const status = url.searchParams.get("status") as ExpenseClaimStatus | null;
    const open = url.searchParams.get("open");
    const items = state.claims.filter((claim) => {
      if (view === "bookkeeping") {
        const { reimbursementState, exportState } = state.summary(claim, role);
        return (
          wasApproved(claim) &&
          (open !== "reimbursement" || reimbursementState !== "PAID") &&
          (open !== "export" || exportState !== "EXPORTED")
        );
      }
      return (
        (claim.owner === users[role].userId) !== review &&
        (!review || !["DRAFT", "WITHDRAWN"].includes(claim.status)) &&
        (!status || claim.status === status)
      );
    });
    return route.fulfill({
      json: {
        items: items.map((claim) => state.summary(claim, role)),
        total: items.length,
        page: 1,
        pageSize: 25,
        access: {
          canSubmit: true,
          canReview: role === "reviewer" || role === "admin",
          canConfigure: role === "admin",
          canBookkeep: role === "bookkeeper",
        },
      },
    });
  }
  if (path.startsWith("/exports")) {
    const [, , batchId, csv] = path.split("/");
    if (method === "POST") {
      const key = headers["x-idempotency-key"];
      const batch = state.replay(key, () => createExport(state, users[role].name));
      return route.fulfill({ status: 201, json: batch });
    }
    const batch = state.batches.find(({ id }) => id === batchId);
    return route.fulfill({
      json: csv
        ? { fileName: `export-${batch?.number}.csv`, csv: "line_number\r\n1\r\n" }
        : (batch ?? exportsList(state)),
    });
  }
  const [, id, command, child, file] = path.split("/");
  const claim = state.claims.find((item) => item.id === id);
  if (path !== "" && !claim) {
    return route.fulfill({ status: 404, json: { message: "Not found" } });
  }
  if (claim && command === "duplicates") {
    return route.fulfill({ json: { items: state.duplicates.get(claim.id) ?? [] } });
  }
  if (claim && command === "spend-safety" && method === "GET") {
    const review: SpendSafetyReview = {
      revision: claim.version.toString(16).padStart(64, "0"),
      status: "CLEAR",
      reasons: [],
      canClear: false,
      clearance: null,
    };
    return route.fulfill({ json: review });
  }
  if (file === "reading") {
    return route.fulfill({ json: { receiptId: child, readAt: state.now(), ...state.reading } });
  }
  if (method === "GET" && claim) {
    return route.fulfill({
      json:
        file === "download"
          ? { url: `${url.origin}/synthetic-receipt/${child}` }
          : state.view(claim, role),
    });
  }
  const key = headers["x-idempotency-key"];
  expect(key).toBeTruthy();
  const body = method === "DELETE" ? {} : sent.postDataJSON();
  const version = body.version ?? Number(url.searchParams.get("version"));
  if (claim && !state.hasReplay(key) && claim.version !== version) {
    return route.fulfill({ status: 409, json: { message: "stale" } });
  }
  const result = state.replay(key, () => {
    if (!claim) {
      return state.view(state.create(body.draft, role), role);
    }
    if (method === "PATCH") {
      claim.workingDraft = body.draft;
      claim.version += 1;
    } else if (command === "receipts" && method === "POST") {
      state.attach(claim, body.name, body.mediaType);
    } else if (command === "receipts") {
      claim.receipts = claim.receipts.filter((receipt) => receipt.id !== child);
      claim.version += 1;
    } else if (command === "submit") {
      state.submit(claim);
    } else if (command === "decision") {
      state.decide(claim, body);
    } else if (command === "reimbursements" && child) {
      claim.version += 1;
      claim.payments = claim.payments.map((paid) =>
        paid.id === child
          ? { ...paid, voided: { at: state.now(), reason: body.reason, byName: users[role].name } }
          : paid
      );
    } else if (command === "reimbursements") {
      claim.version += 1;
      claim.payments = [...claim.payments, payment(claim, body, state.now(), users[role].name)];
    } else if (command === "reopen") {
      claim.version += 1;
      claim.status = "RETURNED";
      state.record(claim, "REOPEN", state.now(), {
        note: body.reason,
        actorName: users[role].name,
      });
    } else {
      claim.version += 1;
      claim.status = command === "recall" ? "DRAFT" : "WITHDRAWN";
      state.record(claim, command === "recall" ? "RECALL" : "WITHDRAW");
    }
    return state.view(claim, role);
  });
  const remainingFailures = state.failuresAfterCommit.get(commandPath) ?? 0;
  if (remainingFailures > 0) {
    state.failuresAfterCommit.set(commandPath, remainingFailures - 1);
    return route.fulfill({ status: 503, json: { message: "Synthetic interrupted response" } });
  }
  return route.fulfill({ status: claim ? 200 : 201, json: result });
}

async function claimsContext(
  context: BrowserContext,
  state: ClaimsApiState,
  role: Role,
  language: string
) {
  await legacyInvoiceTransport(context);
  await context.addInitScript(
    (value) => localStorage.setItem("Corely One ERP-language", value),
    language
  );
  await context.route("**/api/auth/me", (route) =>
    route.fulfill({
      json: {
        userId: users[role].userId,
        name: users[role].name,
        email: `${role}@example.invalid`,
        activeTenantId: "tenant-a",
        activeWorkspaceId: "workspace-a",
        memberships: [
          { tenantId: "tenant-a", tenantName: "Linden", roleId: "member", roleName: "Member" },
        ],
      },
    })
  );
  await context.route("**/api/workspaces/workspace-a/members", (route) =>
    route.fulfill({
      json: {
        members: Object.entries(users).map(([key, { userId, name }]) => ({
          membershipId: `member-${key}`,
          userId,
          name,
          email: `${key}@example.invalid`,
          role: "MEMBER",
          status: "ACTIVE",
        })),
      },
    })
  );
  await context.route(
    (url) => url.pathname.startsWith("/api/expense-claims"),
    (route) => handle(route, state, role)
  );
}

export async function open(
  browser: Browser,
  state: ClaimsApiState,
  role: Role,
  { language = "en", mobile = false }: { language?: CorelyLocale; mobile?: boolean } = {}
) {
  const context = await browser.newContext({
    viewport: mobile ? { width: 390, height: 844 } : { width: 1280, height: 720 },
    reducedMotion: "reduce",
    locale: language === "en" ? "en-US" : language,
    timezoneId: "Europe/Berlin",
    acceptDownloads: true,
  });
  await claimsContext(context, state, role, language);
  return context.newPage();
}
