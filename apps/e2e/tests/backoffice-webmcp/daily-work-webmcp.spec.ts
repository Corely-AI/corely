import { chromium, expect, test, type BrowserContext, type Page } from "@playwright/test";
import type { DailyWorkToolResult, EmployeeTask, WorkspaceDto } from "@corely/contracts";
import { legacyInvoiceTransport } from "../invoice-links/legacy-invoice-fixture";

const taskId = "4122b4e9-e54a-49cd-9f5e-bb4f6476ca47";
const date = "2026-11-29T09:30:00.000Z";
const task: EmployeeTask = {
  id: taskId,
  workspaceId: "workspace-a",
  title: "Check opening supplies",
  status: "OPEN",
  ownerStaffId: "21709d72-209c-4170-8116-b71151971e28",
  ownerName: "Alex Example",
  dueAt: null,
  completedAt: null,
  ownerArchived: false,
  version: 1,
  createdAt: date,
  updatedAt: date,
};
const summary: DailyWorkToolResult = {
  tasks: [
    {
      id: taskId,
      title: task.title,
      status: task.status,
      sourceUrl: "https://app.corely.one/tasks?workspaceId=workspace-a&task=" + taskId,
      updatedAt: date,
      dueAt: null,
    },
  ],
  retrievedAt: "2026-11-29T10:00:00.000Z",
  truncated: false,
};
const toolName = "daily_work_list_tasks";
const toggleName = "Allow browser task lookup";

function workspace(suffix: "a" | "b"): WorkspaceDto {
  return {
    id: "workspace-" + suffix,
    name: suffix === "a" ? "Linden studio" : "River studio",
    kind: "COMPANY",
    legalEntityId: "legal-" + suffix,
    onboardingStatus: "DONE",
    createdAt: date,
    updatedAt: date,
  };
}

function fixtureGate() {
  let release = () => {};
  const wait = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { wait, release };
}

async function configureFixture(context: BrowserContext) {
  await legacyInvoiceTransport(context);
  await context.addInitScript(() => localStorage.setItem("Corely One ERP-language", "en"));
  let allowed = true;
  let failList = false;
  let responseGate: ReturnType<typeof fixtureGate> | undefined;
  let listGate: ReturnType<typeof fixtureGate> | undefined;
  let bodyReads = 0;
  let accessReads = 0;

  await context.route("**/api/workspaces", (route) =>
    route.fulfill({ json: { workspaces: [workspace("a"), workspace("b")] } })
  );
  await context.route("**/api/auth/logout", (route) => route.fulfill({ status: 204 }));
  await context.route(
    (url) => url.pathname === "/api/tasks",
    async (route) => {
      if (listGate) {
        await listGate.wait;
      }
      if (failList) {
        return route.fulfill({ status: 503, json: {} });
      }
      const items = route.request().headers()["x-workspace-id"] === "workspace-a" ? [task] : [];
      return route.fulfill({
        json: {
          items,
          page: 1,
          pageSize: 20,
          total: items.length,
          capabilities: { manage: false, completeOwn: true },
        },
      });
    }
  );
  await context.route("**/api/tasks/tool-lookup/access", (route) => {
    accessReads++;
    return route.fulfill({ json: { allowed } });
  });
  await context.route("**/api/tasks/tool-lookup", async (route) => {
    bodyReads++;
    expect(route.request().headers()["x-workspace-id"]).toBe("workspace-a");
    expect(route.request().postDataJSON()).toEqual({ status: "OPEN" });
    if (!allowed) {
      return route.fulfill({ status: 403, json: { message: "Internal denial fixture" } });
    }
    if (responseGate) {
      await responseGate.wait;
    }
    return route.fulfill({ json: summary });
  });

  return {
    bodyReads: () => bodyReads,
    accessReads: () => accessReads,
    deny: () => {
      allowed = false;
    },
    delayResponse: () => {
      responseGate = fixtureGate();
      return responseGate.release;
    },
    delayList: () => {
      listGate = fixtureGate();
      return listGate.release;
    },
    failList: () => {
      failList = true;
    },
    recoverList: () => {
      failList = false;
    },
  };
}

type InspectorTool = {
  name: string;
  frameId: string;
  annotations?: { readOnly: boolean; untrustedContent: boolean };
};
type InspectorResult = {
  invocationId: string;
  status: "Completed" | "Error" | "Canceled";
  output?: unknown;
  errorText?: string;
};

async function inspectTools(page: Page) {
  const session = await page.context().newCDPSession(page);
  const tools = new Map<string, InspectorTool>();
  const responses = new Map<string, InspectorResult>();
  session.on("WebMCP.toolsAdded", ({ tools: added }: { tools: InspectorTool[] }) => {
    for (const tool of added) {
      tools.set(tool.name, tool);
    }
  });
  session.on("WebMCP.toolsRemoved", ({ tools: removed }: { tools: InspectorTool[] }) => {
    for (const tool of removed) {
      tools.delete(tool.name);
    }
  });
  session.on("WebMCP.toolResponded", (response: InspectorResult) => {
    responses.set(response.invocationId, response);
  });
  await session.send("WebMCP.enable");
  return {
    names: () => [...tools.keys()],
    async invoke(input: Record<string, unknown>) {
      const tool = tools.get(toolName);
      if (!tool) {
        throw new Error("Expected the browser inspector to discover Daily Work");
      }
      const response = await session.send("WebMCP.invokeTool", {
        frameId: tool.frameId,
        toolName,
        input,
      });
      await expect.poll(() => responses.has(response.invocationId)).toBe(true);
      return responses.get(response.invocationId)!;
    },
  };
}

