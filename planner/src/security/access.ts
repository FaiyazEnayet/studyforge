/**
 * Security utilities: RBAC/ABAC access policy evaluator, token-bucket and
 * sliding-window rate limiters, HTML sanitizer, and Content-Security-Policy
 * header builder.
 */

export type RoleName = "owner" | "editor" | "viewer" | "guest";

export interface AccessPolicy {
  readonly role: RoleName;
  readonly resource: "schedule" | "deck" | "settings" | "audit";
  readonly action: "read" | "write" | "delete" | "share";
  readonly isOwner?: boolean;
  readonly isPublic?: boolean;
}

const ROLE_MATRIX: Readonly<Record<RoleName, readonly string[]>> = {
  owner: ["read", "write", "delete", "share"],
  editor: ["read", "write"],
  viewer: ["read"],
  guest: ["read"],
};

/**
 * Evaluate RBAC + simple ABAC ownership/visibility rules.
 */
export function evaluateAccessPolicy(policy: AccessPolicy): boolean {
  if (policy.isOwner) return true;
  if (policy.resource === "audit" && policy.role !== "owner") return false;
  if (policy.resource === "settings" && policy.action !== "read") return policy.role === "owner";
  if (policy.role === "guest") {
    return policy.action === "read" && Boolean(policy.isPublic);
  }
  return ROLE_MATRIX[policy.role].includes(policy.action);
}

/**
 * Deterministic token-bucket rate limiter with injectable clock.
 */
export class TokenBucketRateLimiter {
  private readonly capacity: number;
  private readonly refillPerSec: number;
  private readonly buckets = new Map<string, { tokens: number; lastRefillMs: number }>();

  constructor(capacity: number, refillPerSec: number) {
    this.capacity = Math.max(1, capacity);
    this.refillPerSec = Math.max(0.01, refillPerSec);
  }

  allow(key: string, cost = 1, nowMs = Date.now()): boolean {
    const existing = this.buckets.get(key) ?? { tokens: this.capacity, lastRefillMs: nowMs };
    const elapsedSec = Math.max(0, (nowMs - existing.lastRefillMs) / 1000);
    const refilled = Math.min(this.capacity, existing.tokens + elapsedSec * this.refillPerSec);
    if (refilled < cost) {
      this.buckets.set(key, { tokens: refilled, lastRefillMs: nowMs });
      return false;
    }
    this.buckets.set(key, { tokens: refilled - cost, lastRefillMs: nowMs });
    return true;
  }
}

/**
 * Deterministic sliding-window request limiter.
 */
export class SlidingWindowLimiter {
  private readonly maxRequests: number;
  private readonly windowMs: number;
  private readonly logs = new Map<string, number[]>();

  constructor(maxRequests: number, windowMs: number) {
    this.maxRequests = Math.max(1, Math.floor(maxRequests));
    this.windowMs = Math.max(100, Math.floor(windowMs));
  }

  allow(key: string, nowMs = Date.now()): boolean {
    const cutoff = nowMs - this.windowMs;
    const recent = (this.logs.get(key) ?? []).filter((ts) => ts > cutoff);
    if (recent.length >= this.maxRequests) {
      this.logs.set(key, recent);
      return false;
    }
    recent.push(nowMs);
    this.logs.set(key, recent);
    return true;
  }
}

/**
 * Strip script/iframe tags and inline event handlers from untrusted HTML snippets.
 */
export function sanitizeHtmlSnippet(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<iframe[\s\S]*?<\/iframe>/gi, "")
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(/javascript:/gi, "");
}

/**
 * Build a strict Content-Security-Policy header string.
 */
export function buildCspHeader(options?: {
  readonly allowInlineStyles?: boolean;
  readonly connectSources?: readonly string[];
}): string {
  const styleSrc = options?.allowInlineStyles ? "'self' 'unsafe-inline'" : "'self'";
  const connect = options?.connectSources?.length
    ? `'self' ${options.connectSources.join(" ")}`
    : "'self'";
  return [
    "default-src 'self'",
    "script-src 'self'",
    `style-src ${styleSrc}`,
    "img-src 'self' data:",
    `connect-src ${connect}`,
    "frame-ancestors 'none'",
    "base-uri 'self'",
  ].join("; ");
}
