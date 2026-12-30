import { z } from "zod";

export const PaymentEvidenceMethodSchema = z.enum(["BANK_TRANSFER", "CASH", "CARD", "OTHER"]);
export type PaymentEvidenceMethod = z.infer<typeof PaymentEvidenceMethodSchema>;
