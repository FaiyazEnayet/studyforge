/**
 * Experiment protocol tracker managing hypothesis status, pre-registered
 * metrics, step checklists, and completion audits.
 */

export interface ProtocolStep {
  readonly id: string;
  readonly description: string;
  readonly completed: boolean;
  readonly verifiedBy?: string;
}

export interface ExperimentProtocol {
  readonly protocolId: string;
  readonly title: string;
  readonly hypothesis: string;
  readonly primaryMetric: string;
  readonly status: "draft" | "preregistered" | "running" | "completed" | "archived";
  readonly steps: readonly ProtocolStep[];
}

export function auditProtocolReadiness(protocol: ExperimentProtocol): {
  readonly readyToRun: boolean;
  readonly completionRatio: number;
  readonly pendingStepIds: readonly string[];
} {
  const pendingStepIds = protocol.steps.filter((s) => !s.completed).map((s) => s.id);
  const ratio =
    protocol.steps.length === 0
      ? 0
      : (protocol.steps.length - pendingStepIds.length) / protocol.steps.length;
  return {
    readyToRun:
      protocol.hypothesis.trim().length > 0 &&
      protocol.primaryMetric.trim().length > 0 &&
      protocol.status === "preregistered",
    completionRatio: Math.round(ratio * 10000) / 10000,
    pendingStepIds,
  };
}
