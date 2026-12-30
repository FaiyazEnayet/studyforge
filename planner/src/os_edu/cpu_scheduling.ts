export interface ProcessSpec {
  readonly id: string;
  readonly arrivalTime: number;
  readonly burstTime: number;
  readonly priority?: number;
}

export interface GanttSlice {
  readonly processId: string;
  readonly start: number;
  readonly end: number;
  readonly queueLevel?: number;
}

export interface ProcessMetric {
  readonly id: string;
  readonly arrivalTime: number;
  readonly burstTime: number;
  readonly firstStartTime: number;
  readonly completionTime: number;
  readonly turnaroundTime: number;
  readonly waitingTime: number;
  readonly responseTime: number;
}

export interface CpuScheduleResult {
  readonly algorithm: string;
  readonly gantt: GanttSlice[];
  readonly metrics: ProcessMetric[];
  readonly avgTurnaroundTime: number;
  readonly avgWaitingTime: number;
  readonly avgResponseTime: number;
  readonly cpuUtilization: number;
}

function finalizeSchedule(
  algorithm: string,
  processes: ReadonlyArray<ProcessSpec>,
  gantt: GanttSlice[],
): CpuScheduleResult {
  const firstStart = new Map<string, number>();
  const completion = new Map<string, number>();
  let busyTime = 0;

  for (const slice of gantt) {
    if (slice.processId === "IDLE") continue;
    busyTime += slice.end - slice.start;
    if (!firstStart.has(slice.processId)) {
      firstStart.set(slice.processId, slice.start);
    }
    completion.set(slice.processId, slice.end);
  }

  const metrics: ProcessMetric[] = processes.map((p) => {
    const start = firstStart.get(p.id) ?? p.arrivalTime;
    const end = completion.get(p.id) ?? p.arrivalTime;
    const turnaround = end - p.arrivalTime;
    const waiting = turnaround - p.burstTime;
    const response = start - p.arrivalTime;
    return {
      id: p.id,
      arrivalTime: p.arrivalTime,
      burstTime: p.burstTime,
      firstStartTime: start,
      completionTime: end,
      turnaroundTime: turnaround,
      waitingTime: waiting,
      responseTime: response,
    };
  });

  const n = Math.max(1, metrics.length);
  const makespan = gantt.length > 0 ? (gantt[gantt.length - 1]?.end ?? 1) : 1;
  return {
    algorithm,
    gantt,
    metrics,
    avgTurnaroundTime: Math.round((metrics.reduce((a, m) => a + m.turnaroundTime, 0) / n) * 100) / 100,
    avgWaitingTime: Math.round((metrics.reduce((a, m) => a + m.waitingTime, 0) / n) * 100) / 100,
    avgResponseTime: Math.round((metrics.reduce((a, m) => a + m.responseTime, 0) / n) * 100) / 100,
    cpuUtilization: Math.round((busyTime / Math.max(1, makespan)) * 1000) / 1000,
  };
}

function appendSlice(gantt: GanttSlice[], processId: string, start: number, end: number, queueLevel?: number): void {
  if (end <= start) return;
  const last = gantt[gantt.length - 1];
  if (last && last.processId === processId && last.end === start && last.queueLevel === queueLevel) {
    gantt[gantt.length - 1] = { ...last, end };
  } else {
    gantt.push(queueLevel === undefined ? { processId, start, end } : { processId, start, end, queueLevel });
  }
}

export function scheduleFcfs(processes: ReadonlyArray<ProcessSpec>): CpuScheduleResult {
  const ordered = [...processes].sort((a, b) => a.arrivalTime - b.arrivalTime || a.id.localeCompare(b.id));
  const gantt: GanttSlice[] = [];
  let time = 0;
  for (const p of ordered) {
    if (time < p.arrivalTime) {
      appendSlice(gantt, "IDLE", time, p.arrivalTime);
      time = p.arrivalTime;
    }
    appendSlice(gantt, p.id, time, time + p.burstTime);
    time += p.burstTime;
  }
  return finalizeSchedule("FCFS", processes, gantt);
}

export function scheduleSjf(processes: ReadonlyArray<ProcessSpec>): CpuScheduleResult {
  const remaining = [...processes];
  const gantt: GanttSlice[] = [];
  let time = 0;

  while (remaining.length > 0) {
    const ready = remaining.filter((p) => p.arrivalTime <= time);
    if (ready.length === 0) {
      const nextArrival = Math.min(...remaining.map((p) => p.arrivalTime));
      appendSlice(gantt, "IDLE", time, nextArrival);
      time = nextArrival;
      continue;
    }
    ready.sort((a, b) => a.burstTime - b.burstTime || a.arrivalTime - b.arrivalTime || a.id.localeCompare(b.id));
    const chosen = ready[0]!;
    const idx = remaining.indexOf(chosen);
    remaining.splice(idx, 1);
    appendSlice(gantt, chosen.id, time, time + chosen.burstTime);
    time += chosen.burstTime;
  }
  return finalizeSchedule("SJF", processes, gantt);
}

