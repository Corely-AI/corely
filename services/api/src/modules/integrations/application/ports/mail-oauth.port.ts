import type { MailOAuthProvider } from "@corely/contracts";
import type { MailOAuthTokenGrant } from "../../domain/mail-oauth-credentials";

/** Talks to Google / Microsoft identity endpoints for CRM mail connections. */
export interface MailOAuthProviderPort {
  isConfigured(kind: MailOAuthProvider): boolean;
  authorizationUrl(
    kind: MailOAuthProvider,
    input: { state: string; codeChallenge: string; loginHint?: string }
  ): string;
  exchangeCode(
    kind: MailOAuthProvider,
    input: { code: string; codeVerifier: string }
  ): Promise<MailOAuthTokenGrant>;
  refresh(kind: MailOAuthProvider, refreshToken: string): Promise<MailOAuthTokenGrant>;
  /** The mailbox address of the signed-in account. */
  accountAddress(kind: MailOAuthProvider, accessToken: string): Promise<string>;
}

/** What the signed state carries from the start route to the callback. */
export interface MailOAuthStatePayload {
  kind: MailOAuthProvider;
  tenantId: string;
  workspaceId: string;
  userId: string;
  /** Connection to reconnect, or null to match by account address / create. */
  connectionId: string | null;
  codeVerifier: string;
  /** Expiry, epoch milliseconds. */
  expiresAt: number;
}

/** Issues and opens tamper-proof, confidential OAuth state that also carries the PKCE verifier. */
export interface MailOAuthStatePort {
  issue(
    input: Omit<MailOAuthStatePayload, "codeVerifier" | "expiresAt">,
    now: Date
  ): { state: string; codeChallenge: string };
  /** Throws MailOAuthStateError when the state is forged, for another provider or expired. */
  open(state: string, kind: MailOAuthProvider, now: Date): MailOAuthStatePayload;
}

export class MailOAuthStateError extends Error {
  constructor(readonly reason: "invalid" | "expired") {
    super(reason === "expired" ? "OAuth state expired" : "OAuth state is invalid");
    this.name = "MailOAuthStateError";
  }
}

/** The provider rejected the refresh token or code: consent was revoked, expired or reused. */
export class MailOAuthGrantRevokedError extends Error {
  constructor(message = "The provider rejected the grant") {
    super(message);
    this.name = "MailOAuthGrantRevokedError";
  }
}

/** Any other provider failure (network, 5xx, malformed response). Safe to retry. */
export class MailOAuthProviderError extends Error {
  constructor(
    message: string,
    readonly status?: number
  ) {
    super(message);
    this.name = "MailOAuthProviderError";
  }
}

export const MAIL_OAUTH_PROVIDER_PORT = "integrations/mail-oauth-provider";
export const MAIL_OAUTH_STATE_PORT = "integrations/mail-oauth-state";
