/**
 * ASN.1 DER subset parser/encoder and X.509 certificate chain validator.
 * Handles TLV decoding, OID/time decoding, signature placeholder verification,
 * basicConstraints CA checks, pathLenConstraint, and root trust anchor matching.
 */

import { decodeUtf8, encodeUtf8 } from "../core/crypto.js";

export interface Asn1Node {
  readonly tag: number;
  readonly tagClass: "universal" | "application" | "context" | "private";
  readonly constructed: boolean;
  readonly headerLength: number;
  readonly valueOffset: number;
  readonly length: number;
  readonly value: Uint8Array;
  readonly children: Asn1Node[];
}

export const ASN1_TAG = {
  BOOLEAN: 0x01,
  INTEGER: 0x02,
  BIT_STRING: 0x03,
  OCTET_STRING: 0x04,
  NULL: 0x05,
  OID: 0x06,
  UTF8_STRING: 0x0c,
  PRINTABLE_STRING: 0x13,
  IA5_STRING: 0x16,
  UTC_TIME: 0x17,
  GENERALIZED_TIME: 0x18,
  SEQUENCE: 0x30,
  SET: 0x31,
} as const;

function decodeLength(bytes: Uint8Array, offset: number): { length: number; bytesRead: number } {
  const first = bytes[offset];
  if (first === undefined) {
    throw new Error("Unexpected end of DER data while reading length");
  }
  if ((first & 0x80) === 0) {
    return { length: first, bytesRead: 1 };
  }
  const numBytes = first & 0x7f;
  if (numBytes === 0) {
    throw new Error("Indefinite DER lengths are not permitted");
  }
  if (numBytes > 4) {
    throw new Error(`DER length exceeds 32-bit range (${numBytes} bytes)`);
  }
  if (offset + 1 + numBytes > bytes.length) {
    throw new Error("Truncated DER long-form length");
  }
  let len = 0;
  for (let i = 0; i < numBytes; i += 1) {
    len = len * 256 + (bytes[offset + 1 + i] ?? 0);
  }
  if (len < 128) {
    throw new Error("Non-minimal DER length encoding");
  }
  return { length: len, bytesRead: 1 + numBytes };
}

/**
 * Parse a single ASN.1 DER TLV node (recursively parsing constructed containers).
 */
export function parseDerNode(bytes: Uint8Array, offset = 0): Asn1Node {
  const tag = bytes[offset];
  if (tag === undefined) {
    throw new Error("Unexpected end of DER data while reading tag");
  }
  const classBits = (tag >> 6) & 0x03;
  const tagClass: Asn1Node["tagClass"] =
    classBits === 0
      ? "universal"
      : classBits === 1
        ? "application"
        : classBits === 2
          ? "context"
          : "private";
  const constructed = (tag & 0x20) !== 0;

  const { length, bytesRead } = decodeLength(bytes, offset + 1);
  const headerLength = 1 + bytesRead;
  const valueOffset = offset + headerLength;
  if (valueOffset + length > bytes.length) {
    throw new Error(`DER value truncated at offset ${offset} (need ${length} bytes)`);
  }

  const value = bytes.subarray(valueOffset, valueOffset + length);
  const children: Asn1Node[] = [];
  if (constructed) {
    let childOffset = 0;
    while (childOffset < value.length) {
      const child = parseDerNode(value, childOffset);
      children.push(child);
      childOffset += child.headerLength + child.length;
    }
  }

  return {
    tag,
    tagClass,
    constructed,
    headerLength,
    valueOffset,
    length,
    value,
    children,
  };
}

/**
 * Decode an ASN.1 OBJECT IDENTIFIER value bytes into dotted decimal string.
 */
export function decodeOid(bytes: Uint8Array): string {
  if (bytes.length === 0) {
    throw new Error("Empty DER OID value");
  }
  const first = bytes[0] ?? 0;
  const arc0 = first < 40 ? 0 : first < 80 ? 1 : 2;
  const arc1 = arc0 === 2 ? first - 80 : first - arc0 * 40;
  const arcs: number[] = [arc0, arc1];

  let acc = 0;
  let inMultiByte = false;
  for (let i = 1; i < bytes.length; i += 1) {
    const b = bytes[i] ?? 0;
    acc = acc * 128 + (b & 0x7f);
    if ((b & 0x80) !== 0) {
      inMultiByte = true;
    } else {
      arcs.push(acc);
      acc = 0;
      inMultiByte = false;
    }
  }
  if (inMultiByte) {
    throw new Error("Unterminated base-128 integer in DER OID");
  }
  return arcs.join(".");
}

