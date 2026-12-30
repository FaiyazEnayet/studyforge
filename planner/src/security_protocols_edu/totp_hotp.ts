/**
 * Pure TypeScript RFC 4226 HOTP, RFC 6238 TOTP, and RFC 4648 Base32
 * encoder/decoder built on top of HMAC-SHA256 (plus SHA-1 compatibility helpers).
 */

import { encodeUtf8 } from "../core/crypto.js";
import { constantTimeEqualStr, hmacSha256 } from "./oauth_jwt.js";

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export function base32Encode(bytes: Uint8Array): string {
  let bits = 0;
  let value = 0;
  let out = "";
  for (let i = 0; i < bytes.length; i += 1) {
    value = (value << 8) | (bytes[i] ?? 0);
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      out += BASE32_ALPHABET[(value >> bits) & 0x1f] ?? "";
    }
  }
  if (bits > 0) {
    out += BASE32_ALPHABET[(value << (5 - bits)) & 0x1f] ?? "";
  }
  return out;
}

export function base32Decode(input: string): Uint8Array {
  const cleaned = input.replace(/[\s=-]+/g, "").toUpperCase();
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (let i = 0; i < cleaned.length; i += 1) {
    const ch = cleaned[i] ?? "";
    const idx = BASE32_ALPHABET.indexOf(ch);
    if (idx < 0) {
      throw new Error(`Invalid Base32 character: "${ch}"`);
    }
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      out.push((value >> bits) & 0xff);
    }
  }
  return Uint8Array.from(out);
}

/**
 * Encode a non-negative integer counter as an 8-byte big-endian buffer.
 */
export function counterToBytes(counter: number): Uint8Array {
  if (!Number.isInteger(counter) || counter < 0) {
    throw new Error("Counter must be a non-negative integer");
  }
  const buf = new Uint8Array(8);
  let rem = counter;
  for (let i = 7; i >= 0; i -= 1) {
    buf[i] = rem & 0xff;
    rem = Math.floor(rem / 256);
  }
  return buf;
}

/**
 * Perform RFC 4226 dynamic truncation on an HMAC digest.
 */
export function dynamicTruncate(digest: Uint8Array, digits = 6): string {
  if (digest.length < 20) {
    throw new Error("HMAC digest must be at least 20 bytes");
  }
  const offset = (digest[digest.length - 1] ?? 0) & 0x0f;
  const binary =
    (((digest[offset] ?? 0) & 0x7f) << 24) |
    (((digest[offset + 1] ?? 0) & 0xff) << 16) |
    (((digest[offset + 2] ?? 0) & 0xff) << 8) |
    ((digest[offset + 3] ?? 0) & 0xff);
  const mod = 10 ** digits;
  return String(binary % mod).padStart(digits, "0");
}

/**
 * Compute HOTP using HMAC-SHA256 (compatible with RFC 6238 SHA-256 mode).
 */
export function generateHotpSha256(secret: Uint8Array, counter: number, digits = 6): string {
  if (digits < 6 || digits > 10) {
    throw new Error("OTP digits must be between 6 and 10");
  }
  const msg = counterToBytes(counter);
  const digest = hmacSha256(secret, msg);
  return dynamicTruncate(digest, digits);
}

export interface TotpOptions {
  readonly unixTimeSec: number;
  readonly periodSec?: number;
  readonly digits?: number;
  readonly t0Sec?: number;
}

export function generateTotpSha256(secret: Uint8Array, options: TotpOptions): string {
  const period = options.periodSec ?? 30;
  const t0 = options.t0Sec ?? 0;
  const digits = options.digits ?? 6;
  if (period <= 0) throw new Error("TOTP periodSec must be positive");
  const counter = Math.floor((options.unixTimeSec - t0) / period);
  return generateHotpSha256(secret, counter, digits);
}

export interface TotpVerifyResult {
  readonly valid: boolean;
  readonly matchedOffset?: number;
  readonly counter?: number;
}

/**
 * Verify a TOTP code within a symmetric clock-skew window (number of time steps).
 */
export function verifyTotpSha256(
  secret: Uint8Array,
  candidateCode: string,
  options: TotpOptions & { readonly skewSteps?: number },
): TotpVerifyResult {
  const period = options.periodSec ?? 30;
  const t0 = options.t0Sec ?? 0;
  const digits = options.digits ?? 6;
  const skew = Math.max(0, options.skewSteps ?? 1);
  const baseCounter = Math.floor((options.unixTimeSec - t0) / period);

  for (let delta = -skew; delta <= skew; delta += 1) {
    const c = baseCounter + delta;
    if (c < 0) continue;
    const expected = generateHotpSha256(secret, c, digits);
    if (constantTimeEqualStr(expected, candidateCode)) {
      return { valid: true, matchedOffset: delta, counter: c };
    }
  }
  return { valid: false };
}

/**
 * Build an otpauth:// provisioning URI for authenticator apps.
 */
export function buildOtpAuthUri(params: {
  issuer: string;
  accountName: string;
  secretBase32: string;
  digits?: number;
  periodSec?: number;
}): string {
  const label = `${encodeURIComponent(params.issuer)}:${encodeURIComponent(params.accountName)}`;
  const qs = new URLSearchParams();
  qs.set("secret", params.secretBase32.replace(/=+$/g, "").toUpperCase());
  qs.set("issuer", params.issuer);
  qs.set("algorithm", "SHA256");
  qs.set("digits", String(params.digits ?? 6));
  qs.set("period", String(params.periodSec ?? 30));
  return `otpauth://totp/${label}?${qs.toString()}`;
}

/**
 * Generate a deterministic secret byte array from a passphrase string (for study demos).
 */
export function secretBytesFromUtf8(passphrase: string): Uint8Array {
  return encodeUtf8(passphrase);
}
