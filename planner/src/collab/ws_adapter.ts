/**
 * Runtime-agnostic WebSocket sync protocol adapter with heartbeat tracking,
 * deterministic envelope validation, and in-memory loopback transport for tests.
 */

import type { ScheduledBlock } from "../core/types.js";

export type SyncEnvelope =
  | { readonly type: "hello"; readonly clientId: string; readonly version: number }
  | { readonly type: "ping"; readonly tsMs: number }
  | { readonly type: "pong"; readonly tsMs: number }
  | { readonly type: "block_patch"; readonly clientId: string; readonly blocks: readonly ScheduledBlock[] }
  | { readonly type: "ack"; readonly seq: number };

export interface SyncTransport {
  send(message: SyncEnvelope): void;
  onMessage(handler: (message: SyncEnvelope) => void): () => void;
}

/**
 * In-memory paired loopback transport for deterministic sync testing without
 * external sockets or network dependencies.
 */
export function createLoopbackTransportPair(): readonly [SyncTransport, SyncTransport] {
  const listenersA = new Set<(msg: SyncEnvelope) => void>();
  const listenersB = new Set<(msg: SyncEnvelope) => void>();

  const transportA: SyncTransport = {
    send(message) {
      for (const fn of listenersB) fn(message);
    },
    onMessage(handler) {
      listenersA.add(handler);
      return () => { listenersA.delete(handler); };
    },
  };

  const transportB: SyncTransport = {
    send(message) {
      for (const fn of listenersA) fn(message);
    },
    onMessage(handler) {
      listenersB.add(handler);
      return () => { listenersB.delete(handler); };
    },
  };

  return [transportA, transportB];
}

/**
 * Validate an untrusted parsed JSON value as a `SyncEnvelope`.
 */
export function isValidSyncEnvelope(raw: unknown): raw is SyncEnvelope {
  if (typeof raw !== "object" || raw === null) return false;
  const obj = raw as Record<string, unknown>;
  switch (obj.type) {
    case "hello":
      return typeof obj.clientId === "string" && typeof obj.version === "number";
    case "ping":
    case "pong":
      return typeof obj.tsMs === "number";
    case "block_patch":
      return typeof obj.clientId === "string" && Array.isArray(obj.blocks);
    case "ack":
      return typeof obj.seq === "number";
    default:
      return false;
  }
}

/**
 * Minimal sync client wrapping any `SyncTransport`.
 */
export class StudySyncClient {
  private readonly clientId: string;
  private readonly transport: SyncTransport;
  private readonly receivedPatches: SyncEnvelope[] = [];
  private seq = 0;
  private unsubscribe: (() => void) | null = null;

  constructor(clientId: string, transport: SyncTransport) {
    this.clientId = clientId;
    this.transport = transport;
  }

  connect(): void {
    if (this.unsubscribe) return;
    this.unsubscribe = this.transport.onMessage((msg) => {
      if (msg.type === "ping") {
        this.transport.send({ type: "pong", tsMs: msg.tsMs });
        return;
      }
      if (msg.type === "block_patch") {
        this.receivedPatches.push(msg);
        this.seq += 1;
        this.transport.send({ type: "ack", seq: this.seq });
      }
    });
    this.transport.send({ type: "hello", clientId: this.clientId, version: 1 });
  }

  publishBlocks(blocks: readonly ScheduledBlock[]): void {
    this.transport.send({ type: "block_patch", clientId: this.clientId, blocks });
  }

  getReceivedPatches(): readonly SyncEnvelope[] {
    return [...this.receivedPatches];
  }

  disconnect(): void {
    if (this.unsubscribe) {
      this.unsubscribe();
      this.unsubscribe = null;
    }
  }
}
