import type {
  FinanceFollowUpAction,
  FinanceFollowUpItem,
  FinanceFollowUpSettings,
} from "@corely/contracts";
import { expect, test } from "@playwright/test";
import { legacyInvoiceTransport } from "../invoice-links/legacy-invoice-fixture";

const path = "/api/finance-inbox/follow-ups";
const now = "2026-03-08T11:00:00.000Z";
const rule = { offsetDays: 0, recipientRole: "ACCOUNTANT" as const, recipientUserId: "user-b" };
const settings: FinanceFollowUpSettings = {
  version: 1,
  active: true,
  timeZone: "America/New_York",
  quietHours: { from: "22:00", until: "07:00" },
  rules: { REVIEW: rule, PAYMENT: rule, CREDIT: rule },
  channels: ["IN_APP", "EXTERNAL_DRAFT"],
  maximumAttempts: 2,
  repeatAfterHours: 24,
};

test("keeps the filters usable while loading and recovers from an error with reduced motion", async ({
  context,
  page,
}) => {
  await legacyInvoiceTransport(context);
  await page.emulateMedia({ reducedMotion: "reduce" });
  let release = () => {};
  const delayed = new Promise<void>((resolve) => {
    release = resolve;
  });
  let fail = false;
  await context.route(
    (url) => url.pathname === path,
    async (route) => {
      await delayed;
      if (fail) {
        await route.fulfill({ status: 503, json: { message: "Synthetic temporary outage" } });
        return;
      }
      await route.fulfill({
        json: {
          items: [],
          nextCursor: null,
          canManage: false,
          settings: null,
          remindersActive: false,
          externalDraftsAvailable: false,
        },
      });
    }
  );
  await page.goto("/finance/follow-ups");
  await expect(page.getByRole("heading", { name: "Finance follow-ups" })).toBeVisible();
  await expect(
    page.getByRole("status").filter({ hasText: "Loading finance follow-ups" })
  ).toHaveCount(1);
  const skeleton = page.locator('.animate-pulse[aria-hidden="true"]').first();
  await expect(skeleton).toHaveCSS("animation-name", "none");
  await page.getByLabel("Follow-up status").focus();
  await expect(page.getByLabel("Follow-up status")).toBeFocused();
  release();
  await expect(
    page.getByRole("heading", { name: "No follow-ups match these filters." })
  ).toBeVisible();
  fail = true;
  await page.getByLabel("Follow-up status").selectOption("RESOLVED");
  await expect(
    page.getByRole("alert").filter({ hasText: "Follow-ups could not be loaded." })
  ).toBeVisible({ timeout: 15_000 });
  fail = false;
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(
    page.getByRole("heading", { name: "No follow-ups match these filters." })
  ).toBeVisible();
});

