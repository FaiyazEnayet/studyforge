/**
 * Pure TypeScript OAuth2 PKCE (RFC 7636) and JWT HS256 (RFC 7519)
 * signer/verifier built on top of pure TS SHA-256.
 */

import { decodeUtf8, encodeUtf8, sha256Bytes } from "../core/crypto.js";

const BASE64_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

export function base64Encode(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i] ?? 0;
    const b1 = i + 1 < bytes.length ? (bytes[i + 1] ?? 0) : 0;
    const b2 = i + 2 < bytes.length ? (bytes[i + 2] ?? 0) : 0;
    const triplet = (b0 << 16) | (b1 << 8) | b2;
    out += BASE64_ALPHABET[(triplet >> 18) & 0x3f] ?? "";
    out += BASE64_ALPHABET[(triplet >> 12) & 0x3f] ?? "";
    out += i + 1 < bytes.length ? (BASE64_ALPHABET[(triplet >> 6) & 0x3f] ?? "") : "=";
    out += i + 2 < bytes.length ? (BASE64_ALPHABET[triplet & 0x3f] ?? "") : "=";
  }
  return out;
}

export function base64UrlEncode(bytes: Uint8Array): string {
  return base64Encode(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

export function base64UrlDecode(input: string): Uint8Array {
  const normalized = input.replace(/-/g, "+").replace(/_/g, "/");
  const padLen = (4 - (normalized.length % 4)) % 4;
  const padded = normalized + "=".repeat(padLen);
  if (padded.length % 4 !== 0) {
    throw new Error("Invalid base64url string length");
  }
  const out: number[] = [];
  for (let i = 0; i < padded.length; i += 4) {
    const c0 = padded[i] ?? "=";
    const c1 = padded[i + 1] ?? "=";
    const c2 = padded[i + 2] ?? "=";
    const c3 = padded[i + 3] ?? "=";
    const v0 = BASE64_ALPHABET.indexOf(c0);
    const v1 = BASE64_ALPHABET.indexOf(c1);
    const v2 = c2 === "=" ? 0 : BASE64_ALPHABET.indexOf(c2);
    const v3 = c3 === "=" ? 0 : BASE64_ALPHABET.indexOf(c3);
    if (v0 < 0 || v1 < 0 || (c2 !== "=" && v2 < 0) || (c3 !== "=" && v3 < 0)) {
      throw new Error("Invalid base64url character");
    }
    const triplet = (v0 << 18) | (v1 << 12) | (v2 << 6) | v3;
    out.push((triplet >> 16) & 0xff);
    if (c2 !== "=") out.push((triplet >> 8) & 0xff);
    if (c3 !== "=") out.push(triplet & 0xff);
  }
  return Uint8Array.from(out);
}

/**
 * Constant-time equality comparison for strings or byte arrays.
 */
export function constantTimeEqualBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  }
  return diff === 0;
}

export function constantTimeEqualStr(a: string, b: string): boolean {
  return constantTimeEqualBytes(encodeUtf8(a), encodeUtf8(b));
}

/**
 * Pure TypeScript HMAC-SHA256 (RFC 2104).
 */
export function hmacSha256(key: Uint8Array, message: Uint8Array): Uint8Array {
  const blockSize = 64;
  let k = key;
  if (k.length > blockSize) {
    k = sha256Bytes(k);
  }
  const paddedKey = new Uint8Array(blockSize);
  paddedKey.set(k);

  const ipad = new Uint8Array(blockSize);
  const opad = new Uint8Array(blockSize);
  for (let i = 0; i < blockSize; i += 1) {
    const byte = paddedKey[i] ?? 0;
    ipad[i] = byte ^ 0x36;
    opad[i] = byte ^ 0x5c;
  }

  const inner = new Uint8Array(blockSize + message.length);
  inner.set(ipad, 0);
  inner.set(message, blockSize);
  const innerHash = sha256Bytes(inner);

  const outer = new Uint8Array(blockSize + innerHash.length);
  outer.set(opad, 0);
  outer.set(innerHash, blockSize);
  return sha256Bytes(outer);
}

export interface PkcePair {
  readonly codeVerifier: string;
  readonly codeChallenge: string;
  readonly codeChallengeMethod: "S256";
}

/**
 * Validate an RFC 7636 PKCE code_verifier (43-128 unreserved URI characters).
 */
