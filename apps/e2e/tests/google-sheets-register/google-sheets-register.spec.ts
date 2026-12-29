import { expect, test } from "@playwright/test";
import type { SheetPreview, SheetRecord, SheetSettings, VendorBillDto } from "@corely/contracts";
import { legacyInvoiceTransport } from "../invoice-links/legacy-invoice-fixture";

const prefix = "/api/integrations/google-sheets";
const stamp = "2026-12-19T10:00:00.000Z";
const headersVersion = "1".repeat(64);
const snapshot = "2".repeat(64);
const revision = "3".repeat(64);
const version = "db506722-af1d-4476-820a-8d844b292fdc";
const headers = [
  "Invoice type",
  "Category",
  "Record",
  "Received",
  "Gross amount",
  "Currency",
  "Decision",
  "Source",
].map((label, column) => ({ column, label }));
const columns = {
  type: 0,
  category: 1,
  reference: 2,
  received: 3,
  amount: 4,
  currency: 5,
  status: 6,
  link: 7,
};
const workbookId = "synthetic_finance_workbook";
const workbook = "Example Controller Register";
const tab = "FY 2027";
const enabled: SheetSettings = {
  available: true,
  pickerAvailable: true,
  connection: "connected",
  account: "finance@example.invalid",
  mapping: {
    version,
    workbookId,
    workbook,
    tabId: 4,
    tab,
    headerRow: 3,
    headersVersion,
    headers,
    columns,
    labels: { approved: "Reviewed", posted: "Posted", paid: "Paid" },
  },
};
const bill: VendorBillDto = {
  id: "synthetic-register-bill",
  tenantId: "tenant-a",
  sourceFilename: "supplier-original.pdf",
  billNumber: "INV-42",
  status: "APPROVED",
  supplierPartyId: "supplier-42",
  billDate: "2026-12-09",
  dueDate: "2026-12-26",
  currency: "EUR",
  lineItems: [{ id: "line-42", description: "Synthetic goods", quantity: 1, unitCostCents: 5000 }],
  totals: { subtotalCents: 5000, taxCents: 0, totalCents: 5000, dueCents: 5000, paidCents: 0 },
  createdAt: stamp,
  updatedAt: stamp,
};
const source = { kind: "vendor-bill" as const, id: bill.id };
const sourcePath = `${prefix}/sources/vendor-bill/${bill.id}`;
const candidates = [
  {
    row: 9,
    signature: "4".repeat(64),
    values: ["Invoice", "Purchasing", "INV-42", 46375, 50, "EUR", "Reviewed", null],
  },
  {
    row: 16,
    signature: "5".repeat(64),
    values: ["Invoice", "Purchasing", "INV-42", 46375, 60, "EUR", "Reviewed", null],
  },
];
const review: SheetPreview = {
  source,
  register: workbook,
  tab,
  received: "2026-12-19",
  snapshot,
  revision,
  state: "match",
  candidates,
  record: null,
  values: [
    { field: "type", header: "Invoice type", value: "Invoice" },
    { field: "category", header: "Category", value: "Purchasing" },
    { field: "reference", header: "Record", value: "INV-42" },
    { field: "received", header: "Received", value: 46375 },
    { field: "amount", header: "Gross amount", value: 50 },
    { field: "currency", header: "Currency", value: "EUR" },
    { field: "status", header: "Decision", value: "Reviewed" },
    {
      field: "link",
      header: "Source",
      value: "https://app.example.invalid/purchasing/vendor-bills/synthetic-register-bill",
    },
  ],
};
const matched: SheetRecord = {
  revision,
  outcome: "matched",
  error: null,
  url: `https://docs.google.com/spreadsheets/d/${workbookId}/edit#gid=4`,
  updatedAt: stamp,
};

test.beforeEach(async ({ context }) => {
  await legacyInvoiceTransport(context);
  await context.addInitScript(() => {
    localStorage.setItem("Corely One ERP-language", "en");
    localStorage.setItem("Corely One ERP-theme", JSON.stringify({ state: { theme: "light" } }));
  });
});

