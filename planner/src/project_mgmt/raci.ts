/**
 * RACI role matrix validator ensuring every deliverable has exactly one
 * Accountable owner and at least one Responsible contributor.
 */

export type RaciRole = "R" | "A" | "C" | "I";

export interface RaciMatrixRow {
  readonly taskId: string;
  readonly taskTitle: string;
  readonly roles: Readonly<Record<string, RaciRole>>;
}

export interface RaciAuditIssue {
  readonly taskId: string;
  readonly message: string;
}

export function auditRaciMatrix(rows: readonly RaciMatrixRow[]): readonly RaciAuditIssue[] {
  const issues: RaciAuditIssue[] = [];
  for (const row of rows) {
    const entries = Object.values(row.roles);
    const accountableCount = entries.filter((r) => r === "A").length;
    const responsibleCount = entries.filter((r) => r === "R").length;
    if (accountableCount !== 1) {
      issues.push({
        taskId: row.taskId,
        message: `Task '${row.taskTitle}' must have exactly 1 Accountable owner (found ${accountableCount})`,
      });
    }
    if (responsibleCount < 1) {
      issues.push({
        taskId: row.taskId,
        message: `Task '${row.taskTitle}' must have at least 1 Responsible contributor`,
      });
    }
  }
  return issues;
}
