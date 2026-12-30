export interface AlignmentOptions {
  readonly match?: number;
  readonly mismatch?: number;
  readonly gap?: number;
}

export interface AlignmentResult {
  readonly score: number;
  readonly alignedA: string;
  readonly alignedB: string;
}

export function needlemanWunsch(
  seqA: string,
  seqB: string,
  options: AlignmentOptions = {},
): AlignmentResult {
  const match = options.match ?? 1;
  const mismatch = options.mismatch ?? -1;
  const gap = options.gap ?? -2;
  const a = seqA.toUpperCase();
  const b = seqB.toUpperCase();
  const m = a.length;
  const n = b.length;

  const dp: number[][] = Array.from({ length: m + 1 }, () =>
    Array.from({ length: n + 1 }, () => 0),
  );
  for (let i = 1; i <= m; i += 1) dp[i]![0] = i * gap;
  for (let j = 1; j <= n; j += 1) dp[0]![j] = j * gap;

  for (let i = 1; i <= m; i += 1) {
    for (let j = 1; j <= n; j += 1) {
      const diag = (dp[i - 1]![j - 1] ?? 0) + (a[i - 1] === b[j - 1] ? match : mismatch);
      const up = (dp[i - 1]![j] ?? 0) + gap;
      const left = (dp[i]![j - 1] ?? 0) + gap;
      dp[i]![j] = Math.max(diag, up, left);
    }
  }

  let i = m;
  let j = n;
  const outA: string[] = [];
  const outB: string[] = [];
  while (i > 0 || j > 0) {
    if (
      i > 0 &&
      j > 0 &&
      dp[i]![j] === (dp[i - 1]![j - 1] ?? 0) + (a[i - 1] === b[j - 1] ? match : mismatch)
    ) {
      outA.unshift(a[i - 1]!);
      outB.unshift(b[j - 1]!);
      i -= 1;
      j -= 1;
    } else if (i > 0 && dp[i]![j] === (dp[i - 1]![j] ?? 0) + gap) {
      outA.unshift(a[i - 1]!);
      outB.unshift("-");
      i -= 1;
    } else {
      outA.unshift("-");
      outB.unshift(b[j - 1]!);
      j -= 1;
    }
  }

  return { score: dp[m]![n] ?? 0, alignedA: outA.join(""), alignedB: outB.join("") };
}

export function smithWaterman(
  seqA: string,
  seqB: string,
  options: AlignmentOptions = {},
): AlignmentResult {
  const match = options.match ?? 2;
  const mismatch = options.mismatch ?? -1;
  const gap = options.gap ?? -2;
  const a = seqA.toUpperCase();
  const b = seqB.toUpperCase();
  const m = a.length;
  const n = b.length;

  const dp: number[][] = Array.from({ length: m + 1 }, () =>
    Array.from({ length: n + 1 }, () => 0),
  );
  let bestScore = 0;
  let bestI = 0;
  let bestJ = 0;

  for (let i = 1; i <= m; i += 1) {
    for (let j = 1; j <= n; j += 1) {
      const diag = (dp[i - 1]![j - 1] ?? 0) + (a[i - 1] === b[j - 1] ? match : mismatch);
      const up = (dp[i - 1]![j] ?? 0) + gap;
      const left = (dp[i]![j - 1] ?? 0) + gap;
      const val = Math.max(0, diag, up, left);
      dp[i]![j] = val;
      if (val > bestScore) {
        bestScore = val;
        bestI = i;
        bestJ = j;
      }
    }
  }

  let i = bestI;
  let j = bestJ;
  const outA: string[] = [];
  const outB: string[] = [];
  while (i > 0 && j > 0 && (dp[i]![j] ?? 0) > 0) {
    if (dp[i]![j] === (dp[i - 1]![j - 1] ?? 0) + (a[i - 1] === b[j - 1] ? match : mismatch)) {
      outA.unshift(a[i - 1]!);
      outB.unshift(b[j - 1]!);
      i -= 1;
      j -= 1;
    } else if (dp[i]![j] === (dp[i - 1]![j] ?? 0) + gap) {
      outA.unshift(a[i - 1]!);
      outB.unshift("-");
      i -= 1;
    } else {
      outA.unshift("-");
      outB.unshift(b[j - 1]!);
      j -= 1;
    }
  }

  return { score: bestScore, alignedA: outA.join(""), alignedB: outB.join("") };
}
