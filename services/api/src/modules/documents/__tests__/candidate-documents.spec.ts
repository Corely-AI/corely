import { describe, expect, it, vi } from "vitest";
import { CandidateDocumentsAdapter } from "../infrastructure/candidate-documents.adapter";
import { FakeObjectStoragePort } from "../testkit/fakes/fake-object-storage";

const scope = { tenantId: "tenant-a", workspaceId: "workspace-a" };
const bytes = Buffer.from("%PDF-1.7 synthetic CV");

function fixture() {
  const storage = new FakeObjectStoragePort();
  const files = new CandidateDocumentsAdapter(storage, {
    STORAGE_KEY_PREFIX: "test",
    MAX_UPLOAD_BYTES: undefined,
  });
  return { storage, files, id: files.newId() };
}

describe("private candidate documents", () => {
  it("uses a scoped opaque key and returns bounded bytes without signing a URL", async () => {
    const { storage, files, id } = fixture();
    const sign = vi.spyOn(storage, "createSignedDownloadUrl");
    const get = vi.spyOn(storage, "getObject");
    await files.put(scope, "candidate-a", id, bytes);
    await expect(files.read(scope, "candidate-a", id)).resolves.toEqual(bytes);
    expect(get).toHaveBeenCalledWith({
      tenantId: scope.tenantId,
      objectKey: `test/tenant/tenant-a/workspaces/workspace-a/hiring/candidate-a/${id}/original`,
      maxBytes: 2 * 1024 * 1024,
    });
    expect(sign).not.toHaveBeenCalled();
  });

  it("never reads or deletes another owner's bytes even with the same document ID", async () => {
    const { files, id } = fixture();
    await files.put(scope, "candidate-a", id, bytes);
    for (const [otherScope, candidateId] of [
      [{ ...scope, tenantId: "tenant-b" }, "candidate-a"],
      [{ ...scope, workspaceId: "workspace-b" }, "candidate-a"],
      [scope, "candidate-b"],
    ] as const) {
      await expect(files.read(otherScope, candidateId, id)).rejects.toThrow("Object not found");
      await files.remove(otherScope, candidateId, id);
    }
    await expect(files.read(scope, "candidate-a", id)).resolves.toEqual(bytes);
  });

  it("rejects malformed or oversized input and unsafe path segments before storage", async () => {
    const { storage, files, id } = fixture();
    const oversized = Buffer.concat([bytes, Buffer.alloc(2 * 1024 * 1024)]);
    for (const input of [oversized, Buffer.from("synthetic text")]) {
      await expect(files.put(scope, "candidate-a", id, input)).rejects.toThrow(
        "Invalid candidate PDF"
      );
    }
    await expect(files.put(scope, "..", id, bytes)).rejects.toThrow("storage scope");
    await expect(files.read({ ...scope, workspaceId: "" }, "candidate-a", id)).rejects.toThrow(
      "storage scope"
    );
    await expect(files.remove(scope, "candidate-a", id + "/../")).rejects.toThrow("storage scope");
    expect(storage.objects.size).toBe(0);
  });

  it("reports incomplete deletion and permits retries without removing sibling documents", async () => {
    const { storage, files, id } = fixture();
    const sibling = files.newId();
    await files.put(scope, "candidate-a", id, bytes);
    await files.put(scope, "candidate-a", sibling, bytes);
    vi.spyOn(storage, "deleteObjectsByPrefix").mockResolvedValueOnce(undefined);
    await expect(files.remove(scope, "candidate-a", id)).rejects.toThrow("removal incomplete");
    await files.remove(scope, "candidate-a", id);
    await files.remove(scope, "candidate-a", id);
    await expect(files.read(scope, "candidate-a", id)).rejects.toThrow("Object not found");
    await expect(files.read(scope, "candidate-a", sibling)).resolves.toEqual(bytes);
  });

  it("does not acknowledge deletion against a changed storage location", async () => {
    const { storage, files, id } = fixture();
    await files.put(scope, "candidate-a", id, bytes);
    storage.bucketName = "replacement";
    await expect(files.remove(scope, "candidate-a", id)).rejects.toThrow("storage scope");
    expect(storage.objects.size).toBe(1);
  });

  it("accepts a concurrent erasure only after verifying the file is absent", async () => {
    const { storage, files, id } = fixture();
    await files.put(scope, "candidate-a", id, bytes);
    const deletion = vi.spyOn(storage, "deleteObjectsByPrefix");
    // GCS deleteFiles(force) aggregates per-object failures after listing a prefix.
    const gone = [{ code: 404 }];
    deletion.mockRejectedValueOnce(gone);
    await expect(files.remove(scope, "candidate-a", id)).rejects.toThrow("removal incomplete");
    await files.remove(scope, "candidate-a", id);
    deletion.mockRejectedValueOnce(gone);
    await expect(files.remove(scope, "candidate-a", id)).resolves.toBeUndefined();
    for (const error of [{ code: 404 }, [{ code: 404 }, { code: 403 }]]) {
      deletion.mockRejectedValueOnce(error);
      await expect(files.remove(scope, "candidate-a", id)).rejects.toBe(error);
    }
  });

  it("returns a neutral not-found response if erasure wins a race with a download", async () => {
    const { storage, files, id } = fixture();
    vi.spyOn(storage, "getObject").mockRejectedValueOnce({
      code: 404,
      message: "private bucket path",
    });
    await expect(files.read(scope, "candidate-a", id)).rejects.toMatchObject({
      status: 404,
      message: "Candidate document not found",
    });
  });
});