export function scheduleSrtf(processes: ReadonlyArray<ProcessSpec>): CpuScheduleResult {
  const rem = new Map<string, number>();
  for (const p of processes) rem.set(p.id, p.burstTime);
  const gantt: GanttSlice[] = [];
  let time = 0;
  let completed = 0;

  while (completed < processes.length) {
    const ready = processes.filter((p) => p.arrivalTime <= time && (rem.get(p.id) ?? 0) > 0);
    if (ready.length === 0) {
      appendSlice(gantt, "IDLE", time, time + 1);
      time += 1;
      continue;
    }
    ready.sort((a, b) => (rem.get(a.id) ?? 0) - (rem.get(b.id) ?? 0) || a.arrivalTime - b.arrivalTime || a.id.localeCompare(b.id));
    const chosen = ready[0]!;
    appendSlice(gantt, chosen.id, time, time + 1);
    const nextRem = (rem.get(chosen.id) ?? 1) - 1;
    rem.set(chosen.id, nextRem);
    if (nextRem === 0) completed += 1;
    time += 1;
  }
  return finalizeSchedule("SRTF", processes, gantt);
}

export function scheduleRoundRobin(
  processes: ReadonlyArray<ProcessSpec>,
  quantum: number,
): CpuScheduleResult {
  if (quantum <= 0) throw new Error("Round-Robin quantum must be positive");
  const sorted = [...processes].sort((a, b) => a.arrivalTime - b.arrivalTime || a.id.localeCompare(b.id));
  const rem = new Map<string, number>(sorted.map((p) => [p.id, p.burstTime]));
  const queue: ProcessSpec[] = [];
  const gantt: GanttSlice[] = [];
  let nextIdx = 0;
  let time = 0;

  const enqueueArrivals = (): void => {
    while (nextIdx < sorted.length && sorted[nextIdx]!.arrivalTime <= time) {
      queue.push(sorted[nextIdx]!);
      nextIdx += 1;
    }
  };

  enqueueArrivals();
  while (queue.length > 0 || nextIdx < sorted.length) {
    if (queue.length === 0) {
      const nextArrival = sorted[nextIdx]!.arrivalTime;
      appendSlice(gantt, "IDLE", time, nextArrival);
      time = nextArrival;
      enqueueArrivals();
      continue;
    }
    const curr = queue.shift()!;
    const left = rem.get(curr.id) ?? 0;
    const run = Math.min(quantum, left);
    appendSlice(gantt, curr.id, time, time + run);
    time += run;
    rem.set(curr.id, left - run);
    enqueueArrivals();
    if (left - run > 0) queue.push(curr);
  }
  return finalizeSchedule(`RR(q=${quantum})`, processes, gantt);
}

export function scheduleMlfq(
  processes: ReadonlyArray<ProcessSpec>,
  quanta: ReadonlyArray<number> = [2, 4, 8],
): CpuScheduleResult {
  const levels = quanta.length;
  const queues: ProcessSpec[][] = Array.from({ length: levels }, () => []);
  const rem = new Map<string, number>(processes.map((p) => [p.id, p.burstTime]));
  const sorted = [...processes].sort((a, b) => a.arrivalTime - b.arrivalTime || a.id.localeCompare(b.id));
  const gantt: GanttSlice[] = [];
  let nextIdx = 0;
  let time = 0;

  const enqueueArrivals = (): void => {
    while (nextIdx < sorted.length && sorted[nextIdx]!.arrivalTime <= time) {
      queues[0]!.push(sorted[nextIdx]!);
      nextIdx += 1;
    }
  };

  enqueueArrivals();
  while (queues.some((q) => q.length > 0) || nextIdx < sorted.length) {
    const activeLevel = queues.findIndex((q) => q.length > 0);
    if (activeLevel === -1) {
      const nextArrival = sorted[nextIdx]!.arrivalTime;
      appendSlice(gantt, "IDLE", time, nextArrival);
      time = nextArrival;
      enqueueArrivals();
      continue;
    }
    const curr = queues[activeLevel]!.shift()!;
    const left = rem.get(curr.id) ?? 0;
    const run = Math.min(quanta[activeLevel] ?? 4, left);
    appendSlice(gantt, curr.id, time, time + run, activeLevel);
    time += run;
    rem.set(curr.id, left - run);
    enqueueArrivals();
    if (left - run > 0) {
      const nextLevel = Math.min(levels - 1, activeLevel + 1);
      queues[nextLevel]!.push(curr);
    }
  }
  return finalizeSchedule("MLFQ", processes, gantt);
}
