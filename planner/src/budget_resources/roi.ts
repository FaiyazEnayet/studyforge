/**
 * Tutoring/office-hour budgeter and semester study-resource ROI analyzer.
 */

export interface StudyResourceOption {
  readonly id: string;
  readonly label: string;
  readonly costUsd: number;
  readonly estimatedHoursSaved: number;
  readonly estimatedScoreGainPoints: number;
}

export function rankResourcesByRoi(
  resources: readonly StudyResourceOption[],
  valuePerHourUsd = 15,
  valuePerPointUsd = 20,
): readonly {
  readonly id: string;
  readonly label: string;
  readonly netValueUsd: number;
  readonly roiRatio: number;
}[] {
  return resources
    .map((r) => {
      const benefit =
        Math.max(0, r.estimatedHoursSaved) * valuePerHourUsd +
        Math.max(0, r.estimatedScoreGainPoints) * valuePerPointUsd;
      const net = benefit - r.costUsd;
      const roi = r.costUsd <= 0 ? benefit : net / r.costUsd;
      return {
        id: r.id,
        label: r.label,
        netValueUsd: Math.round(net * 100) / 100,
        roiRatio: Math.round(roi * 100) / 100,
      };
    })
    .sort((a, b) => b.roiRatio - a.roiRatio || b.netValueUsd - a.netValueUsd);
}