test("maps the selected workbook tab, columns and approvals on a phone", async ({
  page,
  context,
}, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  let settings: SheetSettings = { ...enabled, mapping: null };
  await context.route(
    (url) => url.pathname.startsWith(prefix),
    async (route) => {
      const req = route.request();
      expect(req.headers()["x-workspace-id"]).toBe("workspace-a");
      const path = new URL(req.url()).pathname.slice(prefix.length);
      if (path === "/settings") return route.fulfill({ json: settings });
      if (path === `/workbook/${workbookId}`)
        return route.fulfill({
          json: {
            id: workbookId,
            title: workbook,
            tabs: [
              { id: 2, name: "FY 2026" },
              { id: 4, name: tab },
            ],
          },
        });
      if (path === "/headers") {
        expect(req.postDataJSON()).toEqual({ workbookId, tabId: 4, headerRow: 3 });
        return route.fulfill({ json: { headers, headersVersion, workbook, tab } });
      }
      if (path === "/mapping") {
        expect(req.postDataJSON()).toMatchObject({
          workbookId,
          tabId: 4,
          headerRow: 3,
          columns,
          headersVersion,
          labels: { approved: "Reviewed", posted: "Posted", paid: "Paid" },
        });
        settings = enabled;
        return route.fulfill({ json: settings });
      }
      return route.fulfill({ status: 404 });
    }
  );
  await page.goto("/settings/workspace");
  const card = page.getByText("Google Sheets register", { exact: true }).locator("../..");
  await card.getByLabel("Spreadsheet ID").fill(workbookId);
  await card.getByRole("button", { name: "Load tabs" }).click();
  await card.getByLabel("Tab", { exact: true }).selectOption({ label: tab });
  await card.getByLabel("Header row").fill("3");
  await card.getByRole("button", { name: "Load columns" }).click();
  const fieldLabels = [
    "Document type",
    "Category",
    "Reference",
    "Received date",
    "Amount",
    "Currency",
    "Status",
    "Document link (optional)",
  ];
  await expect(card.getByRole("button", { name: "Save mapping" })).toBeDisabled();
  for (const [index, label] of fieldLabels.entries()) {
    await card.getByLabel(label, { exact: true }).selectOption(String(index));
  }
  await card.getByLabel("Reference", { exact: true }).evaluate((field) => {
    field.scrollIntoView({ block: "center" });
  });
  await page.screenshot({ path: info.outputPath("phone-columns.png") });
  await card.getByLabel("Label for approved").fill("Reviewed");
  await card.getByRole("button", { name: "Save mapping" }).scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath("phone-mapping.png") });
  await card.getByRole("button", { name: "Save mapping" }).click();
  await expect(card.getByText("Register mapping saved.")).toBeVisible();
  await expect(card.getByText(`Register: ${workbook} · ${tab}`)).toBeVisible();
});

test("confirms an ambiguous row, shows the matched record and surfaces a changed register conflict", async ({
  page,
  context,
}, info) => {
  let records: SheetRecord[] = [];
  let changed = false;
  await context.route(
    (url) => url.pathname === `/api/purchasing/vendor-bills/${bill.id}`,
    (route) => route.fulfill({ json: { vendorBill: bill } })
  );
  await context.route(
    (url) => url.pathname.startsWith(prefix),
    async (route) => {
      const req = route.request();
      const path = new URL(req.url()).pathname;
      expect(req.headers()["x-workspace-id"]).toBe("workspace-a");
      if (path === `${prefix}/settings`) return route.fulfill({ json: enabled });
      if (path === `${sourcePath}/preview`) {
        return route.fulfill({
          json: changed ? { ...review, state: "conflict", record: matched } : review,
        });
      }
      if (path === sourcePath && req.method() === "POST") {
        expect(req.postDataJSON()).toEqual({
          snapshot,
          action: "match",
          candidate: { row: 9, signature: candidates[0].signature },
        });
        records = [matched];
        changed = true;
        return route.fulfill({ json: matched });
      }
      if (path === sourcePath) return route.fulfill({ json: records });
      return route.fulfill({ status: 404 });
    }
  );
  await page.goto(`/purchasing/vendor-bills/${bill.id}`);
  const card = page.getByText("Google Sheets register", { exact: true }).locator("../..");
  await card.getByRole("button", { name: "Preview register export" }).click();
  await expect(card.getByText("Possible matches (2)")).toBeVisible();
  await expect(card.getByRole("button", { name: "Link selected row" })).toBeDisabled();
  await card.getByRole("radio", { name: /Row 9 ·/ }).check();
  await card.scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath("desktop-preview.png") });
  await card.getByRole("button", { name: "Link selected row" }).click();
  await expect(card.getByRole("link", { name: "Open in Google Sheets" })).toHaveAttribute(
    "href",
    matched.url
  );
  await card.getByRole("button", { name: "Preview register export" }).click();
  await expect(card.getByText(/register contains edited or duplicate data/)).toBeVisible();
  await expect(card.getByRole("button", { name: "Link selected row" })).toHaveCount(0);
  await card.screenshot({ path: info.outputPath("desktop-conflict.png") });
});