test("native Chrome discovers and invokes one opt-in tool and revokes it across scope changes", async ({
  page,
  context,
  browser,
}, testInfo) => {
  const fixture = await configureFixture(context);
  const inspector = await inspectTools(page);
  await page.goto("/tasks", { waitUntil: "domcontentloaded" });
  const toggle = page.getByRole("button", { name: toggleName });
  await expect(page.getByText(task.title)).toBeVisible();
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  expect(inspector.names()).toEqual([]);
  expect(fixture.bodyReads()).toBe(0);

  await toggle.focus();
  await expect(toggle).toBeFocused();
  await page.keyboard.press("Space");
  await expect(page.getByText("Browser task lookup is on.")).toBeVisible();
  await expect(toggle).toBeFocused();
  await expect.poll(inspector.names).toEqual([toolName]);
  const reply = await inspector.invoke({});
  expect(reply).toMatchObject({ status: "Completed", output: summary });
  expect(await inspector.invoke({ workspaceId: "workspace-b" })).toMatchObject({ status: "Error" });
  expect(fixture.bodyReads()).toBe(1);
  await page.screenshot({ path: testInfo.outputPath("desktop-enabled.png") });
  await testInfo.attach("native-inspector", {
    body: JSON.stringify(
      {
        chrome: browser.version(),
        discovered: inspector.names(),
        status: reply.status,
        output: reply.output,
      },
      null,
      2
    ),
    contentType: "application/json",
  });

  const release = fixture.delayResponse();
  try {
    const delayed = inspector.invoke({});
    await expect.poll(fixture.bodyReads).toBe(2);
    await page.getByTestId("workspace-switcher-trigger").filter({ visible: true }).click();
    await page.getByTestId("workspace-option-workspace-b").click();
    await expect(page.getByRole("heading", { name: "No tasks here yet" })).toBeVisible();
    await expect(toggle).toHaveAttribute("aria-pressed", "false");
    await expect.poll(inspector.names).toEqual([]);
    const canceled = await delayed;
    expect(canceled.status).not.toBe("Completed");
    expect(canceled.output).toBeUndefined();
  } finally {
    release();
  }

  await toggle.click();
  await expect.poll(inspector.names).toEqual([toolName]);
  await page.locator('aside a[href="/apps"]:visible').click();
  await expect(page).toHaveURL(/\/apps$/);
  await expect.poll(inspector.names).toEqual([]);
  await page.goBack();
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  await toggle.click();
  await expect.poll(inspector.names).toEqual([toolName]);
  await page.getByRole("button", { name: /Alex Example River studio/ }).click();
  await page.getByTestId("logout").click();
  await expect(page).toHaveURL(/\/auth\/login/);
  await expect.poll(inspector.names).toEqual([]);
  await expect(toggle).toHaveCount(0);
});

test("the German mobile opt-in yields to permission changes and ordinary task errors", async ({
  page,
  context,
}, testInfo) => {
  const fixture = await configureFixture(context);
  const inspector = await inspectTools(page);
  await page.setViewportSize({ width: 390, height: 844 });
  const releaseList = fixture.delayList();
  try {
    await page.goto("/tasks?lang=de", { waitUntil: "domcontentloaded" });
    await expect(
      page.getByRole("status").filter({ hasText: "Tagesarbeit wird geladen…" })
    ).toHaveCount(1);
  } finally {
    releaseList();
  }
  const toggle = page.getByRole("button", { name: "Aufgabenabfrage im Browser erlauben" });
  await expect(page.getByRole("heading", { name: "Tagesarbeit" })).toBeVisible();
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  await page.screenshot({ path: testInfo.outputPath("mobile-opt-in-de.png") });
  await toggle.click();
  await expect.poll(inspector.names).toEqual([toolName]);
  fixture.deny();
  const denied = await inspector.invoke({});
  expect(denied.status).toBe("Error");
  expect(denied.output).toBeUndefined();
  expect(JSON.stringify(denied)).not.toContain("Internal denial fixture");
  await expect.poll(inspector.names).toEqual([]);
  await expect(toggle).toHaveCount(0);
  await expect(page.getByText(task.title)).toBeVisible();

  fixture.failList();
  await page.reload();
  await expect(page.getByRole("heading", { name: "Tagesarbeit" })).toBeVisible();
  const message = page.getByRole("alert");
  await expect(message).toBeVisible();
  fixture.recoverList();
  await message.getByRole("button").click();
  await expect(page.getByText(task.title)).toBeVisible();
  await expect(toggle).toHaveCount(0);
});

test("Chrome without WebMCP keeps ordinary Daily Work available", async ({ baseURL }) => {
  const browser = await chromium.launch({
    channel: "chrome",
    args: ["--disable-blink-features=WebMCP,WebMCPTesting"],
  });
  try {
    const context = await browser.newContext({ baseURL });
    const fixture = await configureFixture(context);
    const page = await context.newPage();
    await page.goto("/tasks", { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("heading", { name: "Daily Work" })).toBeVisible();
    await expect(page.getByText(task.title)).toBeVisible();
    await expect(page.getByRole("button", { name: toggleName })).toHaveCount(0);
    expect(fixture.accessReads()).toBe(0);
  } finally {
    await browser.close();
  }
});
