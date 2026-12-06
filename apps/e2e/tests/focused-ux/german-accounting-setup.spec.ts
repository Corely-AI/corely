import { expect, test, type Page } from "@playwright/test";
import {
  GERMAN_ACCOUNTING_PROFILE_VERSION,
  type AccountingSettingsDto,
  type LedgerAccountDto,
  type SetupAccountingInput,
} from "@corely/contracts";
import en from "../../../../packages/web-shared/src/shared/i18n/locales/en.json" with { type: "json" };
import de from "../../../../packages/web-shared/src/shared/i18n/locales/de.json" with { type: "json" };
import vi from "../../../../packages/web-shared/src/shared/i18n/locales/vi.json" with { type: "json" };
import {
  fixtureOrigins,
  workspaceFixtureResponse,
} from "../../../../packages/web-shared/testkit/workspace-api-fixture";
import { legacyInvoiceTransport } from "../invoice-links/legacy-invoice-fixture";

const now = "2026-12-01T09:30:00.000Z";
const fixedNow = new Date("2026-06-15T10:00:00.000Z");
const year = fixedNow.getUTCFullYear();
const legalEntityId = "legal-workspace-a";

const accounts: LedgerAccountDto[] = [
  ["1200", "Bank", "Asset", "Bank"],
  ["0800", "Gezeichnetes Kapital", "Equity", "OwnersEquity"],
].map(([code, name, type, systemAccountKey]) => ({
  id: `account-${code}`,
  tenantId: "tenant-a",
  code,
  name,
  description: null,
  type: type as LedgerAccountDto["type"],
  isActive: true,
  isSystem: true,
  systemAccountKey,
  createdAt: now,
  updatedAt: now,
}));

function germanSettings(): AccountingSettingsDto {
  return {
    id: "settings-a",
    tenantId: "tenant-a",
    baseCurrency: "EUR",
    fiscalYearStartMonthDay: "01-01",
    periodLockingEnabled: true,
    entryNumberPrefix: "JE",
    nextEntryNumber: 1,
    reportingProfile: {
      jurisdiction: "DE",
      regime: "HGB",
      chartOfAccounts: "SKR03",
      legalEntityId,
      fiscalYear: year,
      profileVersion: GERMAN_ACCOUNTING_PROFILE_VERSION,
      confirmedBy: "user-a",
      confirmedAt: now,
    },
    createdAt: now,
    updatedAt: now,
  };
}

async function germanAccountingTransport(page: Page) {
  const setupRequests: SetupAccountingInput[] = [];
  let settings: AccountingSettingsDto | null = null;
  await page.route(
    (url) => url.pathname === "/api/workspaces",
    async (route) => {
      const response = workspaceFixtureResponse(
        "/api/bff/workspaces",
        new Headers({ "x-tenant-id": "tenant-a" }),
        "user-a",
        "invoice",
        fixtureOrigins(new URL(route.request().url()).port)
      );
      const body = (await response.json()) as { workspaces: Array<Record<string, unknown>> };
      await route.fulfill({
        json: {
          workspaces: body.workspaces.map((workspace) => ({
            ...workspace,
            legalName: "Linden Beratung GmbH",
            countryCode: "DE",
            currency: "EUR",
          })),
        },
      });
    }
  );
  await page.route(
    (url) => url.pathname.startsWith("/api/accounting/"),
    async (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path === "/api/accounting/setup/status") {
        await route.fulfill({ json: { isSetup: Boolean(settings), settings } });
        return;
      }
      if (path === "/api/accounting/setup" && route.request().method() === "POST") {
        setupRequests.push(route.request().postDataJSON() as SetupAccountingInput);
        settings = germanSettings();
        await route.fulfill({ json: { settings, periods: [], accounts } });
        return;
      }
      if (path === "/api/accounting/accounts") {
        await route.fulfill({ json: { accounts, nextCursor: null, total: 29 } });
        return;
      }
      if (path === "/api/accounting/journal-entries") {
        await route.fulfill({ json: { entries: [], nextCursor: null, total: 0 } });
        return;
      }
      if (path === "/api/accounting/opening-balances/preview") {
        await route.fulfill({
          json: {
            reviewFingerprint: "a".repeat(64),
            currency: "EUR",
            debitMinor: 2_500_050,
            creditMinor: 2_500_050,
            outstandingCount: 0,
          },
        });
        return;
      }
      await route.fulfill({ json: { periods: [], items: [] } });
    }
  );
  return setupRequests;
}

