import type { RawReceiptReading } from "../../domain/claims/receipt-reading";

export type ReceiptReaderSource = { provider: string; model: string; promptVersion: string };

/** Reads one receipt. It gets the file only: no tools, no other records and no way to act. */
export abstract class ReceiptReaderPort {
  /** What would read the file, or null when no AI provider is configured. */
  abstract readonly source: ReceiptReaderSource | null;
  abstract read(input: {
    bytes: Buffer;
    mediaType: string;
    tenantId: string;
    userId: string;
  }): Promise<RawReceiptReading>;
}
