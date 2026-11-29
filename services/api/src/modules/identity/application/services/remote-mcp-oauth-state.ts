import { RemoteMcpScopeSchema, type RemoteMcpScope } from "@corely/contracts";
import { BadRequestException } from "@nestjs/common";
import { z } from "zod";

export const consentLifetime = 5 * 60_000;
export const codeLifetime = 60_000;
export const accessLifetimeSeconds = 3600;
export const sealed = z.string().regex(/^[A-Za-z0-9_-]{64,3072}$/);
const verifier = z.string().regex(/^[A-Za-z0-9._~-]{43,128}$/);
const challenge = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const hash = z.string().regex(/^[a-f0-9]{64}$/);
const id = z.string().min(1).max(128);

export const parseScopes = (scope: string) =>
  RemoteMcpScopeSchema.array().nonempty().safeParse(scope.split(" "));

const scopes = z
  .string()
  .max(128)
  .refine((value) => {
    const parsed = parseScopes(value);
    return parsed.success && new Set(parsed.data).size === parsed.data.length;
  });

export const callback = z.object({ client_id: id, redirect_uri: z.string().max(512) });
export const authorization = callback
  .extend({
    response_type: z.literal("code"),
    scope: scopes,
    resource: z.string().max(260),
    code_challenge: challenge,
    code_challenge_method: z.literal("S256"),
    state: z.string().min(1).max(512),
  })
  .strict();
export const tokenRequest = callback
  .extend({
    grant_type: z.literal("authorization_code"),
    code: z.string().max(3072),
    code_verifier: verifier,
    resource: z.string().max(260),
  })
  .strict();

const actorSchema = z.object({ userId: id, tenantId: id, workspaceId: id });
export const pendingSchema = authorization.extend({
  grantId: z.string().uuid(),
  expiresAt: z.number(),
});
export const approvalSchema = z.object({ pending: pendingSchema, actor: actorSchema });
export const locatorSchema = actorSchema
  .pick({ userId: true, tenantId: true })
  .extend({ grantId: z.string().uuid() });
export const credentialSchema = locatorSchema.extend({ secret: challenge });
export const grantSchema = actorSchema.extend({
  grantId: z.string().uuid(),
  clientId: id,
  redirectUri: z.string(),
  scope: scopes,
  issuer: z.string(),
  resource: z.string(),
  expiresAt: z.number(),
  proof: hash,
  status: z.enum(["denied", "code", "active", "revoked"]),
  codeChallenge: challenge.nullable(),
});

export type BrowserActor = Required<z.infer<typeof actorSchema>>;
export type GrantLocator = z.infer<typeof locatorSchema>;
export type Grant = z.infer<typeof grantSchema>;
export type Pending = z.infer<typeof pendingSchema>;

export type OAuthError =
  | "invalid_client"
  | "invalid_request"
  | "invalid_grant"
  | "invalid_target"
  | "invalid_scope"
  | "access_denied"
  | "unsupported_response_type"
  | "unsupported_grant_type";

export function oauthError(error: OAuthError) {
  return new BadRequestException({ error });
}

export function scopeValues(scope: string): RemoteMcpScope[] {
  const parsed = parseScopes(scope);
  return parsed.success ? parsed.data : [];
}
