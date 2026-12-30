const CODON_TABLE: Readonly<Record<string, string>> = {
  ATG: "M", TTT: "F", TTC: "F", TTA: "L", TTG: "L", CTT: "L", CTC: "L", CTA: "L", CTG: "L",
  ATT: "I", ATC: "I", ATA: "I", GTT: "V", GTC: "V", GTA: "V", GTG: "V", TCT: "S", TCC: "S",
  TCA: "S", TCG: "S", AGT: "S", AGC: "S", CCT: "P", CCC: "P", CCA: "P", CCG: "P", ACT: "T",
  ACC: "T", ACA: "T", ACG: "T", GCT: "A", GCC: "A", GCA: "A", GCG: "A", TAT: "Y", TAC: "Y",
  CAT: "H", CAC: "H", CAA: "Q", CAG: "Q", AAT: "N", AAC: "N", AAA: "K", AAG: "K", GAT: "D",
  GAC: "D", GAA: "E", GAG: "E", TGT: "C", TGC: "C", TGG: "W", CGT: "R", CGC: "R", CGA: "R",
  CGG: "R", AGA: "R", AGG: "R", GGT: "G", GGC: "G", GGA: "G", GGG: "G", TAA: "*", TAG: "*",
  TGA: "*",
};

export function computeGcContent(dna: string): number {
  const clean = dna.toUpperCase().replace(/[^ACGT]/g, "");
  if (clean.length === 0) return 0;
  let gc = 0;
  for (const ch of clean) {
    if (ch === "G" || ch === "C") gc += 1;
  }
  return Math.round((gc / clean.length) * 10000) / 10000;
}

export function kmerSpectrum(dna: string, k: number): Record<string, number> {
  if (k <= 0) throw new Error("k must be positive");
  const clean = dna.toUpperCase();
  const counts: Record<string, number> = {};
  for (let i = 0; i + k <= clean.length; i += 1) {
    const kmer = clean.slice(i, i + k);
    counts[kmer] = (counts[kmer] ?? 0) + 1;
  }
  return counts;
}

export function translateDna(dna: string): string {
  const clean = dna.toUpperCase().replace(/U/g, "T");
  const aa: string[] = [];
  for (let i = 0; i + 3 <= clean.length; i += 3) {
    const codon = clean.slice(i, i + 3);
    aa.push(CODON_TABLE[codon] ?? "X");
  }
  return aa.join("");
}

export interface OrfHit {
  readonly frame: 0 | 1 | 2;
  readonly startIndex: number;
  readonly endIndex: number;
  readonly protein: string;
}

export function findForwardOrfs(dna: string, minCodons = 2): OrfHit[] {
  const clean = dna.toUpperCase().replace(/U/g, "T");
  const hits: OrfHit[] = [];

  for (const frame of [0, 1, 2] as const) {
    for (let i = frame; i + 3 <= clean.length; i += 3) {
      if (clean.slice(i, i + 3) !== "ATG") continue;
      const aa: string[] = ["M"];
      for (let j = i + 3; j + 3 <= clean.length; j += 3) {
        const codon = clean.slice(j, j + 3);
        const residue = CODON_TABLE[codon] ?? "X";
        if (residue === "*") {
          if (aa.length >= minCodons) {
            hits.push({
              frame,
              startIndex: i,
              endIndex: j + 3,
              protein: aa.join(""),
            });
          }
          break;
        }
        aa.push(residue);
      }
    }
  }
  return hits;
}

export interface UpgmaCluster {
  readonly label: string;
  readonly height: number;
  readonly members: readonly string[];
  readonly left?: UpgmaCluster;
  readonly right?: UpgmaCluster;
}

export function runUpgma(
  labels: ReadonlyArray<string>,
  distanceMatrix: ReadonlyArray<ReadonlyArray<number>>,
): UpgmaCluster {
  if (labels.length === 0) throw new Error("At least one taxon label is required");
  let clusters: UpgmaCluster[] = labels.map((label) => ({ label, height: 0, members: [label] }));
  const distMap = new Map<string, number>();

  for (let i = 0; i < labels.length; i += 1) {
    for (let j = i + 1; j < labels.length; j += 1) {
      distMap.set(`${labels[i]}|${labels[j]}`, distanceMatrix[i]?.[j] ?? 0);
      distMap.set(`${labels[j]}|${labels[i]}`, distanceMatrix[i]?.[j] ?? 0);
    }
  }

  const avgDist = (a: UpgmaCluster, b: UpgmaCluster): number => {
    let sum = 0;
    let count = 0;
    for (const ma of a.members) {
      for (const mb of b.members) {
        sum += distMap.get(`${ma}|${mb}`) ?? 0;
        count += 1;
      }
    }
    return count === 0 ? 0 : sum / count;
  };

  while (clusters.length > 1) {
    let bestI = 0;
    let bestJ = 1;
    let bestD = Infinity;
    for (let i = 0; i < clusters.length; i += 1) {
      for (let j = i + 1; j < clusters.length; j += 1) {
        const d = avgDist(clusters[i]!, clusters[j]!);
        if (d < bestD) {
          bestD = d;
          bestI = i;
          bestJ = j;
        }
      }
    }
    const left = clusters[bestI]!;
    const right = clusters[bestJ]!;
    const merged: UpgmaCluster = {
      label: `(${left.label},${right.label})`,
      height: Math.round((bestD / 2) * 1000) / 1000,
      members: [...left.members, ...right.members],
      left,
      right,
    };
    clusters = clusters.filter((_, idx) => idx !== bestI && idx !== bestJ);
    clusters.push(merged);
  }
  return clusters[0]!;
}
