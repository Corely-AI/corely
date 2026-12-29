import { expect, test } from "@playwright/test";
import {
  DEFAULT_DRIVE_FILING_TEMPLATE,
  type DriveFilingRecord,
  type DriveFilingSettings,
  type VendorBillDto,
} from "@corely/contracts";
import { legacyInvoiceTransport } from "../invoice-links/legacy-invoice-fixture";

const prefix = "/api/integrations/google-drive";
const settingsPath = "/settings/workspace";
const timestamp = "2026-12-19T10:00:00.000Z";
const destinationRevision = "d8120f07-75ca-4fd7-8105-3d322150bca2";
const account = "finance@example.invalid";
const folder = { id: "synthetic_finance", name: "Example Finance Archive", sharedDrive: true };
const enabled: DriveFilingSettings = {
  available: true,
  pickerAvailable: true,
  connection: "connected",
  account,
  destination: {
    revision: destinationRevision,
    folder,
    template: DEFAULT_DRIVE_FILING_TEMPLATE,
    mode: "manual",
  },
};
const bill: VendorBillDto = {
  id: "synthetic-drive-bill",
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
  createdAt: timestamp,
  updatedAt: timestamp,
};
const source = { kind: "vendor-bill" as const, id: bill.id };
const sourcePath = `${prefix}/sources/vendor-bill/${bill.id}`;
const original = {
  key: "original",
  kind: "original",
  name: "2026-12-vendor-bill-synthetic-drive-bill-original-1.pdf",
};
const summary = {
  key: "summary",
  kind: "bill-summary",
  name: "2026-12-vendor-bill-synthetic-drive-bill-bill-summary-2.pdf",
};
const exampleFilename = "2026-12-vendor-bill-reference-original-1.pdf";
const originalJob: DriveFilingRecord = {
  id: "b".repeat(64),
  source,
  revision: "approved-revision",
  name: original.name,
  kind: "original",
  status: "pending",
  error: null,
  fileUrl: null,
  createdAt: timestamp,
  updatedAt: timestamp,
};
const filed = {
  ...originalJob,
  status: "filed" as const,
  fileUrl: "https://drive.google.com/open?id=synthetic_original",
};

test.beforeEach(async ({ context }) => {
  await legacyInvoiceTransport(context);
  await context.addInitScript(() => {
    localStorage.setItem("Corely One ERP-language", "en");
    localStorage.setItem("Corely One ERP-theme", JSON.stringify({ state: { theme: "light" } }));
  });
});

test("validates the shared folder, explicitly enables automatic filing, and reconnects on a phone", async ({
  page,
  context,
  baseURL,
}, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  let settings: DriveFilingSettings = { ...enabled, destination: null };
  await context.route("https://accounts.google.com/**", async (route) => {
    await route.fulfill({
      status: 302,
      headers: { Location: `${baseURL}${settingsPath}#driveTicket=synthetic-ticket` },
    });
  });
  await context.route(
    (url) => url.pathname.startsWith(prefix),
    async (route) => {
      const request = route.request();
      expect(request.headers()["x-workspace-id"]).toBe("workspace-a");
      const path = new URL(request.url()).pathname.slice(prefix.length);
      if (path === "/settings") {
        return route.fulfill({ json: settings });
      }
      if (path === "/folder-preview") {
        expect(request.postDataJSON()).toEqual({
          folderId: folder.id,
          template: DEFAULT_DRIVE_FILING_TEMPLATE,
        });
        return route.fulfill({ json: { folder, filename: exampleFilename } });
      }
      if (path === "/destination") {
        expect(request.postDataJSON()).toEqual({
          folderId: folder.id,
          template: DEFAULT_DRIVE_FILING_TEMPLATE,
          mode: "on-approval",
          expectedRevision: null,
          confirmAutomatic: true,
        });
        settings = { ...enabled, destination: { ...enabled.destination!, mode: "on-approval" } };
        return route.fulfill({ json: settings });
      }
      if (path === "/consent") {
        return route.fulfill({
          json: {
            consentUrl: "https://accounts.google.com/o/oauth2/v2/auth?state=synthetic",
            browserProof: "synthetic-browser-proof",
          },
        });
      }
      if (path === "/consent/complete") {
        expect(request.postDataJSON()).toEqual({
          ticket: "synthetic-ticket",
          browserProof: "synthetic-browser-proof",
        });
        return route.fulfill({ json: settings });
      }
      return route.fulfill({ status: 404 });
    }
  );
  await page.goto(settingsPath);
  const card = page.getByText("Google Drive filing", { exact: true }).locator("../..");
  await card.getByLabel("Drive folder ID").fill(folder.id);
  await card.getByRole("button", { name: "Validate folder and name" }).click();
  await expect(card.getByText(`${folder.name} · Shared drive`)).toBeVisible();
  await expect(card.getByText(exampleFilename)).toBeVisible();
  await card.getByLabel("File originals automatically on approval").check();
  await expect(card.getByRole("button", { name: "Save", exact: true })).toBeDisabled();
  await card.getByLabel(/I authorize automatic filing/).check();
  await card.screenshot({ path: info.outputPath("mobile-folder-preview.png") });
  await card.getByRole("button", { name: "Save", exact: true }).click();
  await expect(card.getByText("Drive destination saved.")).toBeVisible();
  await card.getByRole("button", { name: "Reconnect Google Drive" }).click();
  await expect(card.getByText("Google Drive connected.")).toBeVisible();
  await expect(page).toHaveURL(new URL(settingsPath, baseURL).toString());
  await card.screenshot({ path: info.outputPath("mobile-reconnected.png") });
});

