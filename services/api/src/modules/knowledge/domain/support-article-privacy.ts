const privatePattern =
  /(?:https?:\/\/|www\.|mailto:)|[^\s<>@]+@[^\s<>@]+|(?:\+?\d[\d ().-]{6,}\d)|\b[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}\b|\b(?:bearer\s+\S+|(?:otp|pin|passport|password|token|secret|api\s*key|voucher\s*code)\s*[:=]\s*\S+)\b|-----BEGIN [^-]+PRIVATE KEY-----/iu;
const identifiers = /\b(?=[A-Za-z0-9_-]*\d)(?=[A-Za-z0-9_-]*[A-Za-z])[A-Za-z0-9_-]{6,}\b/u;

export function containsRestrictedSupportArticleText(text: string) {
  const input = text.normalize("NFKC").replace(/\p{Cf}/gu, "");
  return privatePattern.test(input) || identifiers.test(input);
}
