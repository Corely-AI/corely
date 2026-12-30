import { expect, test } from "@playwright/test";
import { legacyInvoiceTransport } from "../invoice-links/legacy-invoice-fixture";

const batch = "00000000-0000-4000-8000-000000000101";
const olderBatch = "11111111-0000-4000-8000-000000000101";
const root = "/api/finance/statement-import";
const date = "2026-03-19";
const mapping = {
  delimiter: "COMMA",
  dateOrder: "ISO",
  decimalMark: ".",
  debitValue: "D",
  creditValue: "C",
  columns: {
    externalId: "ID",
    date: "Date",
    currency: "CCY",
    direction: "Dir",
    amount: "Amount",
    reference: "Ref",
  },
};
const row = {
  externalId: "SYN-001",
  date,
  currency: "EUR",
  direction: "DEBIT",
  amountMinor: 1250,
  scale: 2,
  reference: "",
};
const candidate = {
  source: { kind: "BILL", id: "00000000-0000-4000-8000-000000000111" },
  revision: "a",
  reference: "BILL-A",
  payee: "Synthetic Bakery",
  scale: 2,
  currency: "EUR",
  availableMinor: 1250,
  canRecord: true,
};
const competitor = {
  ...candidate,
  source: { kind: "BILL", id: "00000000-0000-4000-8000-000000000112" },
  reference: "BILL-B",
  payee: "Synthetic Reading Room",
};

test("reviews competing matches and confirms only the selected evidence", async ({
  page,
  context,
}, info) => {
  await legacyInvoiceTransport(context);
  await page.setViewportSize({ width: 1440, height: 900 });
  await context.route(
    (url) =>
      ["/api/platform/dimensions/types", "/api/customization/custom-fields"].includes(url.pathname),
    (route) => route.fulfill({ json: [] })
  );
  let confirmed = false;
  await context.route(
    (url) => url.pathname === `${root}/settings`,
    (route) =>
      route.fulfill({ json: { settings: { bank: mapping, supplier: null }, canManage: true } })
  );
  await context.route(
    (url) => url.pathname === "/api/finance/payment-batches",
    (route) => {
      const older = new URL(route.request().url()).searchParams.get("cursor") === batch;
      return route.fulfill({
        json: {
          items: [
            {
              id: older ? olderBatch : batch,
              version: 1,
              status: "DRAFT",
              lineCount: 2,
              createdBy: "user-a",
              updatedAt: `${date}T12:00:00.000Z`,
              createdAt: `${date}T12:00:00.000Z`,
              cancellation: null,
              sourceKinds: ["BILL"],
            },
          ],
          nextCursor: older ? null : batch,
          availableSources: ["BILL"],
        },
      });
    }
  );
  await context.route(
    (url) => url.pathname === `${root}/preview`,
    (route) =>
      route.fulfill({
        json: {
          fileName: "synthetic-bank.csv",
          fileDigest: "a".repeat(64),
          batchVersion: 1,
          rows: [
            {
              line: 2,
              row,
              status: confirmed ? "RECORDED" : "AMBIGUOUS",
              candidates: confirmed ? [] : [candidate, competitor],
            },
            {
              line: 3,
              row: { ...row, externalId: "SYN-002", currency: "USD", reference: "BILL-A" },
              status: "MISMATCH",
              candidates: [{ ...candidate, canRecord: false }],
            },
            {
              line: 4,
              row: { ...row, externalId: "SYN-FEE", amountMinor: 225, reference: "Fee" },
              status: "UNMATCHED",
              candidates: [],
            },
          ],
        },
      })
  );
  await context.route(
    (url) => url.pathname === `${root}/confirm`,
    (route) => {
      expect(route.request().postDataJSON()).toMatchObject({
        line: 2,
        candidate: { source: candidate.source },
        confirmed: true,
        batchId: batch,
      });
      confirmed = true;
      return route.fulfill({ status: 201, json: { outcome: "RECORDED" } });
    }
  );
  await page.goto(`/finance/statement-import?batch=${batch}`);
  const batchPicker = page.getByLabel("Payment batch to compare");
  await page.getByRole("button", { name: "Next batches" }).click();
  await batchPicker.selectOption(olderBatch);
  await expect(batchPicker).toHaveValue(olderBatch);
  await page.getByRole("button", { name: "Previous batches" }).click();
  await expect(batchPicker).toHaveValue(olderBatch);
  await batchPicker.selectOption(batch);
  await page.getByRole("button", { name: "Workspace mappings" }).click();
  await expect(page.getByLabel("External ID column")).toHaveValue("ID");
  await page.screenshot({ path: info.outputPath("desktop-workspace-mapping.png"), fullPage: true });
  await page.getByRole("button", { name: "Workspace mappings" }).click();
  await page.getByLabel("Statement file").setInputFiles({
    name: "synthetic-bank.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(
      [
        "ID,Date,CCY,Dir,Amount,Ref",
        `SYN-001,${date},EUR,D,-12.50,`,
        `SYN-002,${date},USD,D,-12.50,BILL-A`,
        `SYN-FEE,${date},EUR,D,-2.25,Fee`,
      ].join("\n")
    ),
  });
  await page.getByRole("button", { name: "Preview matches" }).click();
  await expect(page.getByText("Multiple matches")).toBeVisible();
  const mismatch = page.getByRole("listitem").filter({ hasText: "SYN-002" });
  await expect(mismatch.getByText("Amount, currency or record mismatch")).toBeVisible();
  await expect(mismatch.getByRole("radio")).toBeDisabled();
  await expect(mismatch.getByRole("link", { name: "Open record history" })).toHaveAttribute(
    "href",
    `/purchasing/vendor-bills/${candidate.source.id}`
  );
  await page.screenshot({ path: info.outputPath("desktop-competing-matches.png"), fullPage: true });
  await mismatch.screenshot({ path: info.outputPath("desktop-mismatch.png") });
  const candidates = page.getByRole("listitem").filter({ hasText: "SYN-001" });
  await candidates.getByRole("radio", { name: /Synthetic Bakery/ }).check();
  await expect(page.getByRole("button", { name: "Record selected evidence" })).toBeDisabled();
  await page.getByRole("checkbox", { name: /I verified/ }).check();
  await page.getByRole("button", { name: "Record selected evidence" }).click();
  await expect(page.getByText("Already recorded")).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByText("No match")).toBeVisible();
  await page
    .getByText("Amount, currency or record mismatch")
    .evaluate((element) => element.scrollIntoView({ block: "center" }));
  await page.screenshot({
    path: info.outputPath("phone-recorded-and-unmatched.png"),
    fullPage: true,
  });
  await page.getByRole("button", { name: "Review as company-paid expense" }).click();
  await expect(page).toHaveURL(/\/expenses\/new$/);
  await expect(page.getByTestId("expense-amount")).toHaveValue("2.25");
  await expect(page.locator("input[type=date]")).toHaveValue(date);
  await page
    .locator("input[type=date]")
    .evaluate((element) => element.scrollIntoView({ block: "center" }));
  await page.screenshot({ path: info.outputPath("phone-expense-review.png"), fullPage: true });
});
