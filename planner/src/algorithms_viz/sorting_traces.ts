export interface SortStep {
  readonly kind: "compare" | "swap" | "overwrite" | "pivot" | "done";
  readonly indices: readonly number[];
  readonly array: readonly number[];
  readonly note?: string;
}

export interface SortTraceResult {
  readonly algorithm: string;
  readonly sorted: readonly number[];
  readonly comparisons: number;
  readonly swaps: number;
  readonly steps: readonly SortStep[];
}

export function traceInsertionSort(input: ReadonlyArray<number>): SortTraceResult {
  const arr = [...input];
  const steps: SortStep[] = [];
  let comparisons = 0;
  let swaps = 0;

  for (let i = 1; i < arr.length; i += 1) {
    const key = arr[i]!;
    let j = i - 1;
    while (j >= 0) {
      comparisons += 1;
      steps.push({ kind: "compare", indices: [j, j + 1], array: [...arr] });
      if ((arr[j] ?? 0) > key) {
        arr[j + 1] = arr[j]!;
        swaps += 1;
        steps.push({ kind: "overwrite", indices: [j + 1], array: [...arr] });
        j -= 1;
      } else {
        break;
      }
    }
    arr[j + 1] = key;
    steps.push({ kind: "overwrite", indices: [j + 1], array: [...arr] });
  }
  steps.push({ kind: "done", indices: [], array: [...arr] });
  return { algorithm: "insertion_sort", sorted: arr, comparisons, swaps, steps };
}

export function traceQuickSort(input: ReadonlyArray<number>): SortTraceResult {
  const arr = [...input];
  const steps: SortStep[] = [];
  let comparisons = 0;
  let swaps = 0;

  const swap = (i: number, j: number): void => {
    if (i === j) return;
    const tmp = arr[i]!;
    arr[i] = arr[j]!;
    arr[j] = tmp;
    swaps += 1;
    steps.push({ kind: "swap", indices: [i, j], array: [...arr] });
  };

  const partition = (lo: number, hi: number): number => {
    const pivot = arr[hi]!;
    steps.push({ kind: "pivot", indices: [hi], array: [...arr], note: `pivot=${pivot}` });
    let i = lo;
    for (let j = lo; j < hi; j += 1) {
      comparisons += 1;
      steps.push({ kind: "compare", indices: [j, hi], array: [...arr] });
      if ((arr[j] ?? 0) <= pivot) {
        swap(i, j);
        i += 1;
      }
    }
    swap(i, hi);
    return i;
  };

  const sort = (lo: number, hi: number): void => {
    if (lo >= hi) return;
    const p = partition(lo, hi);
    sort(lo, p - 1);
    sort(p + 1, hi);
  };

  sort(0, arr.length - 1);
  steps.push({ kind: "done", indices: [], array: [...arr] });
  return { algorithm: "quicksort", sorted: arr, comparisons, swaps, steps };
}

export function traceMergeSort(input: ReadonlyArray<number>): SortTraceResult {
  const arr = [...input];
  const steps: SortStep[] = [];
  let comparisons = 0;
  let swaps = 0;

  const merge = (lo: number, mid: number, hi: number): void => {
    const left = arr.slice(lo, mid + 1);
    const right = arr.slice(mid + 1, hi + 1);
    let i = 0;
    let j = 0;
    let k = lo;
    while (i < left.length && j < right.length) {
      comparisons += 1;
      steps.push({ kind: "compare", indices: [lo + i, mid + 1 + j], array: [...arr] });
      if ((left[i] ?? 0) <= (right[j] ?? 0)) {
        arr[k] = left[i]!;
        i += 1;
      } else {
        arr[k] = right[j]!;
        j += 1;
      }
      swaps += 1;
      steps.push({ kind: "overwrite", indices: [k], array: [...arr] });
      k += 1;
    }
    while (i < left.length) {
      arr[k] = left[i]!;
      steps.push({ kind: "overwrite", indices: [k], array: [...arr] });
      i += 1;
      k += 1;
    }
    while (j < right.length) {
      arr[k] = right[j]!;
      steps.push({ kind: "overwrite", indices: [k], array: [...arr] });
      j += 1;
      k += 1;
    }
  };

  const sort = (lo: number, hi: number): void => {
    if (lo >= hi) return;
    const mid = Math.floor((lo + hi) / 2);
    sort(lo, mid);
    sort(mid + 1, hi);
    merge(lo, mid, hi);
  };

  sort(0, arr.length - 1);
  steps.push({ kind: "done", indices: [], array: [...arr] });
  return { algorithm: "mergesort", sorted: arr, comparisons, swaps, steps };
}

export function traceHeapSort(input: ReadonlyArray<number>): SortTraceResult {
  const arr = [...input];
  const steps: SortStep[] = [];
  let comparisons = 0;
  let swaps = 0;

  const swap = (i: number, j: number): void => {
    if (i === j) return;
    const tmp = arr[i]!;
    arr[i] = arr[j]!;
    arr[j] = tmp;
    swaps += 1;
    steps.push({ kind: "swap", indices: [i, j], array: [...arr] });
  };

  const heapify = (n: number, root: number): void => {
    let largest = root;
    const left = 2 * root + 1;
    const right = 2 * root + 2;
    if (left < n) {
      comparisons += 1;
      steps.push({ kind: "compare", indices: [left, largest], array: [...arr] });
      if ((arr[left] ?? 0) > (arr[largest] ?? 0)) largest = left;
    }
    if (right < n) {
      comparisons += 1;
      steps.push({ kind: "compare", indices: [right, largest], array: [...arr] });
      if ((arr[right] ?? 0) > (arr[largest] ?? 0)) largest = right;
    }
    if (largest !== root) {
      swap(root, largest);
      heapify(n, largest);
    }
  };

  const n = arr.length;
  for (let i = Math.floor(n / 2) - 1; i >= 0; i -= 1) {
    heapify(n, i);
  }
  for (let i = n - 1; i > 0; i -= 1) {
    swap(0, i);
    heapify(i, 0);
  }
  steps.push({ kind: "done", indices: [], array: [...arr] });
  return { algorithm: "heapsort", sorted: arr, comparisons, swaps, steps };
}
