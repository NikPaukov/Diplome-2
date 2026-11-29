import { SignJWT, decodeJwt, exportJWK, generateKeyPair } from 'jose';
import { vi } from 'vitest';

// Stands in for the Auth0 tenant: serves a JWKS for a local key pair and /userinfo for registered profiles.
const issuer = `https://${process.env.AUTH0_DOMAIN}/`;
const { publicKey, privateKey } = await generateKeyPair('RS256');
const jwks = { keys: [{ ...(await exportJWK(publicKey)), kid: 'test-key', alg: 'RS256', use: 'sig' }] };
const profiles = new Map<string, Profile>();

export type Profile = { sub: string; email: string; email_verified?: boolean; name?: string };

export const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
  const url = input instanceof Request ? input.url : String(input);
  if (url === `${issuer}.well-known/jwks.json`) return Response.json(jwks);
  if (url === `${issuer}userinfo`) {
    const token = new Headers(init?.headers).get('authorization')?.slice(7) ?? '';
    const profile = profiles.get(decodeJwt(token).sub ?? '');
    return profile ? Response.json(profile) : new Response('Unauthorized', { status: 401 });
  }
  throw new Error(`Unexpected fetch ${url}`);
});
vi.stubGlobal('fetch', fetchMock);

type TokenOptions = { audience?: string; issuer?: string; expiresAt?: number; key?: CryptoKey };

export async function token(profile: Profile, opts: TokenOptions = {}) {
  profiles.set(profile.sub, profile);
  return new SignJWT({})
    .setProtectedHeader({ alg: 'RS256', kid: 'test-key' })
    .setSubject(profile.sub)
    .setIssuer(opts.issuer ?? issuer)
    .setAudience(opts.audience ?? process.env.AUTH0_AUDIENCE!)
    .setIssuedAt()
    .setExpirationTime(opts.expiresAt ?? '1h')
    .sign(opts.key ?? privateKey);
}

/** Value for the Authorization header of a request made as `profile`. */
export const bearer = async (profile: Profile, opts?: TokenOptions) => `Bearer ${await token(profile, opts)}`;
