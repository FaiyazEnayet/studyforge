/**
 * TLS 1.3 handshake state machine, key-schedule derivation (HKDF-style
 * using pure TS SHA-256), and authenticated record framing simulator.
 */

import { sha256Hex } from "../core/crypto.js";

export type TlsState =
  | "START"
  | "WAIT_SH"
  | "WAIT_EE"
  | "WAIT_CERT"
  | "WAIT_CV"
  | "WAIT_FINISHED"
  | "CONNECTED"
  | "CLOSED";

export interface TlsKeySchedule {
  readonly earlySecret: string;
  readonly handshakeSecret: string;
  readonly clientHandshakeTrafficSecret: string;
  readonly serverHandshakeTrafficSecret: string;
  readonly masterSecret: string;
  readonly clientAppTrafficSecret: string;
  readonly serverAppTrafficSecret: string;
}

export interface TlsRecordFrame {
  readonly contentType: "handshake" | "application_data" | "alert";
  readonly sequence: number;
  readonly encryptedPayload: string;
  readonly authTag: string;
}

export interface TlsTranscriptEntry {
  readonly from: "client" | "server";
  readonly msgType: string;
  readonly stateAfter: TlsState;
}

function hkdfExtract(salt: string, ikm: string): string {
  return sha256Hex(`HKDF-EXTRACT:${salt}:${ikm}`);
}

function hkdfExpandLabel(secret: string, label: string, contextHash: string): string {
  return sha256Hex(`HKDF-EXPAND:${secret}:tls13 ${label}:${contextHash}`);
}

/**
 * Derive the full TLS 1.3 key schedule from an ephemeral shared secret
 * and handshake transcript hash.
 */
export function deriveTls13KeySchedule(
  ecdheSharedSecret: string,
  transcriptHash: string,
  psk = "0".repeat(64)
): TlsKeySchedule {
  const zero = "0".repeat(64);
  const earlySecret = hkdfExtract(zero, psk);
  const derivedEarly = hkdfExpandLabel(earlySecret, "derived", sha256Hex(""));
  const handshakeSecret = hkdfExtract(derivedEarly, ecdheSharedSecret);

  const clientHandshakeTrafficSecret = hkdfExpandLabel(handshakeSecret, "c hs traffic", transcriptHash);
  const serverHandshakeTrafficSecret = hkdfExpandLabel(handshakeSecret, "s hs traffic", transcriptHash);

  const derivedHs = hkdfExpandLabel(handshakeSecret, "derived", sha256Hex(""));
  const masterSecret = hkdfExtract(derivedHs, zero);

  const clientAppTrafficSecret = hkdfExpandLabel(masterSecret, "c ap traffic", transcriptHash);
  const serverAppTrafficSecret = hkdfExpandLabel(masterSecret, "s ap traffic", transcriptHash);

  return {
    earlySecret,
    handshakeSecret,
    clientHandshakeTrafficSecret,
    serverHandshakeTrafficSecret,
    masterSecret,
    clientAppTrafficSecret,
    serverAppTrafficSecret,
  };
}

/**
 * Stateful TLS 1.3 client handshake and encrypted record framer.
 */
export class Tls13SessionSim {
  private state: TlsState = "START";
  private transcript: TlsTranscriptEntry[] = [];
  private rawTranscript = "";
  private keys: TlsKeySchedule | null = null;
  private clientSeq = 0;
  private serverSeq = 0;
  private cipherSuite = "TLS_AES_128_GCM_SHA256";

  public getState(): TlsState {
    return this.state;
  }

  public getCipherSuite(): string {
    return this.cipherSuite;
  }

  public getKeys(): TlsKeySchedule | null {
    return this.keys;
  }

  public getTranscript(): readonly TlsTranscriptEntry[] {
    return this.transcript;
  }

  private recordMsg(from: "client" | "server", msgType: string, payload: string, next: TlsState): void {
    this.rawTranscript += `${from}:${msgType}:${payload}|`;
    this.state = next;
    this.transcript.push({ from, msgType, stateAfter: next });
  }

  public sendClientHello(serverName: string, clientShare: string): void {
    if (this.state !== "START") throw new Error(`Invalid state ${this.state} for ClientHello`);
    this.recordMsg("client", "ClientHello", `${serverName}:${clientShare}`, "WAIT_SH");
  }

