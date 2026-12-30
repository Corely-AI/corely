import { clipSupportEmailText } from "./support-email-text";

const credentialContext =
  /\b(?:vouchers?|coupons?|gift\s*(?:cards?|certificates?|codes?)|(?:access|claim|redeem|redemption|verification)\s*codes?|passwords?|passcodes?|otp|api\s*keys?|secrets?|tokens?|pin|gutscheine?(?:code)?|einlösecode|bestätigungscode|kennwort|passwort|rabattcode)\b|(?:mã\s+(?:quà\s+tặng|giảm\s+giá|xác\s+thực|đổi\s+quà)|mật\s+khẩu)/iu;

const addressOrLink = /\b(?:https?:\/\/|www\.|mailto:)[^\s<>]+|[^\s<>()@,;:]+@[^\s<>()@,;:]+/giu;
const codeLike = /\b(?:[A-Za-z0-9]+[-_]){1,5}[A-Za-z0-9]+\b|\b[A-Za-z0-9]{6,}\b/gu;
const standaloneCode = /^[ \t]*(?:[A-Z0-9]{4,}|[A-Z0-9]+(?:[-_][A-Z0-9]+){1,5})[ \t]*$/gm;

/** Strip contact and credential material before any customer text reaches an external runner. */
export function redactSupportAgentText(text: string, limit: number, relatedText = "") {
  const normalized = text.replace(/\p{Cf}/gu, "");
  const context = (relatedText + "\n" + normalized).replace(/\p{Cf}/gu, "").replace(/[_-]/g, " ");
  if (credentialContext.test(context)) {
    // Values may appear on a later line or in pasted email history.
    return "[Message mentions a voucher or credential. Ask a reviewer for safe context.]";
  }
  const sanitized = normalized
    .replace(addressOrLink, "[redacted contact or link]")
    .replace(standaloneCode, "[redacted code]")
    .replace(codeLike, (token) => (/\d/u.test(token) ? "[redacted code]" : token));
  return clipSupportEmailText(sanitized, limit);
}
