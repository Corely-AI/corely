import type {
  FinanceRuleOutcome,
  FinanceWorkspaceRules,
  PreviewFinanceWorkspaceRules,
} from "@corely/contracts";
import { expect, test, type Page } from "@playwright/test";
import { ClaimsApiState, open } from "../expense-claims/claims-mock";

test.setTimeout(180_000);

const ruleId = "db2e872c-1bb7-4eb9-ac69-4c7f5a1e2bb4";
const rule: FinanceWorkspaceRules["rules"][number] = {
  id: ruleId,
  enabled: true,
  name: "Rail claims",
  condition: { documentKind: "CLAIM", payer: "PERSONAL_PAID", category: "travel" },
  suggestCategory: "travel",
  onApproval: "PREPARE_DRAFT",
  followUps: ["SETTLEMENT"],
};

async function mockNativeRules(page: Page, initialSettings?: Promise<void>) {
  let policy: FinanceWorkspaceRules = {
    version: 3,
    enabled: true,
    rules: [rule],
    updatedAt: "2026-03-20T14:00:00.000Z",
  };
  let outcome: FinanceRuleOutcome = {
    id: "2".repeat(64),
    rule: { id: ruleId, name: rule.name },
    policyVersion: 3,
    source: { kind: "CLAIM", id: "synthetic-travel-claim" },
    event: "APPROVED",
    action: "PREPARE_DRAFT",
    status: "FAILED",
    reason: "HELD",
    batchId: null,
    attempts: 1,
    updatedAt: "2026-03-20T14:00:00.000Z",
  };
  await page.route(/\/api\/finance-inbox\/workspace-rules(?:\/.*)?$/, async (route) => {
    expect(route.request().headers()["x-workspace-id"]).toBe("workspace-a");
    const url = new URL(route.request().url());
    if (url.pathname.endsWith("/outcomes")) {
      await route.fulfill({ json: { items: [outcome] } });
    } else if (url.pathname.endsWith("/retry")) {
      outcome = {
        ...outcome,
        status: "SUCCEEDED",
        reason: null,
        attempts: 2,
        batchId: "000d24f6-ec71-4383-91ad-820437de08c5",
      };
      await route.fulfill({ json: outcome });
    } else if (url.pathname.endsWith("/preview")) {
      const { sample } = route.request().postDataJSON() as PreviewFinanceWorkspaceRules;
      await route.fulfill({
        json:
          sample.payer === "UNKNOWN"
            ? {
                decision: "MANUAL",
                reason: "PAYER_REQUIRES_REVIEW",
                matches: [],
                suggestion: null,
                onApproval: "MANUAL",
                followUps: [],
              }
            : {
                decision: "MATCHED",
                reason: "RULE_MATCH",
                matches: [{ id: ruleId, name: rule.name }],
                suggestion: { targetKind: "CLAIM", category: "travel" },
                onApproval: "PREPARE_DRAFT",
                followUps: ["SETTLEMENT"],
              },
      });
    } else if (route.request().method() === "PUT") {
      const next = route.request().postDataJSON();
      expect(next.expectedVersion).toBe(policy.version);
      policy = { ...policy, rules: next.rules, enabled: next.enabled, version: policy.version + 1 };
      await route.fulfill({ json: policy });
    } else {
      await initialSettings;
      await route.fulfill({ json: policy });
    }
  });
}

test("previews an active rule, pauses the policy and presents unknown payer for manual review", async ({
  browser,
}, testInfo) => {
  const page = await open(browser, new ClaimsApiState(), "admin");
  await page.setViewportSize({ width: 1280, height: 1000 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  let releaseSettings = () => {};
  const pending = new Promise<void>((resolve) => {
    releaseSettings = resolve;
  });
  await mockNativeRules(page, pending);
  await page.goto("/finance/workspace-rules");
  await expect(page.getByRole("heading", { name: "Workspace finance rules" })).toBeVisible();
  const loading = page.getByText("Loading workspace finance rules");
  await expect(loading).toHaveAttribute("role", "status");
  const skeleton = loading.locator("..").locator(".animate-pulse").first();
  await expect(skeleton).toHaveCSS("animation-name", "none");
  releaseSettings();
  await page.getByLabel("Category code", { exact: true }).last().fill("travel");
  await expect(loading).toHaveCount(0);
  await page.getByRole("button", { name: "Preview sample" }).click();
  const match = page.getByRole("status").filter({ hasText: "One rule matched" });
  await expect(match).toContainText("Rail claims");
  await expect(match).toContainText("Prepare a payment batch draft");
  await match.scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath("finance-rules-desktop.png"), fullPage: true });
  const dryRun = page
    .locator("form")
    .filter({ has: page.getByRole("button", { name: "Preview sample" }) });
  await dryRun
    .getByRole("combobox", { name: "Payer", exact: true })
    .selectOption({ label: "Unknown" });
  await page.getByRole("button", { name: "Preview sample" }).click();
  await expect(
    page.getByRole("status").getByText("Manual review · payer needs confirmation")
  ).toBeVisible();
  await page.getByLabel("Enable workspace rules").uncheck();
  await page.getByRole("button", { name: "Save rules" }).click();
  await expect(page.getByText("Version 4")).toBeVisible();
  await expect(page.getByText("Paused", { exact: true })).toBeVisible();
});

test("shows and retries a failed policy action on a phone", async ({ browser }, testInfo) => {
  const page = await open(browser, new ClaimsApiState(), "admin", { mobile: true });
  await mockNativeRules(page);
  await page.goto("/finance/workspace-rules");
  const hold = page.getByText("Resolve the spend hold before retrying.");
  await expect(hold).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await hold.scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath("finance-rules-phone.png"), fullPage: true });
  await page.getByRole("button", { name: "Try again", exact: true }).click();
  await expect(page.getByRole("link", { name: "Open draft" })).toBeVisible();
  await expect(page.getByText("Resolve the spend hold before retrying.")).toHaveCount(0);
});