test.setTimeout(90_000);

test("a German company activates the SKR03 ledger and reviews an EUR opening balance", async ({
  page,
  context,
}, info) => {
  const projectLocale = info.project.use.locale?.split("-")[0] ?? "en";
  const locale = projectLocale === "de" || projectLocale === "vi" ? projectLocale : "en";
  const strings = { en, de, vi }[locale];
  const copy = strings.accounting.germanProfile;
  await legacyInvoiceTransport(context);
  await context.addInitScript((language) => {
    localStorage.setItem("Corely One ERP-language", language);
    localStorage.setItem("Corely One ERP-theme", JSON.stringify({ state: { theme: "light" } }));
  }, locale);
  await page.clock.setFixedTime(new Date(year - 1, 11, 31, 12));
  const setupRequests = await germanAccountingTransport(page);
  await page.setViewportSize(
    locale === "vi" ? { width: 390, height: 844 } : { width: 1440, height: 1100 }
  );

  await page.goto("http://127.0.0.1:5192/accounting/setup?workspaceId=workspace-a");
  const option = page.getByText(copy.title, { exact: true });
  await expect(option).toBeVisible({ timeout: 70_000 });
  await option.click();
  await page.getByLabel(copy.confirmAccountant.replace("{{year}}", String(year - 1))).check();
  const submit = page.getByRole("button", { name: strings.accounting.setup.complete });
  await expect(submit).toBeEnabled();

  await page.clock.setFixedTime(fixedNow);
  // Change the template to trigger a render without explicitly choosing a fiscal year.
  await page.getByText(strings.accounting.setup.templates.standard.label, { exact: true }).click();
  await option.click();
  await expect(page.getByText(copy.fixedSettings.replace("{{year}}", String(year)))).toBeVisible();
  const confirm = page.getByLabel(copy.confirmAccountant.replace("{{year}}", String(year)));
  await expect(confirm).not.toBeChecked();
  await expect(submit).toBeDisabled();
  await page.screenshot({
    animations: "disabled",
    path: info.outputPath(`german-confirmation-renewal-${locale}.png`),
  });
  await confirm.check();
  await expect(submit).toBeEnabled();
  await page
    .getByText(copy.fixedSettings.replace("{{year}}", String(year)))
    .scrollIntoViewIfNeeded();
  await page.screenshot({
    animations: "disabled",
    path: info.outputPath(`german-setup-settings-${locale}.png`),
  });
  await confirm.scrollIntoViewIfNeeded();
  await page.screenshot({
    animations: "disabled",
    path: info.outputPath(`german-setup-${locale}.png`),
  });

  await submit.click();
  await expect(page).toHaveURL(/\/accounting\/opening-balances/);
  expect(setupRequests).toEqual([
    expect.objectContaining({
      baseCurrency: "EUR",
      fiscalYearStartMonthDay: "01-01",
      periodLockingEnabled: true,
      germanProfile: {
        legalEntityId,
        fiscalYear: year,
        profileVersion: GERMAN_ACCOUNTING_PROFILE_VERSION,
        accountantConfirmed: true,
      },
    }),
  ]);
  expect(setupRequests[0]).not.toHaveProperty("vietnamesePilot");

  await expect(page.getByText(copy.importHint)).toBeVisible();
  await page.getByLabel(strings.accounting.pilot.sourceRef).fill("Schlussbilanz 31.12.");
  await page
    .getByLabel(strings.accounting.pilot.rowsLabel)
    .fill("1200\tSoll\t25000,50\n0800\tHaben\t25000,50");
  await page.getByRole("button", { name: strings.accounting.pilot.review }).press("Enter");
  await expect(page.getByText(strings.accounting.pilot.reviewTitle)).toBeVisible();
  await expect(page.getByText(/25[.,\s ]?000[.,]50/).first()).toBeVisible();
  await page.getByText(strings.accounting.pilot.reviewTitle).scrollIntoViewIfNeeded();
  await page.screenshot({
    animations: "disabled",
    path: info.outputPath(`german-opening-${locale}.png`),
  });

  await page.getByRole("link", { name: strings.accounting.dashboard.title, exact: true }).click();
  await expect(page.getByRole("heading", { name: copy.title, exact: true })).toBeVisible();
  await expect(page.getByText(strings.accounting.pilot.title, { exact: true })).toHaveCount(0);
  await page.screenshot({
    animations: "disabled",
    path: info.outputPath(`german-dashboard-${locale}.png`),
  });
});