/**
 * Decode ASN.1 UTCTime or GeneralizedTime into a UTC Date object.
 */
export function decodeAsn1Time(node: Asn1Node): Date {
  const str = decodeUtf8(node.value);
  if (node.tag === ASN1_TAG.UTC_TIME) {
    const m = /^(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})Z$/.exec(str);
    if (!m) throw new Error(`Invalid UTCTime string: ${str}`);
    const yy = Number(m[1]);
    const year = yy >= 50 ? 1900 + yy : 2000 + yy;
    return new Date(Date.UTC(year, Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6])));
  }
  if (node.tag === ASN1_TAG.GENERALIZED_TIME) {
    const m = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})Z$/.exec(str);
    if (!m) throw new Error(`Invalid GeneralizedTime string: ${str}`);
    return new Date(
      Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6])),
    );
  }
  throw new Error(`Unsupported ASN.1 time tag: 0x${node.tag.toString(16)}`);
}

function encodeLength(len: number): Uint8Array {
  if (len < 128) return Uint8Array.from([len]);
  const bytes: number[] = [];
  let rem = len;
  while (rem > 0) {
    bytes.unshift(rem & 0xff);
    rem = Math.floor(rem / 256);
  }
  return Uint8Array.from([0x80 | bytes.length, ...bytes]);
}

export function derTlv(tag: number, content: Uint8Array): Uint8Array {
  const lenBytes = encodeLength(content.length);
  const out = new Uint8Array(1 + lenBytes.length + content.length);
  out[0] = tag;
  out.set(lenBytes, 1);
  out.set(content, 1 + lenBytes.length);
  return out;
}

export function derConcat(parts: readonly Uint8Array[]): Uint8Array {
  let total = 0;
  for (const p of parts) total += p.length;
  const out = new Uint8Array(total);
  let pos = 0;
  for (const p of parts) {
    out.set(p, pos);
    pos += p.length;
  }
  return out;
}

export function derSequence(children: readonly Uint8Array[]): Uint8Array {
  return derTlv(ASN1_TAG.SEQUENCE, derConcat(children));
}

export function derUtf8String(value: string): Uint8Array {
  return derTlv(ASN1_TAG.UTF8_STRING, encodeUtf8(value));
}

export function derInteger(value: number): Uint8Array {
  if (value === 0) return derTlv(ASN1_TAG.INTEGER, Uint8Array.from([0]));
  const bytes: number[] = [];
  let v = Math.floor(value);
  while (v > 0) {
    bytes.unshift(v & 0xff);
    v = Math.floor(v / 256);
  }
  if ((bytes[0] ?? 0) & 0x80) bytes.unshift(0);
  return derTlv(ASN1_TAG.INTEGER, Uint8Array.from(bytes));
}

export interface X509Certificate {
  readonly serialNumber: string;
  readonly subject: string;
  readonly issuer: string;
  readonly notBeforeMs: number;
  readonly notAfterMs: number;
  readonly isCa: boolean;
  readonly pathLenConstraint?: number;
  readonly keyUsage: readonly string[];
  readonly dnsNames?: readonly string[];
  readonly fingerprint: string;
  readonly signatureValid?: boolean;
  readonly revoked?: boolean;
}

export interface ChainValidationOptions {
  readonly nowMs: number;
  readonly trustedRoots: readonly X509Certificate[];
  readonly expectedHostname?: string;
}

export interface ChainValidationResult {
  readonly valid: boolean;
  readonly errors: string[];
  readonly chainLength: number;
  readonly trustAnchor?: string;
}

function hostnameMatches(pattern: string, hostname: string): boolean {
  const p = pattern.toLowerCase();
  const h = hostname.toLowerCase();
  if (p === h) return true;
  if (p.startsWith("*.")) {
    const suffix = p.slice(1);
    if (!h.endsWith(suffix)) return false;
    const prefix = h.slice(0, h.length - suffix.length);
    return prefix.length > 0 && !prefix.includes(".");
  }
  return false;
}

