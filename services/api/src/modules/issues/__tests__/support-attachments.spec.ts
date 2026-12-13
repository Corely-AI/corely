import { describe, expect, it } from "vitest";
import { as, key, supportHarness } from "./support-test-harness";

const png = Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), Buffer.from("pixels")]);
const image = (n = 1, patch: object = {}) => ({
  name: "screen.png",
  mediaType: "image/png",
  base64: png.toString("base64"),
  idempotencyKey: key(n),
  ...patch,
});

describe("Helpdesk attachments", () => {
  it("stores a requester image privately and needs no documents permission", async () => {
    const h = supportHarness();
    const { ticket } = await h.submit();
    const detail = await h.attachmentsUseCase.add(ticket.id, image(), as("employee-a"));
    expect(detail.attachments).toEqual([
      { id: expect.any(String), mimeType: "image/png", sizeBytes: png.length },
    ]);
    expect(h.attachments[0]?.documentId).toMatch(/^support-file-private-/);

    const [attachment] = detail.attachments;
    for (const reader of ["employee-a", "agent-a"]) {
      await expect(
        h.attachmentsUseCase.download(ticket.id, attachment!.id, as(reader))
      ).resolves.toEqual({ url: expect.stringContaining(ticket.id) });
    }
    await expect(
      h.attachmentsUseCase.download(ticket.id, attachment!.id, as("employee-b"))
    ).rejects.toMatchObject({ status: 404 });
    h.state.grants.set("agent-a", []);
    await expect(
      h.attachmentsUseCase.download(ticket.id, attachment!.id, as("agent-a"))
    ).rejects.toMatchObject({ status: 403 });
  });

  it("refuses other people's tickets, disguised files and closed tickets before storing", async () => {
    const h = supportHarness();
    const { ticket } = await h.submit();
    const add = (body: object, user = "employee-a") =>
      h.attachmentsUseCase.add(ticket.id, body, as(user));
    await expect(add(image(), "employee-b")).rejects.toMatchObject({ status: 404 });
    await expect(add(image(), "agent-a")).rejects.toMatchObject({ status: 403 });
    await expect(
      add(image(1, { base64: Buffer.from("<script>alert(1)</script>").toString("base64") }))
    ).rejects.toMatchObject({ status: 400 });
    await expect(add(image(1, { mediaType: "image/svg+xml" }))).rejects.toMatchObject({
      status: 400,
    });
    await h.tickets.command(
      ticket.id,
      { action: "status", version: 0, status: "RESOLVED" },
      as("agent-a")
    );
    await expect(add(image())).rejects.toMatchObject({ status: 409 });
    expect(h.stored.size).toBe(0);
    expect(h.attachments).toHaveLength(0);
  });

  it("stores a retried upload once and stops at five images", async () => {
    const h = supportHarness();
    const { ticket } = await h.submit();
    const add = (n: number) => h.attachmentsUseCase.add(ticket.id, image(n), as("employee-a"));
    await add(1);
    await add(1);
    expect(h.attachments).toHaveLength(1);
    for (const n of [2, 3, 4]) {
      await add(n);
    }
    const full = await add(5);
    expect(full.canAttach).toBe(false);
    await expect(add(6)).rejects.toMatchObject({ status: 400 });
    // A retry of a stored image still succeeds at the limit.
    await expect(add(5)).resolves.toMatchObject({ canAttach: false });
    expect(h.attachments).toHaveLength(5);
  });
});
