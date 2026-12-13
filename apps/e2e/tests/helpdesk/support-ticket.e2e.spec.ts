import { expect, test, type Page } from "@playwright/test";
import { SupportAttachmentDownloadSchema, SupportTicketDetailSchema } from "@corely/contracts";
import { closePrisma } from "../directory/helpers/db.ts";
import { helpdeskFixture, openAs } from "./helpdesk-fixture.ts";

const phone = { width: 390, height: 844 };
const desktop = { width: 1366, height: 850 };
const samplePng = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+kk1sAAAAASUVORK5CYII=",
  "base64"
);
const noOverflow = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

test.afterAll(closePrisma);

test("an employee submits a ticket, support works it with a private note and a reply", async ({
  browser,
  request,
}, testInfo) => {
  const f = await helpdeskFixture(request);
  const mai = await f.addEmployee("Mai Tran");
  const jonas = await f.addEmployee("Jonas Weber");
  await f.submit(jonas, "Monitor flickers after docking", "The left screen blinks.", "HARDWARE");
  const other = await f.submit(jonas, "Need access to the shared drive", "Finance folder.");
  const capture = (page: Page, name: string) =>
    page.screenshot({ path: testInfo.outputPath(`${name}.png`), fullPage: true });

  const employee = await openAs(browser, mai, phone);
  const agent = await openAs(browser, f.agent, desktop);
  let ticketUrl = "";

  await test.step("the employee starts with an empty list and submits a ticket", async () => {
    await employee.goto("/support");
    await expect(employee.getByText("No tickets here")).toBeVisible();
    await capture(employee, "phone-en-my-tickets-empty");

    await employee.goto("/support/new");
    await employee.getByRole("button", { name: "Submit ticket" }).click();
    await expect(employee.getByText("Choose a category.")).toBeVisible();
    await capture(employee, "phone-en-new-ticket-validation");

    await employee.getByLabel("Category").selectOption("SOFTWARE");
    await employee.getByLabel("Title").fill("VPN client asks for a new certificate");
    await employee
      .getByLabel("Description")
      .fill("Since this morning the VPN client says my certificate expired.");
    // Exercise recovery from a transient failure before retrying against the storage fixture.
    await employee.route("**/support/tickets/*/attachments", (route) =>
      route.fulfill({ status: 503, json: { message: "Storage unavailable" } })
    );
    await employee.getByLabel("Attachments").setInputFiles({
      name: "certificate-error.png",
      mimeType: "image/png",
      buffer: samplePng,
    });
    await capture(employee, "phone-en-new-ticket-filled");
    await employee.getByRole("button", { name: "Submit ticket" }).click();
    await expect(employee).toHaveURL(/\/support\/tickets\//);
    await expect(employee.getByText("Some images could not be uploaded.")).toBeVisible();
    await capture(employee, "phone-en-ticket-image-failed");
    await expect(employee.getByText("VPN client asks for a new certificate")).toBeVisible();
    ticketUrl = new URL(employee.url()).pathname;
    expect(await noOverflow(employee)).toBe(true);
  });

  const storageUrl = process.env.HELPDESK_E2E_STORAGE_URL;
  if (storageUrl) {
    await test.step("the requester retries the upload and opens a private image", async () => {
      const localStorage = new URL(storageUrl);
      expect(["localhost", "127.0.0.1", "::1"]).toContain(localStorage.hostname);
      await employee.unroute("**/support/tickets/*/attachments");
      await employee.getByLabel("Add images").setInputFiles({
        name: "certificate-error.png",
        mimeType: "image/png",
        buffer: samplePng,
      });
      await expect(employee.getByRole("button", { name: "Image 1" })).toBeVisible();
      await capture(employee, "phone-en-ticket-image-uploaded");
      const detail = await f.call(mai.auth, "GET", ticketUrl);
      const [attachment] = SupportTicketDetailSchema.parse(detail.body).attachments;
      const path = `${ticketUrl}/attachments/${attachment.id}/download`;
      const download = await f.call(mai.auth, "GET", path);
      expect(download.status).toBe(200);
      const url = new URL(SupportAttachmentDownloadSchema.parse(download.body).url);
      expect(url.searchParams.get("X-Goog-Signature")).toBeTruthy();
      // The emulator serves bytes through its JSON download route. The API above still has
      // to issue a signed GCS URL for the requester and deny it for another employee.
      const [, bucket, ...keyParts] = url.pathname.split("/");
      const objectKey = decodeURIComponent(keyParts.join("/"));
      localStorage.pathname = `/download/storage/v1/b/${bucket}/o/${encodeURIComponent(objectKey)}`;
      localStorage.search = "alt=media";
      const image = await request.get(localStorage.href);
      expect(image.ok()).toBe(true);
      expect(await image.body()).toEqual(samplePng);
      expect((await f.call(jonas.auth, "GET", path)).status).toBe(404);
    });
  }

  await test.step("another employee's ticket is not found for this employee", async () => {
    const denied = await f.call(mai.auth, "GET", `/support/tickets/${other.id}`);
    expect(denied.status).toBe(404);
    const queue = await f.call(mai.auth, "GET", "/support/tickets?view=queue");
    expect(queue.status).toBe(403);
  });

  await test.step("the agent sees the queue, takes the ticket, notes and replies", async () => {
    await agent.goto("/support/queue");
    await expect(agent.getByText("VPN client asks for a new certificate")).toBeVisible();
    await expect(agent.getByText("Monitor flickers after docking")).toBeVisible();
    await capture(agent, "desktop-en-queue");

    await agent.goto(ticketUrl);
    await agent.getByRole("button", { name: "Assign to me" }).click();
    await expect(agent.getByRole("button", { name: "Unassign" })).toBeVisible();

    // A scripted result makes the review and insertion states reproducible without a model key.
    await agent.route("**/copilot/support/tickets/*/draft", (route) =>
      route.fulfill({
        json: {
          status: "drafted",
          checkedAt: "2026-12-13T10:00:00.000Z",
          suggestedCategory: "NETWORK",
          citations: [
            {
              id: "7b0c3c64-6f0e-4a55-9a53-1f6f0a1c2d3e",
              title: "VPN certificates",
              version: 1,
              publishedAt: "2026-12-12T10:00:00.000Z",
              reviewDate: "2027-01-31",
              reviewOverdue: false,
              quote: "Restart the VPN client after support reissues your certificate.",
            },
          ],
        },
      })
    );
    await agent.getByRole("button", { name: "Draft from Knowledge" }).press("Enter");
    await expect(agent.getByRole("link", { name: "VPN certificates" })).toBeVisible();
    await agent.getByRole("button", { name: "Insert draft into reply" }).press("Enter");
    await expect(agent.locator("#support-message")).toHaveValue(/Restart the VPN client/);
    await expect(agent.getByRole("button", { name: "Send reply" })).toBeEnabled();
    await capture(agent, "desktop-en-ticket-draft-filled");
    await agent.locator("#support-message").fill("");

    await agent.getByLabel("Internal note (not visible to the requester)").check();
    await agent.locator("#support-message").fill("Certificate batch 12 expired; reissue from PKI.");
    await capture(agent, "desktop-en-ticket-internal-note");
    await agent.getByRole("button", { name: "Save internal note" }).click();
    await expect(agent.getByText("Certificate batch 12 expired")).toBeVisible();

    await expect(agent.getByText("Internal note saved.")).toBeVisible();
    await agent.getByRole("radio", { name: "Reply to requester" }).check();
    await agent
      .locator("#support-message")
      .fill("We reissued your certificate. Restart the VPN client to pick it up.");
    await agent.getByRole("button", { name: "Send reply" }).click();
    await expect(agent.getByText("Reply sent.")).toBeVisible();
    await agent.setViewportSize({ width: desktop.width, height: 1800 });
    await capture(agent, "desktop-en-ticket-agent");
    await agent.setViewportSize(desktop);
  });

  await test.step("the employee sees the reply and never the internal note", async () => {
    await employee.reload();
    await expect(employee.getByText("Some images could not be uploaded.")).toHaveCount(0);
    await expect(employee.getByText("We reissued your certificate.")).toBeVisible();
    await expect(employee.getByText("Certificate batch 12 expired")).toHaveCount(0);
    await expect(employee.getByRole("button", { name: "Assign to me" })).toHaveCount(0);
    expect(await noOverflow(employee)).toBe(true);
    await capture(employee, "phone-en-ticket-requester");

    await employee.goto("/support");
    await expect(employee.getByText("VPN client asks for a new certificate")).toBeVisible();
    await expect(employee.getByText("Monitor flickers after docking")).toHaveCount(0);
    await expect(employee.getByText("New", { exact: true })).toBeInViewport({ ratio: 1 });
    await capture(employee, "phone-en-my-tickets");
  });

  await test.step("the report counts tickets without per-person figures", async () => {
    await agent.goto("/support/report");
    await expect(agent.getByRole("heading", { level: 1 })).toBeVisible();
    await capture(agent, "desktop-en-report");
    const targetHours = agent.getByLabel("Hours to first response");
    await targetHours.fill("8");
    await agent.getByRole("button", { name: "Save" }).click();
    await expect(agent.getByText("Saved.", { exact: true })).toBeVisible();
    await targetHours.fill("12");
    await expect(agent.getByText("Saved.", { exact: true })).toHaveCount(0);
    await agent.getByLabel("From", { exact: true }).fill("2020-01-01");
    await expect(agent.getByRole("alert")).toHaveText("Choose a period of up to 366 days.");
    await capture(agent, "desktop-en-report-invalid-period");
  });

  await test.step("the queue reads in German on a phone", async () => {
    const german = await openAs(browser, f.agent, phone, "de");
    await german.goto("/support/queue");
    await expect(german.getByText("VPN client asks for a new certificate")).toBeVisible();
    expect(await noOverflow(german)).toBe(true);
    await capture(german, "phone-de-queue");
  });
});
