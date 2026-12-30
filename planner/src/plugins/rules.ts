/**
 * Custom weighted scoring rule evaluator and sandboxed macro template renderer.
 */

import type { ScheduledBlock } from "../core/types.js";

export interface ScoringRule {
  readonly id: string;
  readonly description: string;
  readonly weight: number;
  readonly evaluate: (blocks: readonly ScheduledBlock[]) => number;
}

export interface RuleEvaluationReport {
  readonly totalWeightedScore: number;
  readonly breakdown: readonly {
    readonly ruleId: string;
    readonly rawScore: number;
    readonly weightedScore: number;
  }[];
}

/**
 * Evaluate a composite list of custom scoring rules over a schedule.
 */
export function evaluateScoringRules(
  blocks: readonly ScheduledBlock[],
  rules: readonly ScoringRule[],
): RuleEvaluationReport {
  let totalWeightedScore = 0;
  const breakdown: Array<{ ruleId: string; rawScore: number; weightedScore: number }> = [];

  for (const rule of rules) {
    const raw = rule.evaluate(blocks);
    const bounded = Number.isFinite(raw) ? raw : 0;
    const weighted = bounded * rule.weight;
    totalWeightedScore += weighted;
    breakdown.push({
      ruleId: rule.id,
      rawScore: Math.round(bounded * 10000) / 10000,
      weightedScore: Math.round(weighted * 10000) / 10000,
    });
  }

  return {
    totalWeightedScore: Math.round(totalWeightedScore * 10000) / 10000,
    breakdown,
  };
}

/**
 * Render a sandboxed template containing `{{key}}` or `{{key | filter}}`
 * placeholders with zero `eval` or dynamic code execution.
 */
export function renderMacroTemplate(
  template: string,
  variables: Readonly<Record<string, string | number | boolean>>,
): string {
  return template.replace(/\{\{\s*([a-zA-Z0-9_.-]+)(?:\s*\|\s*([a-zA-Z0-9_]+))?\s*\}\}/g, (_match, key: string, filter?: string) => {
    const val = variables[key];
    if (val === undefined) return "";
    let out = String(val);
    switch (filter?.toLowerCase()) {
      case "upper": out = out.toUpperCase(); break;
      case "lower": out = out.toLowerCase(); break;
      case "trim": out = out.trim(); break;
      case "title":
        out = out.replace(/\b\w/g, (ch) => ch.toUpperCase());
        break;
      case "minutes_to_hours": {
        const n = Number(val);
        out = Number.isFinite(n) ? (n / 60).toFixed(1) : out;
        break;
      }
      default:
        break;
    }
    return out;
  });
}
