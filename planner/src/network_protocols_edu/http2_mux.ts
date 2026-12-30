/**
 * HTTP/2 multiplexing simulator: stream state machine, dynamic HPACK-style
 * header table compression, per-stream/connection flow-control windows,
 * and weighted priority scheduling.
 */

export type Http2StreamState = "idle" | "open" | "half_closed_local" | "closed";

export interface Http2Header {
  readonly name: string;
  readonly value: string;
}

export interface HpackEncodedHeader {
  readonly indexed: boolean;
  readonly index?: number;
  readonly name?: string;
  readonly value?: string;
}

export interface Http2Stream {
  readonly id: number;
  readonly weight: number;
  state: Http2StreamState;
  sendWindow: number;
  headersSent: readonly Http2Header[];
  bytesQueued: number;
  bytesSent: number;
}

const HPACK_STATIC_TABLE: readonly Http2Header[] = [
  { name: ":authority", value: "" },
  { name: ":method", value: "GET" },
  { name: ":method", value: "POST" },
  { name: ":path", value: "/" },
  { name: ":scheme", value: "https" },
  { name: ":status", value: "200" },
  { name: ":status", value: "404" },
];

export class HpackTableSim {
  private readonly maxEntries: number;
  private readonly dynamicTable: Http2Header[] = [];

  constructor(maxEntries = 16) {
    this.maxEntries = maxEntries;
  }

  private fullTable(): Http2Header[] {
    return [...HPACK_STATIC_TABLE, ...this.dynamicTable];
  }

  public encode(headers: readonly Http2Header[]): HpackEncodedHeader[] {
    const out: HpackEncodedHeader[] = [];
    for (const h of headers) {
      const table = this.fullTable();
      const idx = table.findIndex((e) => e.name === h.name && e.value === h.value);
      if (idx !== -1) {
        out.push({ indexed: true, index: idx + 1 });
      } else {
        out.push({ indexed: false, name: h.name, value: h.value });
        this.dynamicTable.unshift({ name: h.name, value: h.value });
        if (this.dynamicTable.length > this.maxEntries) {
          this.dynamicTable.pop();
        }
      }
    }
    return out;
  }

  public decode(encoded: readonly HpackEncodedHeader[]): Http2Header[] {
    const out: Http2Header[] = [];
    for (const tok of encoded) {
      if (tok.indexed && tok.index !== undefined) {
        const entry = this.fullTable()[tok.index - 1];
        if (!entry) throw new Error(`Invalid HPACK index: ${tok.index}`);
        out.push({ ...entry });
      } else {
        const header: Http2Header = { name: tok.name ?? "", value: tok.value ?? "" };
        out.push(header);
        this.dynamicTable.unshift(header);
        if (this.dynamicTable.length > this.maxEntries) {
          this.dynamicTable.pop();
        }
      }
    }
    return out;
  }

  public getDynamicSize(): number {
    return this.dynamicTable.length;
  }
}

export class Http2MultiplexerSim {
  public readonly initialWindow: number;
  private connectionWindow: number;
  private nextClientStreamId = 1;
  private readonly streams = new Map<number, Http2Stream>();
  private readonly encoderHpack = new HpackTableSim();
  private readonly decoderHpack = new HpackTableSim();
  private totalFramesSent = 0;

  constructor(initialWindow = 65535) {
    this.initialWindow = initialWindow;
    this.connectionWindow = initialWindow;
  }

  public openStream(
    headers: readonly Http2Header[],
    weight = 16,
    bodyBytes = 0
  ): { stream: Http2Stream; encodedHeaders: HpackEncodedHeader[]; decodedHeaders: Http2Header[] } {
    const id = this.nextClientStreamId;
    this.nextClientStreamId += 2;
    const encodedHeaders = this.encoderHpack.encode(headers);
    const decodedHeaders = this.decoderHpack.decode(encodedHeaders);

    const stream: Http2Stream = {
      id,
      weight: Math.max(1, Math.min(256, weight)),
      state: bodyBytes === 0 ? "half_closed_local" : "open",
      sendWindow: this.initialWindow,
      headersSent: decodedHeaders,
      bytesQueued: bodyBytes,
      bytesSent: 0,
    };
    this.streams.set(id, stream);
    this.totalFramesSent++;
    return { stream, encodedHeaders, decodedHeaders };
  }

  public grantWindow(streamId: number | 0, increment: number): void {
    if (increment <= 0) throw new Error("WINDOW_UPDATE increment must be positive");
    if (streamId === 0) {
      this.connectionWindow += increment;
    } else {
      const s = this.streams.get(streamId);
      if (!s) throw new Error(`Unknown stream ${streamId}`);
      s.sendWindow += increment;
    }
  }

  /**
   * Dispatch one DATA frame scheduling round weighted by stream weight,
   * respecting both per-stream and connection-level flow control windows.
   */
  public flushRound(maxFrameSize = 16384): Array<{ streamId: number; bytes: number }> {
    const active = Array.from(this.streams.values())
      .filter((s) => s.bytesQueued > 0 && s.sendWindow > 0 && s.state === "open")
      .sort((a, b) => b.weight - a.weight || a.id - b.id);

    const sent: Array<{ streamId: number; bytes: number }> = [];
    for (const s of active) {
      if (this.connectionWindow <= 0) break;
      const allowance = Math.min(s.bytesQueued, s.sendWindow, this.connectionWindow, maxFrameSize);
      if (allowance <= 0) continue;
      s.bytesQueued -= allowance;
      s.bytesSent += allowance;
      s.sendWindow -= allowance;
      this.connectionWindow -= allowance;
      this.totalFramesSent++;
      sent.push({ streamId: s.id, bytes: allowance });
      if (s.bytesQueued === 0) {
        s.state = "half_closed_local";
      }
    }
    return sent;
  }

  public closeStream(streamId: number): void {
    const s = this.streams.get(streamId);
    if (s) {
      s.state = "closed";
      s.bytesQueued = 0;
    }
  }

  public getSummary(): {
    connectionWindow: number;
    openStreams: number;
    totalFramesSent: number;
    dynamicHeaderEntries: number;
  } {
    const openStreams = Array.from(this.streams.values()).filter((s) => s.state !== "closed").length;
    return {
      connectionWindow: this.connectionWindow,
      openStreams,
      totalFramesSent: this.totalFramesSent,
      dynamicHeaderEntries: this.encoderHpack.getDynamicSize(),
    };
  }
}
