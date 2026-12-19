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
    /**
     * SHA-256 (base64url) of a random value the starting browser keeps to itself. Completing the
     * flow requires that value, so a consent link forwarded to another browser cannot finish it.
     */
    browserBinding: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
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

/** Base64url value the starting browser kept; its SHA-256 is the start route's `browserBinding`. */
export const MailOAuthBrowserProofSchema = z.string().regex(/^[A-Za-z0-9_-]{43,128}$/);

export const CompleteMailOAuthInputSchema = z
  .object({
    workspaceId: z.string().min(1),
    /** Sealed callback result from the `mailOauthTicket` query parameter. */
    ticket: z.string().min(1).max(8192),
    browserProof: MailOAuthBrowserProofSchema,
  })
  .strict();
export type CompleteMailOAuthInput = z.infer<typeof CompleteMailOAuthInputSchema>;

export const DisconnectMailOAuthOutputSchema = z
  .object({ connection: IntegrationConnectionDtoSchema })
  .strict();
export type DisconnectMailOAuthOutput = z.infer<typeof DisconnectMailOAuthOutputSchema>;

/**
 * Outcome of a sign-in, reported to CRM Email Settings (by the complete route, or by the callback
 * in the `mailOauth` query parameter). Never carries tokens, codes or provider error text.
 */
export const MailOAuthResultSchema = z.enum([
  "connected",
  "denied",
  "expired",
  "forbidden",
  "missing_scope",
  /** Reconnecting signed in to a different account than the connection belongs to. */
  "account_mismatch",
  /** Finished in another browser, by another user or in another workspace than it started. */
  "session_mismatch",
  "failed",
]);
export type MailOAuthResult = z.infer<typeof MailOAuthResultSchema>;

export const CompleteMailOAuthOutputSchema = z
  .object({
    result: MailOAuthResultSchema,
    provider: MailOAuthProviderSchema,
    /** The connection the sign-in stored, when `result` is `connected`. */
    connectionId: z.string().min(1).optional(),
  })
  .strict();
export type CompleteMailOAuthOutput = z.infer<typeof CompleteMailOAuthOutputSchema>;

export const MAIL_OAUTH_RESULT_PARAM = "mailOauth";
export const MAIL_OAUTH_PROVIDER_PARAM = "mailProvider";
/** Sealed callback result the Backoffice hands to the complete route. */
export const MAIL_OAUTH_TICKET_PARAM = "mailOauthTicket";
/** Backoffice route the OAuth callback returns the browser to. */
export const MAIL_OAUTH_RETURN_PATH = "/crm/settings/email";

/**
 * Connection config keys written only by the sign-in flow. `oauthCredentialId` changes only when an
 * account signs in again (or is disconnected), never on an access-token refresh. The generic
 * connection routes cannot set or change any of them (see `withServerMailOAuthConfig`).
 */
export const MAIL_OAUTH_CONFIG = {
  accountAddress: "accountAddress",
  credentialId: "oauthCredentialId",
  connectedAt: "oauthConnectedAt",
  scopes: "oauthScopes",
  /** When the account was last disconnected; sign-ins started before it are refused. */
  disconnectedAt: "oauthDisconnectedAt",
} as const;

const SERVER_OWNED_KEYS: ReadonlySet<string> = new Set(Object.values(MAIL_OAUTH_CONFIG));

/**
 * `requested` config with the sign-in keys taken from `current` instead: generic edits never
 * create, restore or alter the signed-in account or its credential identity.
 */
export function withServerMailOAuthConfig(
  requested: Record<string, unknown>,
  current: Record<string, unknown>
): Record<string, unknown> {
  return {
    ...Object.fromEntries(Object.entries(requested).filter(([key]) => !SERVER_OWNED_KEYS.has(key))),
    ...Object.fromEntries(Object.entries(current).filter(([key]) => SERVER_OWNED_KEYS.has(key))),
  };
}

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
