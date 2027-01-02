import { expect, type Page, type TestInfo } from "@playwright/test";
import { HiringCommandSchema, type HiringRegister, type HiringCommand } from "@corely/contracts";
import { legacyInvoiceTransport } from "../invoice-links/legacy-invoice-fixture";
import { shellConfig } from "../../../../packages/web-shared/testkit/workspace-config-fixture";

export function register(): HiringRegister {
  return {
    canManage: true,
    canHandoff: false,
    retentionDays: 30,
    members: [
      { id: "user-a", name: "Alex Example" },
      { id: "user-b", name: "Kim Nguyen" },
    ],
    openings: [
      {
        id: "opening-a",
        version: 1,
        title: "Studio coordinator",
        ownerId: "user-a",
        managerId: "user-b",
        status: "open",
        stages: ["applied", "screening", "interview", "final"],
      },
    ],
    candidates: [
      {
        id: "candidate-a",
        version: 1,
        openingId: "opening-a",
        name: "Jamie Taylor",
        email: "jamie@example.invalid",
        phone: "+1 202 555 0146",
        source: "Referral",
        notes: "Available on Tuesdays.",
        documents: [],
        stage: "applied",
        interviews: [],
        history: [],
        decision: null,
        retentionAt: null,
        staffId: null,
      },
    ],
  };
}

export async function hiring(
  page: Page,
  data: HiringRegister,
  language: "en" | "de" | "vi" = "en"
) {
  await legacyInvoiceTransport(page.context());
  await page.route(
    (url) => url.pathname.startsWith("/api/") && url.pathname.endsWith("/config"),
    (route) => {
      const config = shellConfig("hr");
      config.workspaceId = "workspace-a";
      config.navigation.groups[0].items = [
        {
          id: "hiring",
          label: "Hiring",
          labelKey: "nav.hiring",
          route: "/hiring",
          section: "team",
          icon: "Users",
          order: 10,
        },
      ];
      return route.fulfill({ json: config });
    }
  );
  await page.addInitScript(
    (locale) => localStorage.setItem("Corely One ERP-language", locale),
    language
  );
  const api = {
    status: 200,
    beforeRead: Promise.resolve(),
    commands: [] as HiringCommand[],
    onCommand: (_command: HiringCommand): { id: string } | number => 500,
  };
  await page.route("**/api/hiring", async (route) => {
    expect(route.request().headers()["x-workspace-id"]).toBe("workspace-a");
    await api.beforeRead;
    return route.fulfill({
      status: api.status,
      json: api.status === 200 ? data : { message: "Synthetic read error" },
    });
  });
  await page.route("**/api/hiring/commands", async (route) => {
    const request = route.request();
    expect(request.method()).toBe("POST");
    expect(request.headers()["x-workspace-id"]).toBe("workspace-a");
    expect(request.headers()["x-idempotency-key"]).toBeTruthy();
    const command = HiringCommandSchema.parse(request.postDataJSON());
    api.commands.push(command);
    const result = api.onCommand(command);
    return route.fulfill(
      typeof result === "number"
        ? {
            status: result,
            json:
              result === 409
                ? {
                    code: "Hiring:STALE_VERSION",
                    message: "Reload this record before making changes",
                  }
                : { message: "Synthetic command error" },
          }
        : { json: result }
    );
  });
  return api;
}

export async function capture(page: Page, info: TestInfo, name: string) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  await page.screenshot({
    path: info.outputPath(name + ".png"),
    animations: "disabled",
    fullPage: true,
  });
}
