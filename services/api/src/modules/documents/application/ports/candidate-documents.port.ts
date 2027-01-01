export type CandidateDocumentScope = { tenantId: string; workspaceId: string };

/**
 * Hiring checks access and owns the document references on the candidate.
 * The bytes must never be published through generic Documents or signed URLs.
 */
export abstract class CandidateDocuments {
  abstract newId(): string;
  abstract put(
    scope: CandidateDocumentScope,
    candidateId: string,
    documentId: string,
    content: Buffer
  ): Promise<void>;
  abstract read(
    scope: CandidateDocumentScope,
    candidateId: string,
    documentId: string
  ): Promise<Buffer>;
  abstract remove(
    scope: CandidateDocumentScope,
    candidateId: string,
    documentId: string
  ): Promise<void>;
}
