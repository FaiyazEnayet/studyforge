/**
 * OpenTelemetry-style lightweight tracing, latency histogram quantiles, and
 * PII-redacting structured log sink with zero external dependencies.
 */

export interface TraceSpan {
  readonly traceId: string;
  readonly spanId: string;
  readonly parentSpanId?: string;
  readonly name: string;
  readonly startMs: number;
  readonly endMs: number;
  readonly durationMs: number;
  readonly status: "ok" | "error";
  readonly attributes: Readonly<Record<string, string | number | boolean>>;
}

export class SpanRecorder {
  private readonly spans: TraceSpan[] = [];
  private seq = 0;

  startSpan(
    name: string,
    traceId: string,
    startMs = Date.now(),
    parentSpanId?: string,
    attributes?: Readonly<Record<string, string | number | boolean>>,
  ): (status?: "ok" | "error", endMs?: number) => TraceSpan {
    this.seq += 1;
    const spanId = `sp_${this.seq.toString(16).padStart(6, "0")}`;
    return (status: "ok" | "error" = "ok", endMs = Date.now()): TraceSpan => {
      const span: TraceSpan = {
        traceId,
        spanId,
        parentSpanId,
        name,
        startMs,
        endMs,
        durationMs: Math.max(0, endMs - startMs),
        status,
        attributes: attributes ?? {},
      };
      this.spans.push(span);
      return span;
    };
  }

  getSpans(traceId?: string): readonly TraceSpan[] {
    if (!traceId) return [...this.spans];
    return this.spans.filter((s) => s.traceId === traceId);
  }
}

export interface HistogramSummary {
  readonly count: number;
  readonly min: number;
  readonly max: number;
  readonly mean: number;
  readonly p50: number;
  readonly p90: number;
  readonly p95: number;
  readonly p99: number;
}

export class LatencyHistogram {
  private readonly samples: number[] = [];

  record(durationMs: number): void {
    if (Number.isFinite(durationMs) && durationMs >= 0) {
      this.samples.push(durationMs);
    }
  }

  summary(): HistogramSummary {
    if (this.samples.length === 0) {
      return { count: 0, min: 0, max: 0, mean: 0, p50: 0, p90: 0, p95: 0, p99: 0 };
    }
    const sorted = [...this.samples].sort((a, b) => a - b);
    const pct = (p: number): number =>
      sorted[Math.min(sorted.length - 1, Math.max(0, Math.floor((sorted.length - 1) * p)))]!;
    const sum = sorted.reduce((a, b) => a + b, 0);
    return {
      count: sorted.length,
      min: sorted[0]!,
      max: sorted[sorted.length - 1]!,
      mean: Math.round((sum / sorted.length) * 100) / 100,
      p50: pct(0.5),
      p90: pct(0.9),
      p95: pct(0.95),
      p99: pct(0.99),
    };
  }
}

const EMAIL_RE = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
const PHONE_RE = /\b\d{3}[-.\s]?\d{3}[-.\s]?\d{4}\b/g;

/**
 * Redact common PII tokens (emails and US-style phone numbers) from log text.
 */
export function redactPii(text: string): string {
  return text.replace(EMAIL_RE, "[REDACTED_EMAIL]").replace(PHONE_RE, "[REDACTED_PHONE]");
}

export interface LogEntry {
  readonly level: "debug" | "info" | "warn" | "error";
  readonly message: string;
  readonly timestampMs: number;
  readonly context?: Readonly<Record<string, string | number | boolean>>;
}

export class StructuredLogger {
  private readonly entries: LogEntry[] = [];

  log(
    level: LogEntry["level"],
    message: string,
    context?: Readonly<Record<string, string | number | boolean>>,
    timestampMs = Date.now(),
  ): LogEntry {
    const entry: LogEntry = {
      level,
      message: redactPii(message),
      timestampMs,
      context,
    };
    this.entries.push(entry);
    return entry;
  }

  getEntries(level?: LogEntry["level"]): readonly LogEntry[] {
    if (!level) return [...this.entries];
    return this.entries.filter((e) => e.level === level);
  }
}
