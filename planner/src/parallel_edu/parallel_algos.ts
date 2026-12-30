/**
 * Parallel algorithm traces: Blelloch prefix scan, tree reduction,
 * bitonic sorting network, and parallel merge sort step analysis.
 */

export interface ReductionLevel {
  readonly level: number;
  readonly values: readonly number[];
  readonly operations: number;
}

export interface ReductionTrace {
  readonly operation: "sum" | "min" | "max" | "prod";
  readonly input: readonly number[];
  readonly result: number;
  readonly work: number;
  readonly span: number;
  readonly levels: readonly ReductionLevel[];
}

export interface ScanStep {
  readonly phase: "upsweep" | "downsweep";
  readonly stride: number;
  readonly values: readonly number[];
  readonly operations: number;
}

export interface BlellochScanTrace {
  readonly input: readonly number[];
  readonly paddedLength: number;
  readonly exclusivePrefix: readonly number[];
  readonly inclusivePrefix: readonly number[];
  readonly total: number;
  readonly work: number;
  readonly span: number;
  readonly steps: readonly ScanStep[];
}

export interface BitonicComparator {
  readonly i: number;
  readonly j: number;
  readonly ascending: boolean;
  readonly swapped: boolean;
}

export interface BitonicStage {
  readonly k: number;
  readonly j: number;
  readonly comparators: readonly BitonicComparator[];
  readonly arrayAfter: readonly number[];
}

export interface BitonicSortTrace {
  readonly input: readonly number[];
  readonly output: readonly number[];
  readonly stageCount: number;
  readonly totalComparators: number;
  readonly totalSwaps: number;
  readonly depth: number;
  readonly stages: readonly BitonicStage[];
}

export interface ParallelMergeTrace {
  readonly input: readonly number[];
  readonly output: readonly number[];
  readonly rounds: number;
  readonly work: number;
  readonly span: number;
}

function nextPowerOfTwo(n: number): number {
  let p = 1;
  while (p < n) p <<= 1;
  return p;
}

/**
 * Compute a parallel binary-tree reduction trace with exact work and span.
 */
export function traceParallelReduction(
  input: readonly number[],
  operation: "sum" | "min" | "max" | "prod" = "sum"
): ReductionTrace {
  if (input.length === 0) {
    const identity =
      operation === "sum"
        ? 0
        : operation === "prod"
          ? 1
          : operation === "min"
            ? Number.POSITIVE_INFINITY
            : Number.NEGATIVE_INFINITY;
    return { operation, input: [], result: identity, work: 0, span: 0, levels: [] };
  }

  const combine = (a: number, b: number): number => {
    switch (operation) {
      case "sum":
        return a + b;
      case "prod":
        return a * b;
      case "min":
        return Math.min(a, b);
      case "max":
        return Math.max(a, b);
    }
  };

  let current = input.slice();
  const levels: ReductionLevel[] = [{ level: 0, values: current.slice(), operations: 0 }];
  let totalWork = 0;
  let span = 0;

  while (current.length > 1) {
    const next: number[] = [];
    let ops = 0;
    for (let i = 0; i < current.length; i += 2) {
      if (i + 1 < current.length) {
        next.push(combine(current[i]!, current[i + 1]!));
        ops++;
      } else {
        next.push(current[i]!);
      }
    }
    totalWork += ops;
    span++;
    levels.push({ level: span, values: next.slice(), operations: ops });
    current = next;
  }

  return {
    operation,
    input: input.slice(),
    result: current[0]!,
    work: totalWork,
    span,
    levels,
  };
}

/**
 * Work-efficient Blelloch exclusive and inclusive prefix scan.
 * Input is padded with zeros to the next power of two internally.
 */
export function traceBlellochScan(input: readonly number[]): BlellochScanTrace {
  if (input.length === 0) {
    return {
      input: [],
      paddedLength: 0,
      exclusivePrefix: [],
      inclusivePrefix: [],
      total: 0,
      work: 0,
      span: 0,
      steps: [],
    };
  }

  const m = nextPowerOfTwo(Math.max(2, input.length));
  const arr = new Array<number>(m).fill(0);
  for (let i = 0; i < input.length; i++) {
    arr[i] = input[i]!;
  }

  const steps: ScanStep[] = [];
  let work = 0;
  let span = 0;

  // Upsweep (reduce) phase
  for (let stride = 1; stride < m; stride <<= 1) {
    const stepSize = stride << 1;
    let ops = 0;
    for (let i = 0; i < m; i += stepSize) {
      const leftIdx = i + stride - 1;
      const rightIdx = i + stepSize - 1;
      arr[rightIdx] = (arr[rightIdx] ?? 0) + (arr[leftIdx] ?? 0);
      ops++;
    }
    work += ops;
    span++;
    steps.push({ phase: "upsweep", stride, values: arr.slice(), operations: ops });
  }

  const total = arr[m - 1] ?? 0;
  arr[m - 1] = 0;

  // Downsweep phase
  for (let stride = m >> 1; stride >= 1; stride >>= 1) {
    const stepSize = stride << 1;
    let ops = 0;
    for (let i = 0; i < m; i += stepSize) {
      const leftIdx = i + stride - 1;
      const rightIdx = i + stepSize - 1;
      const t = arr[leftIdx] ?? 0;
      arr[leftIdx] = arr[rightIdx] ?? 0;
      arr[rightIdx] = (arr[rightIdx] ?? 0) + t;
      ops++;
    }
    work += ops;
    span++;
    steps.push({ phase: "downsweep", stride, values: arr.slice(), operations: ops });
  }

  const exclusivePrefix = arr.slice(0, input.length);
  const inclusivePrefix = exclusivePrefix.map((val, idx) => val + (input[idx] ?? 0));

  return {
    input: input.slice(),
    paddedLength: m,
    exclusivePrefix,
    inclusivePrefix,
    total,
    work,
    span,
    steps,
  };
}

