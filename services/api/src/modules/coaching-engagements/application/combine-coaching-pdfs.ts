import { PDFDocument, PDFName } from "pdf-lib";
import type { CoachingClientDocumentKind } from "@corely/contracts";

export const clientPdfNames = {
  invoice: "invoice.pdf",
  agreement: "signed-agreement.pdf",
  preparation: "preparation-answers.pdf",
  debrief: "debrief-answers.pdf",
};

export type ClientPdfKind = CoachingClientDocumentKind;

export async function combineCoachingPdfs(
  files: readonly { kind: ClientPdfKind; bytes: Uint8Array }[]
) {
  const bundle = await PDFDocument.create();
  bundle.setTitle("Coaching session documents");
  for (const { kind, bytes } of files) {
    const original = await PDFDocument.load(bytes, { updateMetadata: false });
    const pages = await bundle.copyPages(original, original.getPageIndices());
    for (const page of pages) {
      page.node.delete(PDFName.of("Annots"));
      bundle.addPage(page);
    }
    if (kind === "agreement") {
      await bundle.attach(bytes, clientPdfNames.agreement, {
        mimeType: "application/pdf",
        description: "Original sealed Corely Sign agreement",
      });
    }
  }
  return await bundle.save();
}
