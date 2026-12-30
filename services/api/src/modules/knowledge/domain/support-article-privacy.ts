const privatePattern =
  /(?:https?:\/\/|www\.|mailto:)|[^\s<>@]@[^\s<>@]|\b[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}\b|\b(?:bearer\s+\S+|(?:otp|pin|passport|password|token|secret|api\s*key|voucher\s*code)\s*[:=]\s*\S+)\b|-----BEGIN [^-]+PRIVATE KEY-----/iu;

function isCalendarDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }
  const date = new Date(value + "T00:00:00.000Z");
  return Number.isFinite(date.getTime()) && date.toISOString().startsWith(value);
}

export function containsRestrictedSupportArticleText(text: string) {
  const input = text.normalize("NFKC").replace(/\p{Cf}/gu, "");
  if (privatePattern.test(input)) {
    return true;
  }
  for (const [candidate] of input.matchAll(/\+?\d[\d ().-]*\d/g)) {
    if (candidate.replace(/\D/g, "").length >= 7 && !isCalendarDate(candidate)) {
      return true;
    }
  }
  for (const [candidate] of input.matchAll(/[A-Za-z0-9_-]{6,}/g)) {
    if (/[A-Za-z]/.test(candidate) && /\d/.test(candidate)) {
      return true;
    }
  }
  return false;
}
