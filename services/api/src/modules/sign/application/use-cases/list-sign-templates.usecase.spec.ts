import { describe, expect, it, vi } from "vitest";
import type { SignDraft } from "@corely/contracts";
import { ListSignTemplatesUseCase } from "./list-sign-templates.usecase";
import type { SignDraftRepository } from "../ports/sign-draft.repository";
import type { SignAccessService } from "../services/sign-access.service";

vi.mock("../services/sign-access.service", () => ({ SignAccessService: class {} }));

const context = { tenantId: "tenant", workspaceId: "workspace", userId: "coach" };
const scope = { tenantId: context.tenantId, workspaceId: context.workspaceId };
const id = "00000000-0000-4000-8000-000000000001";
const archived = "00000000-0000-4000-8000-000000000002";
const draftsOnly = "00000000-0000-4000-8000-000000000003";

const entry = (templateId: string, revision: number, title: string) => ({
  templateId,
  revision,
  title,
  archived: templateId === archived,
});
const published = (revision: number, recipientCount: number): SignDraft => ({
  ...entry(id, revision, "Published agreement"),
  layout: {
    schemaVersion: 1,
    document: { id: "agreement", sha256: "a".repeat(64), pageCount: 1 },
    roles: Array.from({ length: recipientCount }, (_, index) => ({
      id: "signer-" + index,
      name: "Signer",
    })),
    fields: [],
  },
});

describe("published coaching agreement templates", () => {
  it("omits unpublished and archived drafts and exposes only single-recipient published revisions", async () => {
    const list = vi
      .fn()
      .mockResolvedValue([
        entry(id, 7, "Newer unpublished title"),
        entry(archived, 4, "Archived"),
        entry(draftsOnly, 3, "Draft only"),
      ]);
    const publishedVersions = vi
      .fn()
      .mockResolvedValue([published(5, 2), published(4, 1), published(2, 1)]);
    const authorize = vi.fn().mockResolvedValue({ scope, userId: "coach" });
    const useCase = new ListSignTemplatesUseCase(
      { list, publishedVersions } as unknown as SignDraftRepository,
      { authorize } as unknown as SignAccessService
    );

    expect(await useCase.publishedSingleSigner(context)).toEqual({
      items: [{ templateId: id, title: "Published agreement", revisions: [4, 2] }],
      nextCursor: null,
    });
    expect(publishedVersions).toHaveBeenCalledWith(scope, [id, draftsOnly]);
    expect(authorize).toHaveBeenCalledWith(context, undefined, [
      "sign.templates.manage",
      "sign.requests.create",
      "sign.requests.read",
      "sign.requests.send",
    ]);
    expect(await useCase.execute(context)).toMatchObject({
      items: [
        entry(id, 7, "Newer unpublished title"),
        entry(archived, 4, "Archived"),
        entry(draftsOnly, 3, "Draft only"),
      ],
    });
  });
});
