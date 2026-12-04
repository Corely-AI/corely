import { test, expect } from "./fixtures.ts";
import { selectors } from "../utils/selectors.ts";

test.describe("Authentication", () => {
  test("should login and display user in menu", async ({ page, testData }) => {
    // Clear any existing session
    await page.context().clearCookies();
    await page.goto("/");
    await page.evaluate(() => localStorage.clear());
    await page.goto("/auth/login");

    await page.fill(selectors.auth.loginEmailInput, testData.user.email);
    await page.fill(selectors.auth.loginPasswordInput, testData.user.password);
    await page.click(selectors.auth.loginSubmitButton);

    await page.waitForURL("**/dashboard", { timeout: 10_000 });

    const userMenuButton = page.locator(selectors.auth.userMenuButton).first();
    await expect(userMenuButton).toBeVisible();
    await userMenuButton.click();

    const userMenu = page.locator(selectors.auth.userMenu).first();
    await expect(userMenu).toContainText(testData.user.email);
  });

  test("should display tenant name in navigation", async ({ page, testData }) => {
    // Clear any existing session
    await page.context().clearCookies();
    await page.goto("/");
    await page.evaluate(() => localStorage.clear());
    await page.goto("/auth/login");

    await page.fill(selectors.auth.loginEmailInput, testData.user.email);
    await page.fill(selectors.auth.loginPasswordInput, testData.user.password);
    await page.click(selectors.auth.loginSubmitButton);

    await page.waitForURL("**/dashboard", { timeout: 10_000 });
    await page.waitForLoadState("networkidle");

    const sidebar = page.locator(selectors.navigation.sidebarNav);
    await expect(sidebar).toBeVisible();

    const pageContent = await page.content();
    expect(pageContent).toContain(testData.tenant.name);
  });

  test("should redirect to login when accessing protected page", async ({ page }) => {
    await page.context().clearCookies();
    await page.goto("/dashboard");

    await page.waitForURL("**/auth/login", { timeout: 10_000 });
    await expect(page).toHaveURL(/\/auth\/login/);
  });

  test("opens Customers and CRM from Apps after signup", async ({ page }) => {
    await page.goto("/auth/signup");
    await page.fill(
      selectors.auth.signupEmailInput,
      `e2e-signup-${crypto.randomUUID()}@example.test`
    );
    await page.fill(selectors.auth.signupPasswordInput, "SignupTest123!");
    await page.getByLabel("Full name", { exact: true }).fill("CRM Test Owner");
    await page.click(selectors.auth.signupSubmitButton);

    await expect(page).toHaveURL(/\/onboarding(?:\?|$)/);
    await page.fill(selectors.workspace.onboardingName, "Sample Sales Team");
    await page.click(selectors.workspace.onboardingNext);
    await page.fill(selectors.workspace.onboardingLegalName, "Sample Sales Team LLC");
    await page.fill(selectors.workspace.onboardingAddress, "123 Main St");
    await page.fill(selectors.workspace.onboardingCity, "Berlin");
    await page.fill(selectors.workspace.onboardingPostal, "10115");
    await page.click(selectors.workspace.onboardingNext);
    await page.click(selectors.workspace.onboardingSubmit);
    await expect(page).toHaveURL(/\/dashboard(?:\?|$)/);

    await page.goto("/apps");
    const customers = page.getByRole("button", { name: "Open: Customers" });
    const crm = page.getByRole("button", { name: "Open: CRM" });
    await expect(customers).toBeVisible();
    await expect(crm).toBeVisible();
    await crm.focus();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/crm\/deals(?:\?|$)/);
    await expect(page.getByRole("heading", { name: "Deals", exact: true })).toBeVisible();
    await page.goto("/apps");
    await customers.click();
    await expect(page).toHaveURL(/\/customers(?:\?|$)/);
  });
});
