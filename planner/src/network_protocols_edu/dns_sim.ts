/**
 * Recursive DNS resolver simulator with TTL caching, CNAME chain following,
 * delegation tracing (root -> TLD -> authoritative), and negative caching.
 */

export type DnsRecordType = "A" | "AAAA" | "CNAME" | "NS" | "MX" | "TXT";

export interface DnsRecord {
  readonly name: string;
  readonly type: DnsRecordType;
  readonly value: string;
  readonly ttl: number;
}

export interface DnsCacheEntry {
  readonly records: readonly DnsRecord[];
  readonly expiresAt: number;
  readonly negative: boolean;
}

export interface DnsTraceHop {
  readonly server: string;
  readonly query: string;
  readonly result: string;
}

export interface DnsResolutionResult {
  readonly name: string;
  readonly type: DnsRecordType;
  readonly status: "NOERROR" | "NXDOMAIN" | "LOOP_DETECTED";
  readonly answers: readonly DnsRecord[];
  readonly cacheHit: boolean;
  readonly trace: readonly DnsTraceHop[];
  readonly cnameChain: readonly string[];
}

export class DnsResolverSim {
  private readonly zones = new Map<string, DnsRecord[]>();
  private readonly cache = new Map<string, DnsCacheEntry>();
  private nowSec = 0;
  private cacheHits = 0;
  private cacheMisses = 0;
  private upstreamQueries = 0;

  public advanceTime(seconds: number): void {
    this.nowSec += Math.max(0, seconds);
  }

  public getTime(): number {
    return this.nowSec;
  }

  public addRecord(record: DnsRecord): void {
    const key = `${record.name.toLowerCase()}|${record.type}`;
    const list = this.zones.get(key) ?? [];
    list.push({ ...record, name: record.name.toLowerCase() });
    this.zones.set(key, list);
  }

  private lookupCache(name: string, type: DnsRecordType): DnsCacheEntry | undefined {
    const key = `${name}|${type}`;
    const entry = this.cache.get(key);
    if (!entry) return undefined;
    if (entry.expiresAt <= this.nowSec) {
      this.cache.delete(key);
      return undefined;
    }
    return entry;
  }

  private storeCache(
    name: string,
    type: DnsRecordType,
    records: readonly DnsRecord[],
    ttl: number,
    negative = false
  ): void {
    this.cache.set(`${name}|${type}`, {
      records,
      expiresAt: this.nowSec + Math.max(1, ttl),
      negative,
    });
  }

  /**
   * Recursively resolve a domain name and record type, following CNAME chains
   * and recording every simulated resolver hop.
   */
  public resolve(rawName: string, type: DnsRecordType = "A", maxCnameHops = 6): DnsResolutionResult {
    const name = rawName.toLowerCase().replace(/\.$/, "");
    const trace: DnsTraceHop[] = [];
    const cnameChain: string[] = [];
    const visited = new Set<string>();

    let current = name;
    for (let hop = 0; hop <= maxCnameHops; hop++) {
      if (visited.has(current)) {
        return {
          name,
          type,
          status: "LOOP_DETECTED",
          answers: [],
          cacheHit: false,
          trace,
          cnameChain,
        };
      }
      visited.add(current);

      const cached = this.lookupCache(current, type);
      if (cached) {
        this.cacheHits++;
        trace.push({
          server: "local-cache",
          query: `${current} ${type}`,
          result: cached.negative ? "NEG_HIT" : `HIT (${cached.records.length})`,
        });
        return {
          name,
          type,
          status: cached.negative ? "NXDOMAIN" : "NOERROR",
          answers: cached.records,
          cacheHit: true,
          trace,
          cnameChain,
        };
      }

      this.cacheMisses++;
      this.upstreamQueries++;
      const labels = current.split(".");
      const tld = labels[labels.length - 1] ?? "";
      const sld = labels.length >= 2 ? `${labels[labels.length - 2]}.${tld}` : current;

      trace.push({ server: "root-ns", query: `${current} ${type}`, result: `REFERRAL .${tld}` });
      trace.push({ server: `tld-${tld}-ns`, query: `${current} ${type}`, result: `REFERRAL ${sld}` });

      const direct = this.zones.get(`${current}|${type}`);
      if (direct && direct.length > 0) {
        const minTtl = Math.min(...direct.map((r) => r.ttl));
        this.storeCache(current, type, direct, minTtl, false);
        trace.push({
          server: `auth-${sld}`,
          query: `${current} ${type}`,
          result: `ANSWER (${direct.length})`,
        });
        return {
          name,
          type,
          status: "NOERROR",
          answers: direct,
          cacheHit: false,
          trace,
          cnameChain,
        };
      }

      const cnames = this.zones.get(`${current}|CNAME`);
      if (cnames && cnames.length > 0) {
        const target = cnames[0]!.value.toLowerCase().replace(/\.$/, "");
        cnameChain.push(target);
        trace.push({
          server: `auth-${sld}`,
          query: `${current} ${type}`,
          result: `CNAME -> ${target}`,
        });
        current = target;
        continue;
      }

      this.storeCache(current, type, [], 60, true);
      trace.push({ server: `auth-${sld}`, query: `${current} ${type}`, result: "NXDOMAIN" });
      return {
        name,
        type,
        status: "NXDOMAIN",
        answers: [],
        cacheHit: false,
        trace,
        cnameChain,
      };
    }

    return {
      name,
      type,
      status: "LOOP_DETECTED",
      answers: [],
      cacheHit: false,
      trace,
      cnameChain,
    };
  }

  public getStats(): {
    cacheHits: number;
    cacheMisses: number;
    upstreamQueries: number;
    cacheEntries: number;
  } {
    return {
      cacheHits: this.cacheHits,
      cacheMisses: this.cacheMisses,
      upstreamQueries: this.upstreamQueries,
      cacheEntries: this.cache.size,
    };
  }
}
