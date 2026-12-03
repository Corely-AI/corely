import type { Page } from "@playwright/test";

export async function changeMobileLanguage(
  page: Page,
  from: "EN" | "DE" | "VI",
  to: "Deutsch" | "Tiếng Việt" | "English"
) {
  await page.getByRole("button", { name: "Open navigation", exact: true }).click();
  await page.getByRole("button", { name: new RegExp("^" + from + " ") }).click();
  await page.getByRole("menuitem", { name: to, exact: true }).click();
  await page.keyboard.press("Escape");
}
