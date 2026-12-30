import type { SupportEmailIntakeReason } from "@corely/contracts";

export function canonicalSupportMessageId(value: string) {
  const token = value.trim();
  if (token.length > 255 || !/^<[-A-Za-z0-9._%+!#$&'*/=?^\x60{}|~]+@[A-Za-z0-9.-]+>$/.test(token)) {
    return null;
  }
  const at = token.lastIndexOf("@");
  return token.slice(0, at + 1) + token.slice(at + 1).toLowerCase();
}

export type SupportThreadChoice =
  | { kind: "new" }
  | { kind: "append"; ticketId: string }
  | { kind: "quarantine"; reason: SupportEmailIntakeReason };

export function chooseSupportThread(input: {
  referenced: boolean;
  candidates: readonly string[];
  messageIdAlreadyUsed: boolean;
}): SupportThreadChoice {
  if (input.messageIdAlreadyUsed) {
    return { kind: "quarantine", reason: "MESSAGE_ID_COLLISION" };
  }
  const tickets = [...new Set(input.candidates)];
  if (tickets.length > 1) {
    return { kind: "quarantine", reason: "THREAD_AMBIGUOUS" };
  }
  if (tickets[0]) {
    return { kind: "append", ticketId: tickets[0] };
  }
  if (input.referenced) {
    return { kind: "quarantine", reason: "THREAD_UNRESOLVED" };
  }
  return { kind: "new" };
}
