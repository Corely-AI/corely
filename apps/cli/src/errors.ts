import { stripVTControlCharacters } from "node:util";

export class CliError extends Error {
  constructor(
    readonly code: string,
    message: string
  ) {
    super(message);
  }
}

export function terminalLabel(value: string): string {
  return stripVTControlCharacters(value).replace(/\s+/g, " ").trim();
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
}

export function crmApiProblem(status: number, body: unknown): CliError {
  const problem = asRecord(body);
  const issues = Array.isArray(problem.validationErrors)
    ? problem.validationErrors.slice(0, 3).flatMap((value: unknown) => {
        const { message, members } = asRecord(value);
        if (typeof message !== "string" || !message.trim()) {
          return [];
        }
        const field = Array.isArray(members)
          ? members.filter((member): member is string => typeof member === "string").join(".")
          : "";
        return [field ? `${field}: ${message}` : message];
      })
    : [];
  const text = [issues.join(" | "), problem.detail, problem.message, problem.title].find(
    (value): value is string => typeof value === "string" && value.trim() !== ""
  );
  const code =
    typeof problem.code === "string" && /^[A-Za-z0-9_.:-]{1,64}$/.test(problem.code)
      ? problem.code
      : status === 404
        ? "NOT_FOUND"
        : status === 409
          ? "CONFLICT"
          : "INVALID_REQUEST";
  const fallback =
    status === 404
      ? "Corely could not find that record."
      : status === 409
        ? "The record changed or the request conflicts with its state. Fetch it and retry."
        : "Corely rejected the request. Check the --data fields against the API schema.";
  return new CliError(code, (text && terminalLabel(text).slice(0, 300)) || fallback);
}