export function isValidCodeVerifier(verifier: string): boolean {
  return /^[A-Za-z0-9\-._~]{43,128}$/.test(verifier);
}

/**
 * Derive an S256 PKCE code_challenge from a valid code_verifier.
 */
export function computePkceS256Challenge(codeVerifier: string): string {
  if (!isValidCodeVerifier(codeVerifier)) {
    throw new Error("Invalid PKCE code_verifier: must be 43-128 unreserved URI characters");
  }
  const digest = sha256Bytes(encodeUtf8(codeVerifier));
  return base64UrlEncode(digest);
}

export function createPkcePair(codeVerifier: string): PkcePair {
  return {
    codeVerifier,
    codeChallenge: computePkceS256Challenge(codeVerifier),
    codeChallengeMethod: "S256",
  };
}

export function verifyPkceChallenge(
  codeVerifier: string,
  expectedChallenge: string,
  method: "S256" | "plain",
): boolean {
  if (!isValidCodeVerifier(codeVerifier)) return false;
  if (method === "plain") {
    return constantTimeEqualStr(codeVerifier, expectedChallenge);
  }
  const computed = computePkceS256Challenge(codeVerifier);
  return constantTimeEqualStr(computed, expectedChallenge);
}

export interface AuthorizationUrlParams {
  readonly authorizeEndpoint: string;
  readonly clientId: string;
  readonly redirectUri: string;
  readonly scope: readonly string[];
  readonly state: string;
  readonly codeChallenge: string;
  readonly codeChallengeMethod?: "S256";
  readonly nonce?: string;
}

export function buildAuthorizationUrl(params: AuthorizationUrlParams): string {
  const qs = new URLSearchParams();
  qs.set("response_type", "code");
  qs.set("client_id", params.clientId);
  qs.set("redirect_uri", params.redirectUri);
  qs.set("scope", params.scope.join(" "));
  qs.set("state", params.state);
  qs.set("code_challenge", params.codeChallenge);
  qs.set("code_challenge_method", params.codeChallengeMethod ?? "S256");
  if (params.nonce) qs.set("nonce", params.nonce);
  const sep = params.authorizeEndpoint.includes("?") ? "&" : "?";
  return `${params.authorizeEndpoint}${sep}${qs.toString()}`;
}

export interface AuthCodeRecord {
  readonly code: string;
  readonly clientId: string;
  readonly redirectUri: string;
  readonly codeChallenge: string;
  readonly codeChallengeMethod: "S256" | "plain";
  readonly scope: string[];
  readonly subject: string;
  readonly expiresAtSec: number;
  used: boolean;
}

export interface TokenExchangeRequest {
  readonly code: string;
  readonly clientId: string;
  readonly redirectUri: string;
  readonly codeVerifier: string;
  readonly nowSec: number;
}

export interface TokenExchangeResult {
  readonly ok: boolean;
  readonly error?: string;
  readonly accessToken?: string;
  readonly scope?: string[];
  readonly expiresIn?: number;
}

/**
 * Simulate an OAuth2 authorization code + PKCE token exchange with replay protection.
 */
export function exchangeAuthCodeWithPkce(
  record: AuthCodeRecord,
  req: TokenExchangeRequest,
  jwtSecret: string,
  ttlSec = 3600,
): TokenExchangeResult {
  if (record.used) {
    return { ok: false, error: "invalid_grant: authorization code already used" };
  }
  if (req.code !== record.code) {
    return { ok: false, error: "invalid_grant: authorization code mismatch" };
  }
  if (req.clientId !== record.clientId) {
    return { ok: false, error: "invalid_client: client_id mismatch" };
  }
  if (req.redirectUri !== record.redirectUri) {
    return { ok: false, error: "invalid_grant: redirect_uri mismatch" };
  }
  if (req.nowSec >= record.expiresAtSec) {
    return { ok: false, error: "invalid_grant: authorization code expired" };
  }
  if (!verifyPkceChallenge(req.codeVerifier, record.codeChallenge, record.codeChallengeMethod)) {
    return { ok: false, error: "invalid_grant: PKCE code_verifier mismatch" };
  }

  record.used = true;
  const token = signJwtHs256(
    {
      sub: record.subject,
      aud: record.clientId,
      scope: record.scope.join(" "),
      iat: req.nowSec,
      exp: req.nowSec + ttlSec,
    },
    jwtSecret,
  );
  return {
    ok: true,
    accessToken: token,
    scope: record.scope.slice(),
    expiresIn: ttlSec,
  };
}

