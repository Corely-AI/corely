import { expect, test, type Locator } from "@playwright/test";
import {
  ReconcilePaymentBatchSchema,
  type ListFinanceRegisterOutput,
  type PaymentReconciliationLine,
} from "@corely/contracts";
import { legacyInvoiceTransport } from "../invoice-links/legacy-invoice-fixture";

const batchId = "2ebbd21d-6055-49c7-bebd-ecbd42d1cd7a";
const billId = "synthetic-bill";
const claimId = "synthetic-claim";
const prefix = `/finance/payment-batches/${batchId}/reconciliation`;
const paidOn = "2026-12-10";
const bill: PaymentReconciliationLine = {
  source: { kind: "BILL", id: billId },
  revision: "bill-1",
  documentRef: "INV-001",
  payee: "Example supplier",
  state: "OPEN",
  currency: "EUR",
  scale: 2,
  outstandingMinor: 12500,
  settledMinor: 0,
  canConfirm: true,
  canSchedule: true,
  scheduledOn: null,
  initiatedOn: null,
  failureReason: null,
  evidence: [],
  creditVerification: "UNRECORDED",
};
const claim: PaymentReconciliationLine = {
  ...bill,
  source: { kind: "CLAIM", id: claimId },
  revision: "claim-1",
  documentRef: "CLAIM-001",
  payee: "Example employee",
  currency: "JPY",
  scale: 0,
  outstandingMinor: 3000,
  creditVerification: null,
};

async function outcome(
  item: Locator,
  action: string,
  fields: {
    date?: string;
    reference?: string;
    amount?: string;
    reason?: string;
    evidence?: string;
    method?: string;
    note?: string;
    withFile?: boolean;
    beforeQueue?: () => Promise<unknown>;
  }
) {
  await item.getByRole("button", { name: "Record outcome" }).click();
  await item.getByLabel("Outcome").selectOption(action);
  if (fields.date) {
    await item.getByLabel("Date", { exact: true }).fill(fields.date);
  }
  if (fields.reference) {
    await item.getByLabel("Confirmation reference").fill(fields.reference);
  }
  if (fields.amount) {
    await item.getByLabel(/^Amount/).fill(fields.amount);
    await item.getByLabel("Payment method").selectOption(fields.method ?? "BANK_TRANSFER");
  }
  if (fields.note) {
    await item.getByLabel("Payment notes").fill(fields.note);
  }
  if (fields.withFile) {
    await item.getByLabel("Supporting file").setInputFiles({
      name: "Synthetic bank confirmation.pdf",
      mimeType: "application/pdf",
      buffer: Buffer.from("%PDF-1.7\nSynthetic payment proof\n%%EOF\n"),
    });
  }
  if (fields.reason) {
    await item.getByLabel("Reason").fill(fields.reason);
  }
  if (fields.evidence) {
    await item.getByLabel("Payment evidence", { exact: true }).selectOption(fields.evidence);
  }
  await fields.beforeQueue?.();
  await item.getByRole("button", { name: "Queue outcome" }).click();
}