test("snoozes an overdue item, confirms a draft, and shows the resolved filter", async ({
  context,
  page,
}, info) => {
  await legacyInvoiceTransport(context);
  const commands: FinanceFollowUpAction[] = [];
  let item: FinanceFollowUpItem = {
    reference: { kind: "RECORD", source: "VENDOR_BILL", id: "synthetic-bill", purpose: "PAYMENT" },
    label: "Sample invoice B-0024",
    sourceRevision: "synthetic-revision",
    version: 1,
    state: "DUE",
    dueOn: "2026-03-07",
    nextReminderAt: now,
    snoozedUntil: null,
    attempts: 0,
    canAct: true,
    canTrack: false,
    recipientUserId: "user-b",
    history: [],
  };
  await context.route(
    (url) => url.pathname === "/api/workspaces/workspace-a/members",
    (route) =>
      route.fulfill({
        json: {
          members: [
            {
              membershipId: "sample-membership",
              workspaceId: "workspace-a",
              userId: "user-b",
              role: "ACCOUNTANT",
              status: "ACTIVE",
              name: "Morgan Example",
            },
          ],
        },
      })
  );
  await context.route(
    (url) => url.pathname === path,
    (route) => {
      const filter = new URL(route.request().url()).searchParams.get("state");
      const resolved = {
        ...item,
        label: "Sample invoice B-0020",
        reference: { ...item.reference, id: "resolved-bill" },
        state: "RESOLVED",
      canAct: false,
        snoozedUntil: null,
        nextReminderAt: null,
      };
      return route.fulfill({
        json: {
          items:
            filter === "RESOLVED" ? [resolved] : !filter || filter === item.state ? [item] : [],
          nextCursor: null,
          canManage: true,
          settings,
          remindersActive: true,
          externalDraftsAvailable: true,
        },
      });
    }
  );
  await context.route(
    (url) => url.pathname === `${path}/actions`,
    (route) => {
      const action = route.request().postDataJSON() as FinanceFollowUpAction;
      expect(route.request().headers()["x-idempotency-key"]).toBeTruthy();
      expect(route.request().headers()["x-workspace-id"]).toBe("workspace-a");
      commands.push(action);
      if (action.action === "SNOOZE") {
        item = {
          ...item,
          version: item.version + 1,
          state: "SNOOZED",
          snoozedUntil: action.until,
          nextReminderAt: "2099-03-10T13:00:00.000Z",
          history: [{ action: "SNOOZE", reason: action.reason, at: now }],
        };
      }
      return route.fulfill({
        json: {
          item,
          draft: action.action === "DRAFT_EXTERNAL" ? "Please share an update." : null,
        },
      });
    }
  );

  await page.goto("/finance/follow-ups");
  await expect(page.getByRole("heading", { name: "Finance follow-ups" })).toBeVisible();
  await expect(page.getByRole("link", { name: item.label })).toHaveAttribute(
    "href",
    "/purchasing/vendor-bills/synthetic-bill"
  );
  await expect(page.getByText("Assigned to Morgan Example")).toBeVisible();
  await page.screenshot({ path: info.outputPath("due.png"), fullPage: true });

  await page.getByRole("button", { name: "Snooze", exact: true }).click();
  const snooze = page.locator("form").filter({ has: page.getByLabel("Snooze date") });
  await snooze.getByLabel("Snooze date").fill("2099-03-10");
  await snooze.getByLabel("Reason").fill("Awaiting the scheduled review.");
  await snooze.getByRole("button", { name: "Snooze", exact: true }).click();
  await expect(page.getByText("Snoozed until 2099-03-10")).toBeVisible();
  expect(commands[0]).toMatchObject({ action: "SNOOZE", version: 1, until: "2099-03-10" });
  await page.getByLabel("Follow-up status").selectOption("SNOOZED");
  await page.getByText("Follow-up history", { exact: true }).click();
  await expect(page.getByText("Awaiting the scheduled review.")).toBeVisible();
  await page.screenshot({ path: info.outputPath("snoozed.png"), fullPage: true });

  await page.getByRole("button", { name: "Create external draft" }).click();
  const draft = page
    .locator("form")
    .filter({ has: page.getByLabel("Confirm creating a draft for manual review") });
  await draft.getByRole("button", { name: "Create external draft" }).click();
  expect(commands).toHaveLength(1);
  await draft.getByLabel("Confirm creating a draft for manual review").check();
  await draft.getByRole("button", { name: "Create external draft" }).click();
  await expect(page.getByLabel("Draft message")).toHaveValue("Please share an update.");
  expect(commands[1]).toMatchObject({ action: "DRAFT_EXTERNAL", version: 2, confirmed: true });

  await page.getByLabel("Follow-up status").selectOption("RESOLVED");
  await expect(page.getByRole("link", { name: "Sample invoice B-0020" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Snooze" })).toHaveCount(0);
  await page.screenshot({ path: info.outputPath("resolved.png"), fullPage: true });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
    page.viewportSize()?.width ?? 0
  );
});

test("keeps actions off read-only rows and scopes cursors to URL filters", async ({
  context,
  page,
}) => {
  await legacyInvoiceTransport(context);
  const reads: { state: string | null; cursor: string | null }[] = [];
  await context.route(
    (url) => url.pathname === path,
    (route) => {
      const query = new URL(route.request().url()).searchParams;
      const state = query.get("state");
      const cursor = query.get("cursor");
      reads.push({ state, cursor });
      const label = cursor
        ? "Later resolved item"
        : state === "RESOLVED"
          ? "First resolved item"
          : "Read-only bill";
      return route.fulfill({
        json: {
          items: [
            {
              reference: {
                kind: "RECORD",
                source: "VENDOR_BILL",
                id: "read-only",
                purpose: "PAYMENT",
              },
              label,
              sourceRevision: "synthetic",
              version: 1,
              state,
              dueOn: "2026-03-07",
              nextReminderAt: null,
              snoozedUntil: null,
              attempts: 0,
              canAct: false,
              canTrack: false,
              recipientUserId: null,
              history: [],
            },
          ],
          nextCursor: state === "RESOLVED" && !cursor ? "resolved-continuation" : null,
          canManage: false,
          settings: null,
          remindersActive: true,
          externalDraftsAvailable: true,
        },
      });
    }
  );
  await page.goto("/finance/follow-ups?state=DUE");
  await expect(page.getByRole("link", { name: "Read-only bill" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Snooze" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Create external draft" })).toHaveCount(0);
  await page.getByLabel("Follow-up status").selectOption("RESOLVED");
  await expect(page.getByRole("link", { name: "First resolved item" })).toBeVisible();
  await page.getByRole("button", { name: "Next", exact: true }).click();
  await expect(page.getByRole("link", { name: "Later resolved item" })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole("link", { name: "Read-only bill" })).toBeVisible();
  expect(reads).toContainEqual({ state: "RESOLVED", cursor: "resolved-continuation" });
  expect(reads).not.toContainEqual({ state: "DUE", cursor: "resolved-continuation" });
});