/**
 * Trace Batcher's bitonic sorting network on a power-of-two array.
 * For non-power-of-two inputs, pads with +Infinity internally.
 */
export function traceBitonicSort(input: readonly number[]): BitonicSortTrace {
  if (input.length <= 1) {
    return {
      input: input.slice(),
      output: input.slice(),
      stageCount: 0,
      totalComparators: 0,
      totalSwaps: 0,
      depth: 0,
      stages: [],
    };
  }

  const n = nextPowerOfTwo(input.length);
  const arr = new Array<number>(n).fill(Number.POSITIVE_INFINITY);
  for (let i = 0; i < input.length; i++) {
    arr[i] = input[i]!;
  }

  const stages: BitonicStage[] = [];
  let totalComparators = 0;
  let totalSwaps = 0;

  for (let k = 2; k <= n; k <<= 1) {
    for (let j = k >> 1; j > 0; j >>= 1) {
      const comparators: BitonicComparator[] = [];
      for (let i = 0; i < n; i++) {
        const partner = i ^ j;
        if (partner > i) {
          const ascending = (i & k) === 0;
          const a = arr[i]!;
          const b = arr[partner]!;
          const shouldSwap = ascending ? a > b : a < b;
          if (shouldSwap) {
            arr[i] = b;
            arr[partner] = a;
            totalSwaps++;
          }
          totalComparators++;
          comparators.push({ i, j: partner, ascending, swapped: shouldSwap });
        }
      }
      stages.push({ k, j, comparators, arrayAfter: arr.slice(0, input.length) });
    }
  }

  return {
    input: input.slice(),
    output: arr.slice(0, input.length),
    stageCount: stages.length,
    totalComparators,
    totalSwaps,
    depth: stages.length,
    stages,
  };
}

function binarySearchCount(arr: readonly number[], value: number): number {
  let lo = 0;
  let hi = arr.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if ((arr[mid] ?? 0) < value) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/**
 * Compute parallel merge rank positions for merging two sorted arrays.
 */
export function parallelMergeSorted(
  left: readonly number[],
  right: readonly number[]
): number[] {
  const out = new Array<number>(left.length + right.length);
  for (let i = 0; i < left.length; i++) {
    const v = left[i]!;
    const pos = i + binarySearchCount(right, v);
    out[pos] = v;
  }
  for (let j = 0; j < right.length; j++) {
    const v = right[j]!;
    // Break ties stably so left elements precede equal right elements.
    let lo = 0;
    let hi = left.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if ((left[mid] ?? 0) <= v) lo = mid + 1;
      else hi = mid;
    }
    const pos = j + lo;
    out[pos] = v;
  }
  return out;
}

/**
 * Trace bottom-up parallel merge sort with theoretical O(n log n) work
 * and O(log^3 n) span using binary-search parallel merging.
 */
export function traceParallelMergeSort(input: readonly number[]): ParallelMergeTrace {
  if (input.length <= 1) {
    return { input: input.slice(), output: input.slice(), rounds: 0, work: 0, span: 0 };
  }

  let runs: number[][] = input.map((v) => [v]);
  let rounds = 0;
  let work = 0;
  let span = 0;

  while (runs.length > 1) {
    const nextRuns: number[][] = [];
    let maxRunSize = 0;
    for (let i = 0; i < runs.length; i += 2) {
      if (i + 1 < runs.length) {
        const left = runs[i]!;
        const right = runs[i + 1]!;
        const merged = parallelMergeSorted(left, right);
        nextRuns.push(merged);
        work += merged.length;
        maxRunSize = Math.max(maxRunSize, merged.length);
      } else {
        nextRuns.push(runs[i]!);
      }
    }
    rounds++;
    span += Math.ceil(Math.log2(Math.max(2, maxRunSize)));
    runs = nextRuns;
  }

  return {
    input: input.slice(),
    output: runs[0] ?? [],
    rounds,
    work,
    span,
  };
}