test("records a partial mixed result, retries only the unresolved item and reverses the confirmed evidence", async ({
  page,
  context,
}, info) => {
  await legacyInvoiceTransport(context);
  await context.addInitScript(() => {
    localStorage.setItem("Corely One ERP-language", "en");
    localStorage.setItem("Corely One ERP-theme", JSON.stringify({ state: { theme: "light" } }));
  });
  const lines = [structuredClone(bill), structuredClone(claim)];
  let rejectClaim = true;
  let cancelled = false;
  const submitted: string[][] = [];
  const claimFiles: string[] = [];
  await context.route(`**/api${prefix}`, async (route) => {
    const request = route.request();
    expect(request.headers()["x-workspace-id"]).toBe("workspace-a");
    if (request.method() === "GET") {
      return route.fulfill({
        json: {
          batchId,
          version: 1,
          cancelled,
          deliveredAt: null,
          lines,
          evidenceDocumentsAvailable: true,
          cancellationReason: cancelled ? "Synthetic duplicate request cancelled" : null,
        },
      });
    }
    expect(request.headers()["x-idempotency-key"]).toBeTruthy();
    const { actions } = ReconcilePaymentBatchSchema.parse(request.postDataJSON());
    const results = actions.map((action) => {
      const line = lines.find(({ source }) => source.id === action.source.id);
      if (!line) {
        throw new Error("Synthetic line missing");
      }
      if (
        action.action === "CONFIRM" &&
        line.source.kind === "CLAIM" &&
        action.supportingFile?.fileName
      ) {
        claimFiles.push(action.supportingFile.fileName);
      }
      if (action.action === "CONFIRM" && line.source.kind === "CLAIM" && rejectClaim) {
        return {
          source: action.source,
          outcome: "REJECTED",
          error: "The item changed. Review the current claim.",
        };
      }
      if (action.action === "INITIATE") {
        line.state = "INITIATED";
        line.initiatedOn = action.date;
      } else if (action.action === "FAIL") {
        line.state = "FAILED";
        line.failureReason = action.reason;
      } else if (action.action === "CONFIRM") {
        line.outstandingMinor -= action.amountMinor;
        line.settledMinor += action.amountMinor;
        line.state = line.outstandingMinor ? "PARTIAL" : "SETTLED";
        line.failureReason = null;
        line.evidence.push({
          id: action.reference,
          paidOn: action.date,
          currency: action.currency,
          amountMinor: action.amountMinor,
          reversedAt: null,
          reversalReason: null,
          method: action.method,
          reference: action.reference,
          note: action.note,
          recordedAt: "2026-12-10T09:00:00.000Z",
          recordedByName: "Finance Example",
          documents: action.supportingFile
            ? [
                {
                  id: "synthetic-proof-file",
                  title: action.supportingFile.fileName,
                  contentType: action.supportingFile.contentType,
                  sizeBytes: 47,
                  kind: "evidence",
                  recordedAt: "2026-12-10T09:00:00.000Z",
                  revision: 1,
                  current: true,
                },
              ]
            : [],
        });
      } else if (action.action === "REVERSE") {
        const evidence = line.evidence.find(({ id }) => id === action.evidenceId);
        if (!evidence) {
          throw new Error("Synthetic payment evidence missing");
        }
        evidence.reversedAt = "2026-12-10T12:00:00.000Z";
        evidence.reversalReason = action.reason;
        line.outstandingMinor += evidence.amountMinor;
        line.settledMinor -= evidence.amountMinor;
        line.state = "REVERSED";
      }
      line.revision += "-next";
      return { source: action.source, outcome: "RECORDED", error: null };
    });
    submitted.push(actions.map(({ source }) => source.id));
    await route.fulfill({ json: { results } });
  });
  const register = "/purchasing/finance-inbox?view=register";
  const registerRow = page.getByRole("row", { name: /INV-001/ });
  const navigateInWorkspace = (path: string) =>
    page.evaluate((nextPath) => {
      const current = window.history.state;
      const state = { ...current, idx: (current?.idx ?? 0) + 1 };
      window.history.pushState(state, "", nextPath);
      window.dispatchEvent(new PopStateEvent("popstate", { state }));
    }, path);
  if (info.project.name === "desktop") {
    await context.route(
      (url) => url.pathname === "/api/finance-inbox/register",
      (route) => {
        expect(route.request().headers()["x-workspace-id"]).toBe("workspace-a");
        const [supplier] = lines;
        const payment = supplier.evidence.at(-1);
        const result: ListFinanceRegisterOutput = {
          items: [
            {
              source: "VENDOR_BILL",
              id: billId,
              label: bill.documentRef,
              counterparty: bill.payee,
              date: paidOn,
              amountMinor: bill.outstandingMinor,
              currency: bill.currency,
              amountScale: bill.scale,
              nextAction: "RECORD_PAYMENT",
              responsibleRole: "FINANCE",
              overdue: false,
              reviewStatus: "APPROVED",
              paymentStatus: payment ? "PARTIAL" : "OUTSTANDING",
              filingStatus: null,
              register: {
                reference: bill.documentRef,
                invoiceNumber: bill.documentRef,
                receivedAt: "2026-12-10T09:00:00.000Z",
                description: null,
                category: null,
                invoiceDate: paidOn,
                dueDate: null,
                outstandingMinor: supplier.outstandingMinor,
                paymentMethod: payment?.method ?? null,
                paymentDate: payment?.paidOn ?? null,
                paymentReference: payment?.reference ?? null,
                submittedBy: null,
                assignedReviewer: null,
                ownerStatus: payment ? "PARTIALLY_PAID" : "APPROVED",
                hasDocuments: false,
                hasPaymentHistory: Boolean(payment),
              },
            },
          ],
          nextCursor: null,
          sources: {
            VENDOR_BILL: "AVAILABLE",
            CLAIM: "UNAVAILABLE",
            EXPENSE: "UNAVAILABLE",
            RECEIPT_DRAFT: "UNAVAILABLE",
          },
          pageTotals: [
            {
              currency: bill.currency,
              scale: bill.scale,
              amountMinor: String(bill.outstandingMinor),
              outstandingMinor: String(supplier.outstandingMinor),
            },
          ],
        };
        return route.fulfill({ json: result });
      }
    );
    await page.goto(register);
    await expect(registerRow).toContainText("Outstanding", { timeout: 85_000 });
    await navigateInWorkspace(prefix);
  } else {
    await page.goto(prefix);
  }
  await expect(page.getByRole("heading", { name: "Payment reconciliation" })).toBeVisible({
    timeout: 85_000,
  });
  const supplier = page.getByLabel("Example supplier", { exact: true });
  const employee = page.getByLabel("Example employee", { exact: true });
  await expect(supplier.getByText("Open", { exact: true })).toBeVisible();
  await expect(supplier.getByText("Pending evidence", { exact: true })).toBeVisible();
  await supplier.screenshot({ path: info.outputPath("open.png"), animations: "disabled" });
  await outcome(supplier, "INITIATE", { date: paidOn, reference: "INITIATED-001" });
  await page.getByRole("button", { name: "Record queued outcomes (1)" }).click();
  await expect(supplier.getByText("Initiated", { exact: true })).toBeVisible();
  await expect(supplier.getByText("125.00 EUR", { exact: true })).toBeVisible();
  await supplier.screenshot({ path: info.outputPath("initiated.png"), animations: "disabled" });
  await outcome(supplier, "FAIL", { reason: "Synthetic external processor rejection" });
  await page.getByRole("button", { name: "Record queued outcomes (1)" }).click();
  await expect(supplier.getByText("Failed", { exact: true })).toBeVisible();
  await supplier.screenshot({ path: info.outputPath("failed.png"), animations: "disabled" });
  await outcome(supplier, "CONFIRM", {
    date: paidOn,
    reference: "PAID-001",
    amount: "50",
    method: "CARD",
    note: "Synthetic card confirmation after retry",
    withFile: true,
    beforeQueue: () =>
      supplier.screenshot({
        path: info.outputPath("confirmation-form.png"),
        animations: "disabled",
      }),
  });
  await outcome(employee, "CONFIRM", {
    date: paidOn,
    reference: "CLAIM-PAID-001",
    amount: "3000",
    withFile: true,
    beforeQueue: async () => {
      await employee.getByLabel("Outcome").selectOption("FAIL");
      await employee.getByLabel("Outcome").selectOption("CONFIRM");
      await expect(employee.getByLabel("Supporting file")).toHaveValue("");
    },
  });
  await page.getByRole("button", { name: "Record queued outcomes (2)" }).click();
  await expect(supplier.getByText("Partially settled", { exact: true })).toBeVisible();
  await supplier.getByText("Payment history", { exact: true }).click();
  await expect(supplier.getByText("Card", { exact: true })).toBeVisible();
  await expect(supplier.getByText("Finance Example", { exact: true })).toBeVisible();
  await expect(
    supplier.getByText("Synthetic card confirmation after retry", { exact: true })
  ).toBeVisible();
  await expect(
    supplier.getByRole("button", { name: "Synthetic bank confirmation.pdf" })
  ).toBeVisible();
  await supplier.screenshot({
    path: info.outputPath("evidence-history.png"),
    animations: "disabled",
  });
  await expect(employee.getByRole("alert")).toContainText("Needs review");
  await expect(page.getByRole("button", { name: "Retry unresolved outcomes (1)" })).toBeVisible();
  await supplier.screenshot({ path: info.outputPath("partial.png"), animations: "disabled" });
  await page.screenshot({ path: info.outputPath("mixed.png"), animations: "disabled" });
  await employee.screenshot({ path: info.outputPath("unresolved.png"), animations: "disabled" });
  rejectClaim = false;
  await page.getByRole("button", { name: "Retry unresolved outcomes (1)" }).click();
  await expect(page.getByText("Settled · 1", { exact: true })).toBeVisible();
  await expect(employee.getByText("3,000 JPY", { exact: true })).toBeVisible();
  expect(submitted).toEqual([[billId], [billId], [billId, claimId], [claimId]]);
  expect(claimFiles).toEqual([]);
  await employee.screenshot({ path: info.outputPath("settled.png"), animations: "disabled" });
  await outcome(employee, "REVERSE", {
    reason: "Synthetic corrected confirmation",
    evidence: "CLAIM-PAID-001",
  });
  await page.getByRole("button", { name: "Record queued outcomes (1)" }).click();
  await expect(employee.getByText("Reversed", { exact: true })).toBeVisible();
  await expect(employee.getByLabel("Reversed payment evidence")).toContainText(
    "Synthetic corrected confirmation"
  );
  await employee.screenshot({ path: info.outputPath("reversed.png"), animations: "disabled" });
  if (info.project.name === "desktop") {
    await navigateInWorkspace(register);
    await expect(registerRow).toContainText("Partially paid");
    await expect(registerRow).toContainText(/75[.,]00/);
    await navigateInWorkspace(prefix);
  }
  lines[1].state = "REOPENED";
  lines[1].canConfirm = false;
  lines[1].canSchedule = false;
  await page.reload();
  await expect(employee.getByText("Reopened", { exact: true })).toBeVisible({ timeout: 85_000 });
  await employee.screenshot({ path: info.outputPath("reopened.png"), animations: "disabled" });
  cancelled = true;
  await page.reload();
  await expect(page.getByText("Synthetic duplicate request cancelled")).toBeVisible({
    timeout: 85_000,
  });
  await expect(page.getByRole("button", { name: "Record outcome" })).toHaveCount(0);
  await page.screenshot({ path: info.outputPath("cancelled.png"), animations: "disabled" });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true
  );
});
