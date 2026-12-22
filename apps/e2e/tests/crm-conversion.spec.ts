import { randomUUID } from "node:crypto";
import type { LeadDto } from "@corely/contracts";
import { test, expect } from "./fixtures.ts";
import { selectors } from "../utils/selectors.ts";
import { selectCrmOption } from "../utils/crm-select.ts";
const apiUrl = process.env.API_URL ?? "http://localhost:3000";

test.use({ actionTimeout: 15_000, navigationTimeout: 25_000 });

test("converts leads from the signed-in board with and without a deal", async ({
  page,
  request,
  testData,
  hostAdminData,
}, testInfo) => {
  test.setTimeout(180_000);
  const hostLogin = await request.post(`${apiUrl}/auth/login`, {
    data: { email: hostAdminData.user.email, password: hostAdminData.user.password },
  });
  expect(hostLogin.ok()).toBe(true);
  const host = (await hostLogin.json()) as { accessToken: string };
  const hostHeaders = { Authorization: `Bearer ${host.accessToken}` };
  const tenantPath = `${apiUrl}/platform/tenants/${testData.tenant.id}`;
  const enabled = await request.patch(`${tenantPath}/apps/crm`, {
    headers: hostHeaders,
    data: { enabled: true },
  });
  expect(enabled.ok()).toBe(true);
  await page.goto(`/auth/login?tenant=${encodeURIComponent(testData.tenant.id)}`);
  await page.locator(selectors.auth.loginEmailInput).fill(testData.user.email);
  await page.locator(selectors.auth.loginPasswordInput).fill(testData.user.password);
  await page.locator(selectors.auth.loginSubmitButton).click();
  await page.waitForURL("**/dashboard");
  const headers = await page.evaluate(() => ({
    Authorization: `Bearer ${localStorage.getItem("accessToken")}`,
    "X-Workspace-Id": localStorage.getItem("corely-active-workspace") ?? "",
  }));
  const contactResponse = await request.post(`${apiUrl}/crm/identities`, {
    headers,
    data: {
      displayName: "Mira Chen",
      firstName: "Mira",
      lastName: "Chen",
      kind: "INDIVIDUAL",
      email: "mira@example.test",
      phone: "+49305550142",
    },
  });
  expect(contactResponse.ok()).toBe(true);
  const contact = (await contactResponse.json()) as { id: string };
  const companyResponse = await request.post(`${apiUrl}/crm/identities`, {
    headers,
    data: { displayName: "Canal Books", kind: "ORGANIZATION" },
  });
  expect(companyResponse.ok()).toBe(true);
  const company = (await companyResponse.json()) as { id: string };
  const leadResponse = await request.post(`${apiUrl}/crm/leads`, {
    headers,
    data: {
      firstName: "Mira",
      lastName: "Chen",
      email: "mira@example.test",
      companyName: "Canal Books",
    },
  });
  expect(leadResponse.ok()).toBe(true);
  const { lead } = (await leadResponse.json()) as { lead: LeadDto };
  const siblingResponse = await request.post(`${apiUrl}/crm/leads`, {
    headers,
    data: { title: "Another Mira inquiry", personId: contact.id },
  });
  expect(siblingResponse.ok()).toBe(true);
  const { lead: sibling } = (await siblingResponse.json()) as { lead: LeadDto };
  const board = "/crm/leads?view=board&lang=en";
  const card = (id: string) => page.getByTestId(`crm-lead-board-card-${id}`);
  const action = card(lead.id).getByRole("button", { name: "Convert lead", exact: true });
  const dialog = page.getByRole("dialog", { name: "Convert lead", exact: true });
  const done = page.getByRole("dialog", { name: "Lead converted", exact: true });
  await page.goto(board);
  await action.focus();
  await page.keyboard.press("Enter");
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(action).toBeFocused();
  await expect(card(lead.id)).toBeVisible();
  await action.click();
  await dialog.getByRole("button", { name: "Mira Chen", exact: true }).click();
  await selectCrmOption(
    page,
    dialog.getByLabel("Company (optional)", { exact: true }),
    "Canal Books"
  );
  await dialog.getByLabel("Create a deal", { exact: true }).uncheck();
  await page.setViewportSize({ width: 1440, height: 900 });
  const desktop = testInfo.outputPath("conversion-desktop.png");
  await page.screenshot({ path: desktop });
  await testInfo.attach("conversion-desktop", { path: desktop, contentType: "image/png" });
  await page.setViewportSize({ width: 390, height: 844 });
  await dialog
    .getByRole("button", { name: "Use selected record", exact: true })
    .scrollIntoViewIfNeeded();
  const mobile = testInfo.outputPath("conversion-mobile.png");
  await page.screenshot({ path: mobile });
  await testInfo.attach("conversion-mobile", { path: mobile, contentType: "image/png" });
  const relinked = await request.post(`${apiUrl}/crm/leads/${lead.id}/links`, {
    headers,
    data: {
      title: "Mira's book order",
      personId: contact.id,
      companyId: company.id,
      linkVersion: lead.linkVersion,
      idempotencyKey: randomUUID(),
    },
  });
  expect(relinked.ok()).toBe(true);
  await dialog.getByRole("button", { name: "Use selected record", exact: true }).click();
  await expect(dialog.getByRole("status")).toContainText("The lead’s links changed");
  await expect(dialog.getByRole("link", { name: "Mira Chen", exact: true })).toBeVisible();
  await expect(dialog.getByRole("link", { name: "Canal Books", exact: true })).toBeVisible();
  await expect(dialog.getByLabel("Create a deal", { exact: true })).not.toBeChecked();
  const useSelected = dialog.getByRole("button", { name: "Use selected record", exact: true });
  await expect(useSelected).toBeEnabled();

  let releaseRefresh = () => {};
  const refreshGate = new Promise<void>((resolve) => {
    releaseRefresh = resolve;
  });
  const leadsPath = "**/crm/leads";
  await page.route(leadsPath, async (route) => {
    await refreshGate;
    await route.continue();
  });
  const refetch = page.waitForRequest(
    (req) => req.url().endsWith("/crm/leads") && req.method() === "GET"
  );
  const converted = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname.endsWith(`/crm/leads/${lead.id}/convert-without-deal`) &&
      response.request().method() === "POST"
  );
  try {
    await useSelected.click();
    const result = await converted;
    await refetch;
    expect(result.ok()).toBe(true);
    expect(await result.json()).toMatchObject({
      deal: null,
      contact: { id: contact.id },
      company: { id: company.id },
    });
    await expect(done.getByRole("link", { name: "Open deal", exact: true })).toHaveCount(0);
    await expect(done.getByRole("link", { name: "Open company", exact: true })).toHaveAttribute(
      "href",
      `/crm/companies/${company.id}`
    );
    await expect(page).toHaveURL(/\/crm\/leads\?view=board/);
    const contactLink = done.getByRole("link", { name: "Mira Chen", exact: true });
    await expect(contactLink).toHaveAttribute("href", `/crm/contacts/${contact.id}`);
    await done.getByRole("button", { name: "Back to board" }).click();
    await expect(done).toBeHidden();
    await expect(page.getByTestId("crm-leads-header")).toBeFocused();
  } finally {
    releaseRefresh();
    await page.unrouteAll({ behavior: "wait" });
  }
  await expect(card(lead.id)).toHaveCount(0);
  await expect(card(sibling.id)).toBeVisible();
  await page.setViewportSize({ width: 1280, height: 850 });
  const showClosed = page.getByRole("checkbox", { name: "Show closed leads" });
  await showClosed.click();
  await expect(showClosed).toBeChecked();
  await expect(card(lead.id)).toBeVisible();
  await expect(card(lead.id).getByRole("button", { name: "Convert lead" })).toHaveCount(0);
  const history = await request.get(`${apiUrl}/crm/leads/history/${contact.id}`, { headers });
  expect(history.ok()).toBe(true);
  expect(await history.json()).toMatchObject({
    leads: expect.arrayContaining([
      expect.objectContaining({ id: lead.id, status: "CONVERTED" }),
      expect.objectContaining({ id: sibling.id, status: "NEW" }),
    ]),
    deals: [],
  });
  await page.goto(`/crm/contacts/${contact.id}`);
  await expect(page.getByRole("heading", { name: "Mira Chen", exact: true })).toBeVisible({
    timeout: 20_000,
  });
  await expect(page.locator(`a[href="/crm/leads/${lead.id}"]`)).toBeVisible();
  await page.setViewportSize({ width: 1280, height: 850 });
  const sales = page.getByRole("heading", { name: "Sales history" }).locator("..").locator("..");
  await testInfo.attach("sales-history", {
    body: await sales.screenshot({ path: testInfo.outputPath("history.png") }),
    contentType: "image/png",
  });
  await page.getByRole("link", { name: "New lead", exact: true }).click();
  await expect(page.getByTestId("crm-lead-email")).toHaveValue("mira@example.test");
  await page.getByLabel("Lead title", { exact: true }).fill("Repeat inquiry");
  await page.locator("#find-ORGANIZATION").fill("Canal");
  await page.getByRole("button", { name: "Canal Books", exact: true }).click();
  await expect(page.getByRole("link", { name: "Canal Books", exact: true })).toBeVisible();
  await testInfo.attach("new-linked-lead", {
    body: await page
      .getByTestId("crm-lead-form")
      .screenshot({ path: testInfo.outputPath("new.png") }),
    contentType: "image/png",
  });
  const saved = page.waitForResponse(
    (r) => new URL(r.url()).pathname.endsWith("/crm/leads") && r.request().method() === "POST"
  );
  await page.getByTestId("crm-lead-save").click();
  const next = await saved;
  expect(next.ok()).toBeTruthy();
  const repeat = (await next.json()).lead;
  expect(repeat).toMatchObject({
    companyId: company.id,
    title: "Repeat inquiry",
    personId: contact.id,
    status: "NEW",
    convertedPartyId: null,
  });
  await page.getByTestId(`crm-leads-row-${repeat.id}`).click();
  await expect(page.getByRole("link", { name: "Canal Books", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Unlink", exact: true }).last().click();
  await expect(page.getByTestId("crm-lead-convert")).toBeDisabled();
  const savedLinks = page.waitForResponse(
    (r) => r.url().endsWith("/" + repeat.id + "/links") && r.request().method() === "POST"
  );
  await page.getByRole("button", { name: "Save", exact: true }).click();
  expect((await savedLinks).ok()).toBeTruthy();
  await page.reload();
  await expect(page.locator("#find-ORGANIZATION")).toBeVisible({ timeout: 20000 });
  await expect(page.getByTestId("crm-lead-status")).toHaveText("New");
  await expect(page.getByRole("link", { name: "Mira Chen", exact: true })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await testInfo.attach("lead-mobile", {
    body: await page.screenshot({ path: testInfo.outputPath("mobile.png") }),
    contentType: "image/png",
  });

  await page.goto(`/crm/leads/${lead.id}`);
  await expect(page.getByRole("link", { name: "Mira Chen", exact: true })).toHaveAttribute(
    "href",
    `/crm/contacts/${contact.id}`,
    { timeout: 20_000 }
  );
  await expect(page.getByRole("link", { name: "Open company", exact: true })).toHaveAttribute(
    "href",
    `/crm/companies/${company.id}`
  );
  await expect(page.getByRole("link", { name: "Open deal", exact: true })).toHaveCount(0);
  await page.goto("/crm/leads/new");
  await page.getByTestId("crm-lead-email").fill("mira@example.test");
  await page.getByRole("button", { name: /Mira Chen.*mira@example.test/ }).click();
  await expect(page.getByRole("link", { name: "Mira Chen", exact: true })).toHaveAttribute(
    "href",
    `/crm/contacts/${contact.id}`
  );
  await page.goto("/crm/leads/new");
  await page.getByTestId("crm-lead-phone").fill("+49305550142");
  await expect(page.getByRole("button", { name: /Mira Chen.*mira@example.test/ })).toBeVisible({
    timeout: 10000,
  });
  await page.getByTestId("crm-lead-email").fill("intake@example.test");
  await page.getByRole("button", { name: /Mira Chen.*mira@example.test/ }).click();
  await expect(page.getByTestId("crm-lead-first-name")).toHaveValue("Mira");
  await expect(page.getByTestId("crm-lead-email")).toHaveValue("intake@example.test");
  await page.goto("/crm/leads/new");
  await page.getByTestId("crm-lead-first-name").fill("Ari");
  await page.getByTestId("crm-lead-last-name").fill("Chen");
  await page.getByRole("button", { name: /Create person.*Ari Chen/ }).click();
  await expect(page.getByRole("link", { name: "Ari Chen", exact: true })).toBeVisible();
  const companyLead = await request.post(apiUrl + "/crm/leads", {
    headers,
    data: { companyId: company.id, companyName: "Canal Books" },
  });
  expect(companyLead.ok()).toBeTruthy();
  const companyLeadId = (await companyLead.json()).lead.id;
  await page.goto("/crm/leads/" + companyLeadId);
  await page.getByTestId("crm-lead-convert").click();
  await expect(dialog.getByRole("button", { name: "Create person and convert" })).toHaveCount(0);
  const conversion = page.waitForResponse(
    (r) =>
      r.url().endsWith("/" + companyLeadId + "/convert-with-deal") &&
      r.request().method() === "POST"
  );
  await dialog.getByRole("button", { name: "Use company" }).click();
  expect(await (await conversion).json()).toMatchObject({
    contact: { id: company.id },
    deal: { partyId: company.id },
  });

  const prospectResponse = await request.post(`${apiUrl}/crm/leads`, {
    headers,
    data: { title: "Spring order", firstName: "Kai", lastName: "Wong" },
  });
  expect(prospectResponse.ok()).toBe(true);
  const { lead: prospect } = (await prospectResponse.json()) as { lead: LeadDto };
  const qualified = page.getByTestId("crm-lead-board-column-QUALIFIED");
  const qualify = await request.post(`${apiUrl}/crm/leads/${prospect.id}/status`, {
    headers,
    data: { expectedStatus: "NEW", status: "QUALIFIED" },
  });
  expect(qualify.ok()).toBe(true);
  const updatedProspect = await request.get(`${apiUrl}/crm/leads/${prospect.id}`, { headers });
  expect(updatedProspect.ok()).toBe(true);
  expect(await updatedProspect.json()).toMatchObject({
    status: "QUALIFIED",
    convertedPartyId: null,
  });

  for (const [locale, title] of [
    ["de", "Lead umwandeln"],
    ["vi", "Chuyển đổi khách hàng tiềm năng"],
  ] as const) {
    await page.goto(`/crm/leads?view=board&lang=${locale}`);
    await qualified
      .getByTestId(`crm-lead-board-card-${prospect.id}`)
      .getByRole("button", {
        name: title,
        exact: true,
      })
      .click();
    await expect(page.getByRole("dialog", { name: title, exact: true })).toBeVisible();
    await page.keyboard.press("Escape");
  }

  await page.goto(board);
  await qualified
    .getByTestId(`crm-lead-board-card-${prospect.id}`)
    .getByRole("button", {
      name: "Convert lead",
      exact: true,
    })
    .click();
  await dialog.getByLabel("Deal title", { exact: true }).fill("Spring wholesale order");
  const savedDeal = page.waitForResponse(
    (r) => r.url().endsWith(`/${prospect.id}/convert-with-deal`) && r.request().method() === "POST"
  );
  await dialog.getByRole("button", { name: "Create person and convert" }).click();
  const sale = await savedDeal;
  expect(sale.ok()).toBe(true);
  const saleResult = (await sale.json()) as {
    contact: { id: string };
    deal: { id: string; title: string };
  };
  expect(saleResult.deal.title).toBe("Spring wholesale order");
  await expect(done.getByRole("link", { name: "Kai Wong", exact: true })).toHaveAttribute(
    "href",
    `/crm/contacts/${saleResult.contact.id}`
  );
  await expect(done.getByRole("link", { name: "Open deal", exact: true })).toHaveAttribute(
    "href",
    `/crm/deals/${saleResult.deal.id}`
  );
  const dealEvidence = testInfo.outputPath("conversion-result.png");
  await page.screenshot({ path: dealEvidence });
  await testInfo.attach("conversion-result", { path: dealEvidence, contentType: "image/png" });
  await done.getByRole("link", { name: "Open deal", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/crm/deals/${saleResult.deal.id}$`));
  await page.goBack();
  await expect(page).toHaveURL(/\/crm\/leads\?view=board/);
  await expect(card(prospect.id)).toHaveCount(0);

  const tenantUsers = await request.get(`${tenantPath}/users`, { headers: hostHeaders });
  expect(tenantUsers.ok()).toBe(true);
  const { users } = (await tenantUsers.json()) as {
    users: { userId: string; roleId: string }[];
  };
  const ownerRole = users.find((user) => user.userId === testData.user.id);
  if (!ownerRole) throw new Error("Missing test owner role");
  const credentials = {
    email: `rep-${randomUUID()}@example.test`,
    password: testData.user.password,
  };
  const rep = await request.post(`${tenantPath}/users`, {
    headers: hostHeaders,
    data: { ...credentials, roleId: ownerRole.roleId },
  });
  expect(rep.ok()).toBe(true);
  const repLogin = await request.post(`${apiUrl}/auth/login`, {
    data: { ...credentials, tenantId: testData.tenant.id },
  });
  expect(repLogin.ok()).toBe(true);
  const repAuth = { Authorization: `Bearer ${(await repLogin.json()).accessToken}` };
  const repWorkspace = await request.post(`${apiUrl}/workspaces`, {
    headers: repAuth,
    data: {
      name: "Sales test workspace",
      kind: "COMPANY",
      legalName: "Sales test",
      countryCode: "US",
      currency: "USD",
      address: {
        line1: "100 Test Way",
        city: "Test City",
        postalCode: "10001",
        countryCode: "US",
      },
    },
  });
  expect(repWorkspace.ok()).toBe(true);
  const repHeaders = { ...repAuth, "X-Workspace-Id": (await repWorkspace.json()).workspace.id };
  const raceResponse = await request.post(`${apiUrl}/crm/leads`, {
    headers,
    data: { title: "Concurrent order", personId: contact.id },
  });
  expect(raceResponse.ok()).toBe(true);
  const { lead: race } = (await raceResponse.json()) as { lead: LeadDto };
  await page.goto(board);
  await card(race.id).getByRole("button", { name: "Convert lead", exact: true }).click();
  await dialog.getByLabel("Deal title", { exact: true }).fill("Stale title");
  const racePath = `${apiUrl}/crm/leads/${race.id}/convert-with-deal`;
  const repPayload = {
    existingPartyId: contact.id,
    dealTitle: "Saved by the other rep",
    linkVersion: race.linkVersion,
    createDeal: true,
  };
  const winner = await request.post(racePath, { headers: repHeaders, data: repPayload });
  expect(winner.ok()).toBe(true);
  const winnerResult = (await winner.json()) as { deal: { id: string } };
  await dialog.getByRole("button", { name: "Use selected record", exact: true }).click();
  await expect(done.getByRole("link", { name: "Open deal" })).toHaveAttribute(
    "href",
    `/crm/deals/${winnerResult.deal.id}`
  );
  await expect(done.getByRole("link", { name: "Mira Chen", exact: true })).toBeVisible();
  await expect(card(race.id)).toHaveCount(0);
  const replay = await request.post(racePath, { headers: repHeaders, data: repPayload });
  expect(replay.ok()).toBe(true);
  expect(await replay.json()).toMatchObject(winnerResult);
  const raceHistory = await request.get(`${apiUrl}/crm/leads/history/${contact.id}`, { headers });
  expect(raceHistory.ok()).toBe(true);
  expect(await raceHistory.json()).toMatchObject({ deals: [{ id: winnerResult.deal.id }] });
  await done.getByRole("button", { name: "Back to board" }).click();

  const rolePath = `${apiUrl}/identity/roles/${ownerRole.roleId}/permissions`;
  const grants = await request.get(rolePath, { headers: repHeaders });
  expect(grants.ok()).toBe(true);
  const { grants: roleGrants } = (await grants.json()) as {
    grants: { key: string; effect: "ALLOW" | "DENY" | null; granted: boolean }[];
  };
  const restricted = await request.put(rolePath, {
    headers: repHeaders,
    data: {
      grants: [
        ...roleGrants
          .filter((grant) => grant.granted && grant.key !== "party.customers.read")
          .map(({ key, effect }) => ({ key, effect: effect ?? "ALLOW" })),
        { key: "party.customers.read", effect: "DENY" },
      ],
    },
  });
  expect(restricted.ok()).toBe(true);
  await page.goto(board);
  await expect(card(sibling.id)).toBeVisible();
  await expect(card(sibling.id).getByRole("button", { name: "Convert lead" })).toHaveCount(0);
  const forbidden = await request.post(`${apiUrl}/crm/leads/${sibling.id}/convert-with-deal`, {
    headers,
    data: { existingPartyId: contact.id },
  });
  expect(forbidden.status()).toBe(403);
});
