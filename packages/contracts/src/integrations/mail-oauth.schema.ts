import { z } from "zod";
import { IntegrationConnectionDtoSchema } from "./integration.types";

/** Mail providers a tenant connects by signing in (OAuth 2.0 authorization code + PKCE). */
export const MailOAuthProviderSchema = z.enum(["google_gmail", "microsoft_graph_mail"]);
export type MailOAuthProvider = z.infer<typeof MailOAuthProviderSchema>;

export const MailOAuthProviderStatusSchema = z
  .object({
    kind: MailOAuthProviderSchema,
    /** False when the server has no OAuth client for the provider. */
    configured: z.boolean(),
  })
  .strict();
export type MailOAuthProviderStatus = z.infer<typeof MailOAuthProviderStatusSchema>;

export const ListMailOAuthProvidersOutputSchema = z
  .object({ providers: z.array(MailOAuthProviderStatusSchema) })
  .strict();
export type ListMailOAuthProvidersOutput = z.infer<typeof ListMailOAuthProvidersOutputSchema>;

export const StartMailOAuthInputSchema = z
  .object({
    workspaceId: z.string().min(1),
    /** Reconnect this connection instead of creating or matching one by account address. */
    connectionId: z.string().min(1).optional(),
  })
  .strict();
export type StartMailOAuthInput = z.infer<typeof StartMailOAuthInputSchema>;

export const StartMailOAuthOutputSchema = z
  .object({
    /** Provider consent page; the browser navigates to it. */
    authorizationUrl: z.string().url(),
  })
  .strict();
export type StartMailOAuthOutput = z.infer<typeof StartMailOAuthOutputSchema>;

export const DisconnectMailOAuthOutputSchema = z
  .object({ connection: IntegrationConnectionDtoSchema })
  .strict();
export type DisconnectMailOAuthOutput = z.infer<typeof DisconnectMailOAuthOutputSchema>;

/**
 * Outcome the OAuth callback reports back to CRM Email Settings in the `mailOauth` query
 * parameter. Never carries tokens, codes or provider error text.
 */
export const MailOAuthResultSchema = z.enum([
  "connected",
  "denied",
  "expired",
  "forbidden",
  "missing_scope",
  /** Reconnecting signed in to a different account than the connection belongs to. */
  "account_mismatch",
  "failed",
]);
export type MailOAuthResult = z.infer<typeof MailOAuthResultSchema>;

export const MAIL_OAUTH_RESULT_PARAM = "mailOauth";
export const MAIL_OAUTH_PROVIDER_PARAM = "mailProvider";
/** Backoffice route the OAuth callback returns the browser to. */
export const MAIL_OAUTH_RETURN_PATH = "/crm/settings/email";

/**
 * Connection config keys written by the OAuth callback. `oauthCredentialId` changes only when an
 * account signs in again (or is disconnected), never on an access-token refresh.
 */
export const MAIL_OAUTH_CONFIG = {
  accountAddress: "accountAddress",
  credentialId: "oauthCredentialId",
  connectedAt: "oauthConnectedAt",
  scopes: "oauthScopes",
} as const;

export function mailOAuthAccountAddress(
  config: Record<string, unknown> | null | undefined
): string | null {
  const value = config?.[MAIL_OAUTH_CONFIG.accountAddress];
  return typeof value === "string" && value.length > 0 ? value : null;
}

export function mailOAuthCredentialId(
  config: Record<string, unknown> | null | undefined
): string | null {
  const value = config?.[MAIL_OAUTH_CONFIG.credentialId];
  return typeof value === "string" && value.length > 0 ? value : null;
}

/** Config without the signed-in credential (used when tokens are removed or replaced by hand). */
export function withoutMailOAuthCredential(
  config: Record<string, unknown>
): Record<string, unknown> {
  const dropped = new Set<string>([
    MAIL_OAUTH_CONFIG.credentialId,
    MAIL_OAUTH_CONFIG.connectedAt,
    MAIL_OAUTH_CONFIG.scopes,
  ]);
  return Object.fromEntries(Object.entries(config).filter(([key]) => !dropped.has(key)));
}
