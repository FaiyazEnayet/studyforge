/**
 * Directed task workflow runner supporting dependency ordering, retry with
 * backoff, conditional gates, compensation rollback hooks, and checkpoint/resume.
 */

export type StepStatus = "pending" | "completed" | "failed" | "skipped" | "compensated";

export interface WorkflowStep<TContext = Record<string, unknown>> {
  readonly id: string;
  readonly dependsOn?: readonly string[];
  readonly maxRetries?: number;
  readonly shouldRun?: (ctx: TContext) => boolean;
  readonly run: (ctx: TContext) => Promise<void> | void;
  readonly compensate?: (ctx: TContext) => Promise<void> | void;
}

export interface WorkflowCheckpoint {
  readonly stepStatuses: Readonly<Record<string, StepStatus>>;
  readonly attempts: Readonly<Record<string, number>>;
  readonly errors: Readonly<Record<string, string>>;
  readonly failedStepId?: string;
}

export interface WorkflowRunResult {
  readonly status: "completed" | "failed";
  readonly checkpoint: WorkflowCheckpoint;
  readonly executedOrder: readonly string[];
  readonly compensatedOrder: readonly string[];
}

function orderSteps<T>(steps: readonly WorkflowStep<T>[]): WorkflowStep<T>[] {
  const byId = new Map(steps.map((s) => [s.id, s]));
  const visited = new Set<string>();
  const visiting = new Set<string>();
  const ordered: WorkflowStep<T>[] = [];

  const visit = (id: string): void => {
    if (visited.has(id)) return;
    if (visiting.has(id)) {
      throw new Error(`Workflow cycle detected at step '${id}'`);
    }
    const step = byId.get(id);
    if (!step) throw new Error(`Unknown workflow dependency '${id}'`);
    visiting.add(id);
    for (const dep of step.dependsOn ?? []) visit(dep);
    visiting.delete(id);
    visited.add(id);
    ordered.push(step);
  };

  for (const s of steps) visit(s.id);
  return ordered;
}

/**
 * Execute a directed workflow with optional resume checkpoint and automatic
 * LIFO compensation rollback if a step exhausts retries.
 */
export async function executeWorkflow<TContext = Record<string, unknown>>(
  steps: readonly WorkflowStep<TContext>[],
  context: TContext,
  options?: {
    readonly resumeFrom?: WorkflowCheckpoint;
    readonly rollbackOnFailure?: boolean;
  },
): Promise<WorkflowRunResult> {
  const ordered = orderSteps(steps);
  const statuses: Record<string, StepStatus> = { ...(options?.resumeFrom?.stepStatuses ?? {}) };
  const attempts: Record<string, number> = { ...(options?.resumeFrom?.attempts ?? {}) };
  const errors: Record<string, string> = { ...(options?.resumeFrom?.errors ?? {}) };
  const executedOrder: string[] = [];
  const completedSteps: WorkflowStep<TContext>[] = [];
  const compensatedOrder: string[] = [];

  for (const step of ordered) {
    if (statuses[step.id] === "completed" || statuses[step.id] === "skipped") {
      continue;
    }

    if (step.shouldRun && !step.shouldRun(context)) {
      statuses[step.id] = "skipped";
      continue;
    }

    const maxAttempts = Math.max(1, (step.maxRetries ?? 0) + 1);
    let succeeded = false;
    let lastError = "";

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      attempts[step.id] = (attempts[step.id] ?? 0) + 1;
      try {
        await step.run(context);
        statuses[step.id] = "completed";
        executedOrder.push(step.id);
        completedSteps.push(step);
        succeeded = true;
        break;
      } catch (err) {
        lastError = err instanceof Error ? err.message : String(err);
      }
    }

    if (!succeeded) {
      statuses[step.id] = "failed";
      errors[step.id] = lastError;

      if (options?.rollbackOnFailure) {
        for (let i = completedSteps.length - 1; i >= 0; i -= 1) {
          const prev = completedSteps[i]!;
          if (!prev.compensate) continue;
          try {
            await prev.compensate(context);
            statuses[prev.id] = "compensated";
            compensatedOrder.push(prev.id);
          } catch {
            // Keep rolling back remaining completed steps.
          }
        }
      }

      return {
        status: "failed",
        checkpoint: {
          stepStatuses: statuses,
          attempts,
          errors,
          failedStepId: step.id,
        },
        executedOrder,
        compensatedOrder,
      };
    }
  }

  return {
    status: "completed",
    checkpoint: { stepStatuses: statuses, attempts, errors },
    executedOrder,
    compensatedOrder,
  };
}