export interface JwtHeader {
  readonly alg: "HS256";
  readonly typ: "JWT";
  readonly kid?: string;
}

export interface JwtClaims {
  readonly sub?: string;
  readonly iss?: string;
  readonly aud?: string | readonly string[];
  readonly exp?: number;
  readonly nbf?: number;
  readonly iat?: number;
  readonly jti?: string;
  readonly [key: string]: unknown;
}

export interface JwtVerifyOptions {
  readonly nowSec: number;
  readonly clockSkewSec?: number;
  readonly issuer?: string;
  readonly audience?: string;
}

export interface JwtVerifyResult {
  readonly valid: boolean;
  readonly header?: JwtHeader;
  readonly claims?: JwtClaims;
  readonly error?: string;
}

/**
 * Sign a JWT using HMAC-SHA256 (HS256).
 */
export function signJwtHs256(
  claims: JwtClaims,
  secret: string,
  extraHeader: { kid?: string } = {},
): string {
  const header: JwtHeader = {
    alg: "HS256",
    typ: "JWT",
    ...(extraHeader.kid ? { kid: extraHeader.kid } : {}),
  };
  const headerSeg = base64UrlEncode(encodeUtf8(JSON.stringify(header)));
  const payloadSeg = base64UrlEncode(encodeUtf8(JSON.stringify(claims)));
  const signingInput = `${headerSeg}.${payloadSeg}`;
  const sig = hmacSha256(encodeUtf8(secret), encodeUtf8(signingInput));
  return `${signingInput}.${base64UrlEncode(sig)}`;
}

/**
 * Verify an HS256 JWT signature and standard registered claims (exp, nbf, iss, aud).
 */
export function verifyJwtHs256(
  token: string,
  secret: string,
  options: JwtVerifyOptions,
): JwtVerifyResult {
  const parts = token.split(".");
  if (parts.length !== 3) {
    return { valid: false, error: "Malformed JWT: expected 3 dot-separated segments" };
  }
  const [headerSeg, payloadSeg, sigSeg] = parts;
  if (!headerSeg || !payloadSeg || !sigSeg) {
    return { valid: false, error: "Malformed JWT: empty segment" };
  }

  let header: JwtHeader;
  let claims: JwtClaims;
  let providedSig: Uint8Array;
  try {
    header = JSON.parse(decodeUtf8(base64UrlDecode(headerSeg), true)) as JwtHeader;
    claims = JSON.parse(decodeUtf8(base64UrlDecode(payloadSeg), true)) as JwtClaims;
    providedSig = base64UrlDecode(sigSeg);
  } catch (err) {
    return {
      valid: false,
      error: `Failed to decode JWT: ${err instanceof Error ? err.message : String(err)}`,
    };
  }

  if (header.alg !== "HS256" || header.typ !== "JWT") {
    return { valid: false, error: `Unsupported JWT header alg=${String(header.alg)} typ=${String(header.typ)}` };
  }

  const expectedSig = hmacSha256(encodeUtf8(secret), encodeUtf8(`${headerSeg}.${payloadSeg}`));
  if (!constantTimeEqualBytes(providedSig, expectedSig)) {
    return { valid: false, error: "Invalid JWT signature" };
  }

  const skew = options.clockSkewSec ?? 0;
  if (typeof claims.exp === "number" && options.nowSec - skew >= claims.exp) {
    return { valid: false, error: "JWT has expired" };
  }
  if (typeof claims.nbf === "number" && options.nowSec + skew < claims.nbf) {
    return { valid: false, error: "JWT is not yet valid (nbf)" };
  }
  if (options.issuer !== undefined && claims.iss !== options.issuer) {
    return { valid: false, error: `JWT issuer mismatch: expected ${options.issuer}` };
  }
  if (options.audience !== undefined) {
    const aud = claims.aud;
    const matched =
      typeof aud === "string"
        ? aud === options.audience
        : Array.isArray(aud) && aud.includes(options.audience);
    if (!matched) {
      return { valid: false, error: `JWT audience mismatch: expected ${options.audience}` };
    }
  }

  return { valid: true, header, claims };
}