/**
 * Parse a compact DER-encoded X.509 certificate tuple built with derSequence:
 * [serial, subject, issuer, notBefore, notAfter, signatureAlgOid].
 */
export function parseCompactDerCertSummary(der: Uint8Array): {
  serial: number;
  subject: string;
  issuer: string;
  notBefore: Date;
  notAfter: Date;
  signatureOid: string;
} {
  const root = parseDerNode(der, 0);
  if (root.tag !== ASN1_TAG.SEQUENCE || root.children.length < 6) {
    throw new Error("Expected DER SEQUENCE with at least 6 fields for compact cert summary");
  }
  const serialNode = root.children[0]!;
  let serial = 0;
  for (let i = 0; i < serialNode.value.length; i += 1) {
    serial = serial * 256 + (serialNode.value[i] ?? 0);
  }
  return {
    serial,
    subject: decodeUtf8(root.children[1]!.value),
    issuer: decodeUtf8(root.children[2]!.value),
    notBefore: decodeAsn1Time(root.children[3]!),
    notAfter: decodeAsn1Time(root.children[4]!),
    signatureOid: decodeOid(root.children[5]!.value),
  };
}

/**
 * Validate an X.509 certificate chain ordered leaf -> intermediates -> (optional) root.
 */
export function validateCertificateChain(
  chain: readonly X509Certificate[],
  options: ChainValidationOptions,
): ChainValidationResult {
  const errors: string[] = [];
  if (chain.length === 0) {
    return { valid: false, errors: ["Certificate chain is empty"], chainLength: 0 };
  }

  const rootFingerprints = new Map<string, X509Certificate>();
  for (const root of options.trustedRoots) {
    rootFingerprints.set(root.fingerprint, root);
  }

  // Validate leaf hostname if requested
  const leaf = chain[0]!;
  if (options.expectedHostname) {
    const names = leaf.dnsNames ?? [];
    const matched = names.some((pat) => hostnameMatches(pat, options.expectedHostname!));
    if (!matched) {
      errors.push(`Leaf certificate SAN does not match hostname "${options.expectedHostname}"`);
    }
  }

  for (let i = 0; i < chain.length; i += 1) {
    const cert = chain[i]!;
    if (options.nowMs < cert.notBeforeMs) {
      errors.push(`Certificate "${cert.subject}" is not yet valid`);
    }
    if (options.nowMs > cert.notAfterMs) {
      errors.push(`Certificate "${cert.subject}" has expired`);
    }
    if (cert.revoked) {
      errors.push(`Certificate "${cert.subject}" has been revoked`);
    }
    if (cert.signatureValid === false) {
      errors.push(`Certificate "${cert.subject}" failed signature verification`);
    }

    if (i > 0) {
      if (!cert.isCa) {
        errors.push(`Issuer certificate "${cert.subject}" is not marked as a CA (basicConstraints)`);
      }
      if (!cert.keyUsage.includes("keyCertSign")) {
        errors.push(`Issuer certificate "${cert.subject}" lacks keyCertSign keyUsage`);
      }
      const intermediatesBelow = i - 1;
      if (cert.pathLenConstraint !== undefined && intermediatesBelow > cert.pathLenConstraint) {
        errors.push(
          `Issuer "${cert.subject}" violates pathLenConstraint=${cert.pathLenConstraint} (${intermediatesBelow} intermediates below)`,
        );
      }
    }

    if (i < chain.length - 1) {
      const issuer = chain[i + 1]!;
      if (cert.issuer !== issuer.subject) {
        errors.push(`Issuer mismatch: "${cert.subject}" expects "${cert.issuer}", got "${issuer.subject}"`);
      }
    }
  }

  const top = chain[chain.length - 1]!;
  let trustAnchor: string | undefined;

  if (rootFingerprints.has(top.fingerprint)) {
    trustAnchor = top.subject;
  } else {
    const matchingRoot = options.trustedRoots.find(
      (r) => r.subject === top.issuer && r.isCa && options.nowMs >= r.notBeforeMs && options.nowMs <= r.notAfterMs,
    );
    if (matchingRoot) {
      trustAnchor = matchingRoot.subject;
    } else {
      errors.push(`Chain does not terminate at a trusted root CA (last issuer: "${top.issuer}")`);
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    chainLength: chain.length,
    trustAnchor,
  };
}
