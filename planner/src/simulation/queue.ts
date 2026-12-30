/**
 * Discrete-event queue/capacity simulator and stratified Latin Hypercube
 * Sampler (LHS) for study-load stress testing.
 */

import { SeededRng } from "../core/prng.js";

export interface QueueJob {
  readonly id: string;
  readonly arrivalMinute: number;
  readonly serviceMinutes: number;
}

export interface QueueSimReport {
  readonly completedJobs: number;
  readonly avgWaitMinutes: number;
  readonly maxWaitMinutes: number;
  readonly utilization: number;
  readonly totalSpanMinutes: number;
}

/**
 * Simulate a single- or multi-server FIFO study-task queue.
 */
export function simulateTaskQueue(
  jobs: readonly QueueJob[],
  servers = 1,
): QueueSimReport {
  if (jobs.length === 0) {
    return { completedJobs: 0, avgWaitMinutes: 0, maxWaitMinutes: 0, utilization: 0, totalSpanMinutes: 0 };
  }

  const k = Math.max(1, Math.floor(servers));
  const serverFreeAt = new Array<number>(k).fill(0);
  const sorted = [...jobs].sort((a, b) => a.arrivalMinute - b.arrivalMinute || a.id.localeCompare(b.id));

  let waitSum = 0;
  let maxWait = 0;
  let totalService = 0;
  let minArrival = sorted[0]!.arrivalMinute;
  let maxFinish = 0;

  for (const job of sorted) {
    let bestServer = 0;
    for (let s = 1; s < k; s += 1) {
      if (serverFreeAt[s]! < serverFreeAt[bestServer]!) bestServer = s;
    }
    const start = Math.max(job.arrivalMinute, serverFreeAt[bestServer]!);
    const wait = start - job.arrivalMinute;
    const finish = start + Math.max(0, job.serviceMinutes);
    serverFreeAt[bestServer] = finish;

    waitSum += wait;
    if (wait > maxWait) maxWait = wait;
    totalService += Math.max(0, job.serviceMinutes);
    if (job.arrivalMinute < minArrival) minArrival = job.arrivalMinute;
    if (finish > maxFinish) maxFinish = finish;
  }

  const span = Math.max(1, maxFinish - minArrival);
  return {
    completedJobs: sorted.length,
    avgWaitMinutes: Math.round((waitSum / sorted.length) * 100) / 100,
    maxWaitMinutes: Math.round(maxWait * 100) / 100,
    utilization: Math.round(Math.min(1, totalService / (span * k)) * 10000) / 10000,
    totalSpanMinutes: Math.round(span),
  };
}

/**
 * Generate a deterministic stratified Latin Hypercube Sample (LHS) matrix of
 * shape `(samples x dimensions)` with values in `[0, 1)`.
 */
export function latinHypercubeSample(
  samples: number,
  dimensions: number,
  seed = 12345,
): number[][] {
  const n = Math.max(1, Math.floor(samples));
  const d = Math.max(1, Math.floor(dimensions));
  const rng = new SeededRng(seed);
  const out: number[][] = Array.from({ length: n }, () => new Array<number>(d).fill(0));

  for (let dim = 0; dim < d; dim += 1) {
    const strata = Array.from({ length: n }, (_, i) => (i + rng.nextFloat()) / n);
    const shuffled = rng.shuffle(strata);
    for (let i = 0; i < n; i += 1) {
      out[i]![dim] = Math.round(shuffled[i]! * 100000) / 100000;
    }
  }
  return out;
}
