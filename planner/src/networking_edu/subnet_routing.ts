export interface SubnetInfo {
  readonly cidr: string;
  readonly networkAddress: string;
  readonly broadcastAddress: string;
  readonly firstHost: string;
  readonly lastHost: string;
  readonly netmask: string;
  readonly prefixLength: number;
  readonly totalAddresses: number;
  readonly usableHosts: number;
}

export function ipv4ToInt(ip: string): number {
  const parts = ip.trim().split(".").map(Number);
  if (parts.length !== 4 || parts.some((p) => !Number.isInteger(p) || p < 0 || p > 255)) {
    throw new Error(`Invalid IPv4 address: ${ip}`);
  }
  return (((parts[0]! << 24) >>> 0) + (parts[1]! << 16) + (parts[2]! << 8) + parts[3]!) >>> 0;
}

export function intToIpv4(val: number): string {
  const u = val >>> 0;
  return `${(u >>> 24) & 255}.${(u >>> 16) & 255}.${(u >>> 8) & 255}.${u & 255}`;
}

export function analyzeCidr(cidr: string): SubnetInfo {
  const [ipStr, prefixStr] = cidr.split("/");
  const prefixLength = Number(prefixStr);
  if (!ipStr || !Number.isInteger(prefixLength) || prefixLength < 0 || prefixLength > 32) {
    throw new Error(`Invalid CIDR notation: ${cidr}`);
  }
  const mask = prefixLength === 0 ? 0 : (0xffffffff << (32 - prefixLength)) >>> 0;
  const network = (ipv4ToInt(ipStr) & mask) >>> 0;
  const broadcast = (network | (~mask >>> 0)) >>> 0;
  const totalAddresses = Math.pow(2, 32 - prefixLength);
  const usableHosts = prefixLength >= 31 ? totalAddresses : Math.max(0, totalAddresses - 2);
  const firstHost = prefixLength >= 31 ? network : (network + 1) >>> 0;
  const lastHost = prefixLength >= 31 ? broadcast : (broadcast - 1) >>> 0;

  return {
    cidr: `${intToIpv4(network)}/${prefixLength}`,
    networkAddress: intToIpv4(network),
    broadcastAddress: intToIpv4(broadcast),
    firstHost: intToIpv4(firstHost),
    lastHost: intToIpv4(lastHost),
    netmask: intToIpv4(mask),
    prefixLength,
    totalAddresses,
    usableHosts,
  };
}

export function allocateVlsmSubnets(
  baseCidr: string,
  requests: ReadonlyArray<{ readonly name: string; readonly requiredHosts: number }>,
): Array<{ name: string; requiredHosts: number; subnet: SubnetInfo }> {
  const base = analyzeCidr(baseCidr);
  let cursor = ipv4ToInt(base.networkAddress);
  const baseEnd = ipv4ToInt(base.broadcastAddress);

  const ordered = [...requests].sort((a, b) => b.requiredHosts - a.requiredHosts);
  const allocations: Array<{ name: string; requiredHosts: number; subnet: SubnetInfo }> = [];

  for (const req of ordered) {
    let hostBits = 0;
    while (Math.pow(2, hostBits) - 2 < req.requiredHosts && hostBits < 30) {
      hostBits += 1;
    }
    const prefix = 32 - hostBits;
    const blockSize = Math.pow(2, hostBits);
    const alignedStart = Math.ceil(cursor / blockSize) * blockSize;
    if (alignedStart + blockSize - 1 > baseEnd) {
      throw new Error(`Insufficient space in ${baseCidr} for subnet '${req.name}'`);
    }
    allocations.push({
      name: req.name,
      requiredHosts: req.requiredHosts,
      subnet: analyzeCidr(`${intToIpv4(alignedStart)}/${prefix}`),
    });
    cursor = alignedStart + blockSize;
  }
  return allocations;
}

export interface NetworkLink {
  readonly from: string;
  readonly to: string;
  readonly cost: number;
}

export interface BellmanFordResult {
  readonly distances: Record<string, number>;
  readonly nextHop: Record<string, string | null>;
  readonly hasNegativeCycle: boolean;
}

export function runBellmanFord(
  nodes: ReadonlyArray<string>,
  links: ReadonlyArray<NetworkLink>,
  source: string,
): BellmanFordResult {
  const distances: Record<string, number> = {};
  const nextHop: Record<string, string | null> = {};
  for (const n of nodes) {
    distances[n] = n === source ? 0 : Infinity;
    nextHop[n] = n === source ? source : null;
  }

  for (let iter = 0; iter < nodes.length - 1; iter += 1) {
    let updated = false;
    for (const link of links) {
      const du = distances[link.from] ?? Infinity;
      const dv = distances[link.to] ?? Infinity;
      if (Number.isFinite(du) && du + link.cost < dv) {
        distances[link.to] = du + link.cost;
        nextHop[link.to] = link.from === source ? link.to : nextHop[link.from] ?? null;
        updated = true;
      }
    }
    if (!updated) break;
  }

  let hasNegativeCycle = false;
  for (const link of links) {
    const du = distances[link.from] ?? Infinity;
    const dv = distances[link.to] ?? Infinity;
    if (Number.isFinite(du) && du + link.cost < dv) {
      hasNegativeCycle = true;
      break;
    }
  }

  return { distances, nextHop, hasNegativeCycle };
}
