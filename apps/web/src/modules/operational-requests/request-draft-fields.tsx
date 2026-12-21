import {
  isShiftRequestKind,
  type OperationalRequest,
  type OperationalRequestDraft,
  type OperationalRequestKind,
  type ShiftRequestKind,
} from "@corely/contracts";
import { Input, Label, Textarea } from "@corely/ui";
import type { RequestsCopy } from "./requests-copy";
import { RequestShiftChange } from "./request-shift-change";

/** Kinds a person can start from the Requests form; shift requests start in My shifts. */
export type FormRequestKind = Exclude<OperationalRequestKind, ShiftRequestKind>;
export const formRequestKinds = (kinds: readonly OperationalRequestKind[]) =>
  kinds.filter((kind): kind is FormRequestKind => !isShiftRequestKind(kind));

export function emptyDraft(kind: FormRequestKind): OperationalRequestDraft {
  const policyDocumentId = null;
  switch (kind) {
    case "ABSENCE":
      return { kind, firstDay: null, lastDay: null, reason: "", policyDocumentId };
    case "EQUIPMENT":
      return { kind, item: "", quantity: null, justification: "", policyDocumentId };
    case "GENERAL":
      return { kind, subject: "", details: "", policyDocumentId };
    case "CASH_BOOKKEEPING":
      return { kind, businessDate: null, subject: "", details: "", policyDocumentId };
  }
}
export function kindLabel(kind: OperationalRequestKind, copy: RequestsCopy) {
  return {
    ABSENCE: copy.absence,
    EQUIPMENT: copy.equipment,
    GENERAL: copy.general,
    CASH_BOOKKEEPING: copy.cashBookkeeping,
    SHIFT_CLAIM: copy.shiftClaim,
    SHIFT_SWAP: copy.shiftSwap,
  }[kind];
}

export function RequestDraftFields({
  draft,
  change,
  editable,
  copy,
  shiftChange,
  locale = "en",
}: {
  draft: OperationalRequestDraft;
  change: (draft: OperationalRequestDraft) => void;
  editable: boolean;
  copy: RequestsCopy;
  shiftChange?: OperationalRequest["shiftChange"];
  locale?: string;
}) {
  const input = (
    key: string,
    label: string,
    value: string | number | null,
    set: (value: string) => void,
    type = "text"
  ) => (
    <div className="min-w-0 space-y-2">
      <Label htmlFor={key}>{label}</Label>
      <Input
        id={key}
        type={type}
        value={value ?? ""}
        onChange={(event) => set(event.target.value)}
        readOnly={!editable}
        {...(type === "number" ? { min: 1, max: 100 } : {})}
      />
    </div>
  );
  const text = (key: string, label: string, value: string, set: (value: string) => void) => (
    <div className="space-y-2 sm:col-span-2">
      <Label htmlFor={key}>{label}</Label>
      <Textarea
        id={key}
        rows={4}
        value={value}
        onChange={(event) => set(event.target.value)}
        readOnly={!editable}
        maxLength={key === "reason" ? 500 : 1000}
      />
    </div>
  );
  return (
    <div className="grid gap-5 sm:grid-cols-2">
      {draft.kind === "ABSENCE" && (
        <>
          {input(
            "firstDay",
            copy.firstDay,
            draft.firstDay,
            (value) => change({ ...draft, firstDay: value || null }),
            "date"
          )}
          {input(
            "lastDay",
            copy.lastDay,
            draft.lastDay,
            (value) => change({ ...draft, lastDay: value || null }),
            "date"
          )}
          {text("reason", copy.reason, draft.reason, (reason) => change({ ...draft, reason }))}
        </>
      )}
      {draft.kind === "EQUIPMENT" && (
        <>
          {input("item", copy.item, draft.item, (item) => change({ ...draft, item }))}
          {input(
            "quantity",
            copy.quantity,
            draft.quantity,
            (value) => change({ ...draft, quantity: value ? Number(value) : null }),
            "number"
          )}
          {text("justification", copy.justification, draft.justification, (justification) =>
            change({ ...draft, justification })
          )}
        </>
      )}
      {draft.kind === "CASH_BOOKKEEPING" &&
        input(
          "businessDate",
          copy.cashBookkeepingDate,
          draft.businessDate,
          (value) => change({ ...draft, businessDate: value || null }),
          "date"
        )}
      {(draft.kind === "GENERAL" || draft.kind === "CASH_BOOKKEEPING") && (
        <>
          {input("subject", copy.subject, draft.subject, (subject) =>
            change({ ...draft, subject })
          )}
          {text("details", copy.details, draft.details, (details) => change({ ...draft, details }))}
        </>
      )}
      {(draft.kind === "SHIFT_CLAIM" || draft.kind === "SHIFT_SWAP") && (
        <RequestShiftChange context={shiftChange} kind={draft.kind} copy={copy} locale={locale} />
      )}
      {((editable && !isShiftRequestKind(draft.kind)) || draft.policyDocumentId) &&
        input("policy", copy.policy, draft.policyDocumentId, (value) =>
          change({ ...draft, policyDocumentId: value || null })
        )}
    </div>
  );
}
