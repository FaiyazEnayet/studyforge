/**
 * Types for the StudyForge curriculum and topic dependency graph engine.
 *
 * Models prerequisite relationships, difficulty weights, mastery propagation,
 * critical-path durations, and strongly connected components.
 */

export type EdgeKind = "prerequisite" | "corequisite" | "recommended" | "reinforces";

export interface CurriculumNode {
  readonly id: string;
  readonly label: string;
  readonly domain: string;
  readonly estimatedMinutes: number;
  readonly difficulty: number;
  readonly examWeight: number;
  readonly deadlineDay?: number | null;
  readonly mastery?: number;
  readonly tags?: readonly string[];
  readonly optional?: boolean;
}

export interface CurriculumEdge {
  readonly from: string;
  readonly to: string;
  readonly kind: EdgeKind;
  readonly weight: number;
  readonly minMastery?: number;
  readonly rationale?: string;
}

export interface CurriculumGraph {
  readonly name: string;
  readonly nodes: readonly CurriculumNode[];
  readonly edges: readonly CurriculumEdge[];
  readonly metadata?: Readonly<Record<string, string>>;
}

export interface AdjacencyLists {
  readonly nodeMap: ReadonlyMap<string, CurriculumNode>;
  readonly outgoing: ReadonlyMap<string, readonly CurriculumEdge[]>;
  readonly incoming: ReadonlyMap<string, readonly CurriculumEdge[]>;
}

export interface TopologicalOrderResult {
  readonly order: readonly string[];
  readonly levels: readonly (readonly string[])[];
  readonly isAcyclic: boolean;
  readonly cycleNodes: readonly string[];
}

export interface StronglyConnectedComponent {
  readonly id: number;
  readonly members: readonly string[];
  readonly isCyclic: boolean;
}

export interface CriticalPathNodeMetrics {
  readonly nodeId: string;
  readonly durationMinutes: number;
  readonly earliestStart: number;
  readonly earliestFinish: number;
  readonly latestStart: number;
  readonly latestFinish: number;
  readonly totalFloat: number;
  readonly freeFloat: number;
  readonly isCritical: boolean;
}

export interface CriticalPathReport {
  readonly totalDurationMinutes: number;
  readonly criticalPathIds: readonly string[];
  readonly criticalEdges: readonly CurriculumEdge[];
  readonly metricsByNode: ReadonlyMap<string, CriticalPathNodeMetrics>;
  readonly bottleneckNodeIds: readonly string[];
  readonly parallelizableGroups: readonly (readonly string[])[];
}

export interface ReadinessNodeStatus {
  readonly nodeId: string;
  readonly mastery: number;
  readonly effectiveReadiness: number;
  readonly isUnlocked: boolean;
  readonly blockingPrerequisites: readonly string[];
  readonly recommendedPrerequisites: readonly string[];
  readonly readinessTier: "mastered" | "ready" | "almost_ready" | "blocked";
}

export interface ReadinessReport {
  readonly overallReadiness: number;
  readonly unlockedCount: number;
  readonly masteredCount: number;
  readonly blockedCount: number;
  readonly statuses: ReadonlyMap<string, ReadinessNodeStatus>;
  readonly nextBestTopics: readonly string[];
}

export interface StudyPathResult {
  readonly targetNodeId: string;
  readonly pathIds: readonly string[];
  readonly totalMinutes: number;
  readonly weightedCost: number;
  readonly skippedMasteredIds: readonly string[];
}

export interface GraphIntegrityIssue {
  readonly kind:
    | "duplicate_node"
    | "missing_endpoint"
    | "self_loop"
    | "duplicate_edge"
    | "invalid_duration"
    | "invalid_difficulty"
    | "cycle_detected";
  readonly severity: "error" | "warning";
  readonly detail: string;
  readonly nodeIds: readonly string[];
}

export interface GraphIntegrityReport {
  readonly nodeCount: number;
  readonly edgeCount: number;
  readonly rootNodeIds: readonly string[];
  readonly leafNodeIds: readonly string[];
  readonly issues: readonly GraphIntegrityIssue[];
  readonly isValid: boolean;
}