  public receiveServerHello(serverShare: string, cipherSuite = "TLS_AES_128_GCM_SHA256"): TlsKeySchedule {
    if (this.state !== "WAIT_SH") throw new Error(`Invalid state ${this.state} for ServerHello`);
    this.cipherSuite = cipherSuite;
    this.recordMsg("server", "ServerHello", `${cipherSuite}:${serverShare}`, "WAIT_EE");
    const shared = sha256Hex(`ECDHE:${serverShare}`);
    this.keys = deriveTls13KeySchedule(shared, sha256Hex(this.rawTranscript));
    return this.keys;
  }

  public receiveEncryptedExtensions(alpn: string): void {
    if (this.state !== "WAIT_EE") throw new Error(`Invalid state ${this.state} for EncryptedExtensions`);
    this.recordMsg("server", "EncryptedExtensions", alpn, "WAIT_CERT");
  }

  public receiveCertificate(subject: string): void {
    if (this.state !== "WAIT_CERT") throw new Error(`Invalid state ${this.state} for Certificate`);
    this.recordMsg("server", "Certificate", subject, "WAIT_CV");
  }

  public receiveCertificateVerify(signature: string): void {
    if (this.state !== "WAIT_CV") throw new Error(`Invalid state ${this.state} for CertificateVerify`);
    this.recordMsg("server", "CertificateVerify", signature, "WAIT_FINISHED");
  }

  public receiveServerFinishedAndComplete(): void {
    if (this.state !== "WAIT_FINISHED") throw new Error(`Invalid state ${this.state} for Finished`);
    const verifyData = sha256Hex(`${this.keys?.serverHandshakeTrafficSecret ?? ""}:${this.rawTranscript}`);
    this.recordMsg("server", "Finished", verifyData, "CONNECTED");
    const clientVerify = sha256Hex(`${this.keys?.clientHandshakeTrafficSecret ?? ""}:${this.rawTranscript}`);
    this.recordMsg("client", "Finished", clientVerify, "CONNECTED");
  }

  private xorHex(plaintext: string, keyHex: string): string {
    const out: string[] = [];
    for (let i = 0; i < plaintext.length; i++) {
      const k = parseInt(keyHex.slice((i * 2) % keyHex.length, ((i * 2) % keyHex.length) + 2), 16) || 0;
      const b = plaintext.charCodeAt(i) ^ k;
      out.push(b.toString(16).padStart(2, "0"));
    }
    return out.join("");
  }

  public sealRecord(direction: "client" | "server", plaintext: string): TlsRecordFrame {
    if (this.state !== "CONNECTED" || !this.keys) {
      throw new Error("Cannot send application data before handshake completes");
    }
    const seq = direction === "client" ? this.clientSeq++ : this.serverSeq++;
    const secret =
      direction === "client" ? this.keys.clientAppTrafficSecret : this.keys.serverAppTrafficSecret;
    const keystream = sha256Hex(`${secret}:seq=${seq}`);
    const encryptedPayload = this.xorHex(plaintext, keystream);
    const authTag = sha256Hex(`TAG:${secret}:${seq}:${encryptedPayload}`).slice(0, 32);
    return { contentType: "application_data", sequence: seq, encryptedPayload, authTag };
  }

  public openRecord(direction: "client" | "server", frame: TlsRecordFrame): string {
    if (this.state !== "CONNECTED" || !this.keys) {
      throw new Error("Cannot decrypt application data before handshake completes");
    }
    const secret =
      direction === "client" ? this.keys.clientAppTrafficSecret : this.keys.serverAppTrafficSecret;
    const expectedTag = sha256Hex(`TAG:${secret}:${frame.sequence}:${frame.encryptedPayload}`).slice(0, 32);
    if (frame.authTag !== expectedTag) {
      throw new Error("TLS record authentication tag mismatch (AEAD verification failed)");
    }
    const keystream = sha256Hex(`${secret}:seq=${frame.sequence}`);
    const chars: string[] = [];
    for (let i = 0; i < frame.encryptedPayload.length; i += 2) {
      const c = parseInt(frame.encryptedPayload.slice(i, i + 2), 16);
      const k = parseInt(keystream.slice(i % keystream.length, (i % keystream.length) + 2), 16) || 0;
      chars.push(String.fromCharCode(c ^ k));
    }
    return chars.join("");
  }

  public close(): void {
    this.state = "CLOSED";
  }
}