test("previews the original and optional summary and shows the filed original and a moved status", async ({
  page,
  context,
}, info) => {
  let records: DriveFilingRecord[] = [];
  let reads = 0;
  await context.route(
    (url) => url.pathname === `/api/purchasing/vendor-bills/${bill.id}`,
    (route) => route.fulfill({ json: { vendorBill: bill } })
  );
  await context.route(
    (url) => url.pathname.startsWith(prefix),
    async (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      expect(request.headers()["x-workspace-id"]).toBe("workspace-a");
      if (path === `${prefix}/settings`) {
        return route.fulfill({ json: enabled });
      }
      if (path === `${sourcePath}/preview`) {
        return route.fulfill({
          json: {
            source,
            revision: originalJob.revision,
            destinationRevision,
            folder,
            files: [original, summary],
          },
        });
      }
      if (path === sourcePath && request.method() === "POST") {
        expect(request.postDataJSON()).toEqual({
          revision: originalJob.revision,
          destinationRevision,
          files: [original.key],
        });
        records = [originalJob];
        return route.fulfill({ json: records });
      }
      if (path === sourcePath) {
        if (records[0]?.status === "pending" && ++reads > 1) {
          records = [filed];
        }
        return route.fulfill({ json: records });
      }
      if (path === `${sourcePath}/jobs/${originalJob.id}/verify`) {
        records = [{ ...filed, status: "failed", error: "file-moved" }];
        return route.fulfill({ json: records[0] });
      }
      return route.fulfill({ status: 404 });
    }
  );
  await page.goto(`/purchasing/vendor-bills/${bill.id}`);
  const card = page.getByText("Google Drive filing", { exact: true }).locator("../..");
  await card.getByRole("button", { name: "Preview Drive filing" }).click();
  await expect(card.getByRole("checkbox", { name: original.name })).toBeChecked();
  await expect(card.getByRole("checkbox", { name: summary.name })).not.toBeChecked();
  await card.scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath("desktop-source-preview.png") });
  await card.getByRole("button", { name: "File selected documents" }).click();
  await expect(card.getByText("Pending", { exact: true })).toBeVisible();
  await expect(card.getByRole("link", { name: "Open in Drive" })).toHaveAttribute(
    "href",
    filed.fileUrl
  );
  await card.screenshot({ path: info.outputPath("desktop-filed.png") });
  await card.getByRole("button", { name: "Check location" }).click();
  await expect(card.getByText("The file moved out of the selected folder.")).toBeVisible();
  await expect(card.getByRole("link", { name: "Open in Drive" })).toHaveCount(0);
});
