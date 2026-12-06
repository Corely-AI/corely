import { describe, expect, it, vi } from "vitest";
import { mock } from "vitest-mock-extended";
import type { TransactionContext } from "@corely/kernel";
import { CoachingArtifactService } from "./coaching-artifact.service";

const input = {
  tenantId: "tenant",
  workspaceId: "workspace",
  title: "Coaching preparation",
  bytes: Buffer.from("response"),
  links: [{ entityType: "COACHING_SESSION" as const, entityId: "session" }],
  objectPath: "engagements/engagement/sessions/session/prep",
};
const tx = mock<TransactionContext>();

function setup() {
  const documents = mock<ConstructorParameters<typeof CoachingArtifactService>[0]>();
  const files = mock<ConstructorParameters<typeof CoachingArtifactService>[1]>();
  const links = mock<ConstructorParameters<typeof CoachingArtifactService>[2]>();
  const storage = mock<ConstructorParameters<typeof CoachingArtifactService>[3]>();
  documents.findById.mockResolvedValue(null);
  storage.provider.mockReturnValue("gcs");
  storage.bucket.mockReturnValue("test-bucket");
  const ids = { newId: vi.fn().mockReturnValueOnce("document").mockReturnValueOnce("file") };
  const service = new CoachingArtifactService(documents, files, links, storage, ids, {
    now: () => new Date("2026-12-06T09:00:00Z"),
  });
  return { service, documents, files, links, storage };
}

describe("staged coaching questionnaire artifacts", () => {
  it("uploads first, then creates all metadata in the submission transaction", async () => {
    const { service, documents, files, links, storage } = setup();
    await expect(
      service.withStagedPdfArtifact(input, async ({ documentId, persist }) => {
        expect(storage.putObject).toHaveBeenCalledTimes(1);
        expect(documents.create).not.toHaveBeenCalled();
        await persist(tx);
        return documentId;
      })
    ).resolves.toBe("document");
    expect(documents.create).toHaveBeenCalledWith(expect.objectContaining({ id: "document" }), tx);
    expect(files.create).toHaveBeenCalledWith(expect.objectContaining({ id: "file" }), tx);
    expect(links.createLink).toHaveBeenCalledWith(
      expect.objectContaining({ documentId: "document" }),
      tx
    );
    expect(storage.deleteObjectsByPrefix).not.toHaveBeenCalled();
  });

  it("removes staged contents for a lost submission race and after rollback", async () => {
    const duplicate = setup();
    await expect(
      duplicate.service.withStagedPdfArtifact(input, async () => "already submitted")
    ).resolves.toBe("already submitted");
    expect(duplicate.documents.create).not.toHaveBeenCalled();
    expect(duplicate.storage.deleteObjectsByPrefix).toHaveBeenCalledWith({
      tenantId: "tenant",
      prefix: expect.stringContaining(
        "/workspaces/workspace/coaching/engagements/engagement/sessions/session/prep/document/"
      ),
    });

    const failed = setup();
    await expect(
      failed.service.withStagedPdfArtifact(input, async ({ persist }) => {
        await persist(tx);
        throw new Error("Transaction rolled back");
      })
    ).rejects.toThrow("Transaction rolled back");
    expect(failed.documents.findById).toHaveBeenCalledWith("tenant", "document");
    expect(failed.storage.deleteObjectsByPrefix).toHaveBeenCalledTimes(1);
  });

  it("preserves the PDF if the metadata committed but the client did not receive confirmation", async () => {
    const { service, documents, storage } = setup();
    await expect(
      service.withStagedPdfArtifact(input, async ({ persist }) => {
        await persist(tx);
        documents.findById.mockResolvedValue(documents.create.mock.calls[0][0]);
        throw new Error("Commit acknowledgment was lost");
      })
    ).rejects.toThrow("Commit acknowledgment was lost");
    expect(storage.deleteObjectsByPrefix).not.toHaveBeenCalled();
  });
});
