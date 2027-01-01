import { ForbiddenException, NotFoundException } from "@nestjs/common";
import { describe, expect, it, vi } from "vitest";
import { err, NotFoundError, ok, type UseCaseContext } from "@corely/kernel";
import type { DocumentsApplication } from "../../documents/public";
import type { GetWorkspacePermissionsUseCase } from "../../identity/public";
import type { PublishedProcedureReader } from "../../knowledge/public";
import { AgendaLinksAdapter } from "../infrastructure/agenda-links.adapter";

const ctx = { tenantId: "t", workspaceId: "w", userId: "u" } as UseCaseContext;

function adapter(options: {
  allowed?: string[];
  denied?: string[];
  document?: { title?: string } | null;
  procedure?: "readable" | "forbidden" | "missing";
}) {
  const getDocument = vi.fn(async () =>
    options.document
      ? ok({ document: options.document })
      : err(new NotFoundError("Document not found"))
  );
  const procedures = {
    canRead: vi.fn(async () => options.procedure === "readable"),
    previewPublished: vi.fn(async () => {
      if (options.procedure === "forbidden") {
        throw new ForbiddenException("Knowledge access denied");
      }
      if (options.procedure !== "readable") {
        throw new NotFoundException("Procedure not found");
      }
      return { title: "Opening checklist" };
    }),
  };
  return {
    getDocument,
    procedures,
    links: new AgendaLinksAdapter(
      procedures as unknown as PublishedProcedureReader,
      { getDocument: { execute: getDocument } } as unknown as DocumentsApplication,
      {
        execute: async () => ({
          permissions: { allowed: options.allowed ?? [], denied: options.denied ?? [] },
        }),
      } as unknown as GetWorkspacePermissionsUseCase
    ),
  };
}

describe("agenda links", () => {
  const document = { kind: "document", id: "doc-1" } as const;
  const procedure = { kind: "procedure", id: "proc-1" } as const;

  it("reads a document only with documents.read and when Documents returns it", async () => {
    const readable = adapter({ allowed: ["documents.read"], document: { title: "Handbook" } });
    expect(await readable.links.canRead(document, ctx)).toBe(true);
    expect(await readable.links.titleOf(document, ctx)).toBe("Handbook");
    expect(readable.getDocument).toHaveBeenCalledWith({ documentId: "doc-1" }, ctx);

    // Documents answers "not found" for restricted and foreign documents alike.
    const hidden = adapter({ allowed: ["documents.read"], document: null });
    expect(await hidden.links.canRead(document, ctx)).toBe(false);
    expect(await hidden.links.titleOf(document, ctx)).toBeNull();

    const untitled = adapter({ allowed: ["documents.read"], document: {} });
    expect(await untitled.links.titleOf(document, ctx)).toBe("");
  });

  it("does not ask Documents for a reader without the permission", async () => {
    for (const grants of [{}, { allowed: ["documents.read"], denied: ["documents.read"] }]) {
      const refused = adapter({ ...grants, document: { title: "Handbook" } });
      expect(await refused.links.canRead(document, ctx)).toBe(false);
      expect(await refused.links.titleOf(document, ctx)).toBeNull();
      expect(refused.getDocument).not.toHaveBeenCalled();
    }
  });

  it("leaves a procedure to Knowledge and hides what the reader may not open", async () => {
    const readable = adapter({ procedure: "readable" });
    expect(await readable.links.canRead(procedure, ctx)).toBe(true);
    expect(await readable.links.titleOf(procedure, ctx)).toBe("Opening checklist");
    expect(readable.procedures.canRead).toHaveBeenCalledWith("proc-1", ctx, undefined);

    for (const state of ["forbidden", "missing"] as const) {
      const refused = adapter({ procedure: state });
      expect(await refused.links.canRead(procedure, ctx)).toBe(false);
      expect(await refused.links.titleOf(procedure, ctx)).toBeNull();
    }
  });
});
