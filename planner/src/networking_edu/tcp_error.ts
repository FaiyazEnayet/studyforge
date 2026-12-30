export interface TcpRttPoint {
  readonly rtt: number;
  readonly cwnd: number;
  readonly ssthresh: number;
  readonly state: "slow_start" | "congestion_avoidance" | "loss";
}

export function simulateTcpReno(params: {
  rtts: number;
  initialCwnd?: number;
  initialSsthresh?: number;
  lossRtts?: ReadonlyArray<number>;
}): TcpRttPoint[] {
  let cwnd = params.initialCwnd ?? 1;
  let ssthresh = params.initialSsthresh ?? 16;
  const losses = new Set(params.lossRtts ?? []);
  const trace: TcpRttPoint[] = [];

  for (let rtt = 1; rtt <= params.rtts; rtt += 1) {
    if (losses.has(rtt)) {
      ssthresh = Math.max(2, Math.floor(cwnd / 2));
      cwnd = ssthresh;
      trace.push({ rtt, cwnd: round2(cwnd), ssthresh, state: "loss" });
      continue;
    }
    if (cwnd < ssthresh) {
      trace.push({ rtt, cwnd: round2(cwnd), ssthresh, state: "slow_start" });
      cwnd = Math.min(ssthresh, cwnd * 2);
    } else {
      trace.push({ rtt, cwnd: round2(cwnd), ssthresh, state: "congestion_avoidance" });
      cwnd += 1;
    }
  }
  return trace;
}

export function simulateTcpCubic(params: {
  rtts: number;
  initialCwnd?: number;
  initialSsthresh?: number;
  lossRtts?: ReadonlyArray<number>;
  c?: number;
  beta?: number;
}): TcpRttPoint[] {
  const C = params.c ?? 0.4;
  const beta = params.beta ?? 0.7;
  let cwnd = params.initialCwnd ?? 1;
  let ssthresh = params.initialSsthresh ?? 16;
  let wMax = cwnd;
  let lastLossRtt = 0;
  const losses = new Set(params.lossRtts ?? []);
  const trace: TcpRttPoint[] = [];

  for (let rtt = 1; rtt <= params.rtts; rtt += 1) {
    if (losses.has(rtt)) {
      wMax = cwnd;
      ssthresh = Math.max(2, Math.floor(cwnd * beta));
      cwnd = ssthresh;
      lastLossRtt = rtt;
      trace.push({ rtt, cwnd: round2(cwnd), ssthresh, state: "loss" });
      continue;
    }
    if (cwnd < ssthresh && lastLossRtt === 0) {
      trace.push({ rtt, cwnd: round2(cwnd), ssthresh, state: "slow_start" });
      cwnd *= 2;
    } else {
      const k = Math.cbrt((wMax * (1 - beta)) / C);
      const t = rtt - lastLossRtt;
      const cubicTarget = C * Math.pow(t - k, 3) + wMax;
      cwnd = Math.max(cwnd + 0.5, cubicTarget);
      trace.push({ rtt, cwnd: round2(cwnd), ssthresh, state: "congestion_avoidance" });
    }
  }
  return trace;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function computeCrcRemainder(dataBits: string, generatorBits: string): string {
  const gen = generatorBits.replace(/^0+/, "");
  if (!/^[01]+$/.test(dataBits) || !/^[01]+$/.test(gen) || gen.length < 2) {
    throw new Error("Invalid binary input for CRC");
  }
  const padded = (dataBits + "0".repeat(gen.length - 1)).split("");
  for (let i = 0; i <= padded.length - gen.length; i += 1) {
    if (padded[i] === "1") {
      for (let j = 0; j < gen.length; j += 1) {
        padded[i + j] = padded[i + j] === gen[j] ? "0" : "1";
      }
    }
  }
  return padded.slice(padded.length - (gen.length - 1)).join("");
}

export function encodeHamming74(dataBits4: string): string {
  if (!/^[01]{4}$/.test(dataBits4)) {
    throw new Error("Hamming(7,4) expects exactly 4 binary digits");
  }
  const d1 = Number(dataBits4[0]);
  const d2 = Number(dataBits4[1]);
  const d3 = Number(dataBits4[2]);
  const d4 = Number(dataBits4[3]);
  const p1 = d1 ^ d2 ^ d4;
  const p2 = d1 ^ d3 ^ d4;
  const p3 = d2 ^ d3 ^ d4;
  return `${p1}${p2}${d1}${p3}${d2}${d3}${d4}`;
}

export function decodeHamming74(codeword7: string): {
  dataBits4: string;
  errorPosition: number;
  correctedCodeword: string;
} {
  if (!/^[01]{7}$/.test(codeword7)) {
    throw new Error("Hamming(7,4) decoder expects exactly 7 binary digits");
  }
  const b = codeword7.split("").map(Number);
  const s1 = b[0]! ^ b[2]! ^ b[4]! ^ b[6]!;
  const s2 = b[1]! ^ b[2]! ^ b[5]! ^ b[6]!;
  const s3 = b[3]! ^ b[4]! ^ b[5]! ^ b[6]!;
  const errorPosition = s1 + s2 * 2 + s3 * 4;
  if (errorPosition > 0) {
    b[errorPosition - 1] = b[errorPosition - 1]! ^ 1;
  }
  return {
    dataBits4: `${b[2]}${b[4]}${b[5]}${b[6]}`,
    errorPosition,
    correctedCodeword: b.join(""),
  };
}
