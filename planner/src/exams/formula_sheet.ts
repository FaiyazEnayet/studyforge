/**
 * Formula-sheet density optimizer (value-per-area shelf packing under page
 * bounds) and post-mortem exam action generator.
 */

import type { ErrorTaxonomyReport } from "./error_taxonomy.js";

export interface FormulaSnippet {
  readonly id: string;
  readonly label: string;
  readonly widthUnits: number;
  readonly heightUnits: number;
  readonly utilityScore: number;
}

export interface PackedFormulaPlacement {
  readonly id: string;
  readonly label: string;
  readonly x: number;
  readonly y: number;
  readonly widthUnits: number;
  readonly heightUnits: number;
}

export interface FormulaSheetPackResult {
  readonly placed: readonly PackedFormulaPlacement[];
  readonly omittedIds: readonly string[];
  readonly totalUtility: number;
  readonly areaUtilization: number;
}

export interface PostMortemAction {
  readonly priority: number;
  readonly focus: string;
  readonly action: string;
  readonly estimatedMinutes: number;
}

/**
 * Greedily pack the highest utility-per-area formulas onto a sheet using
 * deterministic shelf-packing.
 */
export function optimizeFormulaSheetLayout(
  snippets: readonly FormulaSnippet[],
  pageWidth = 100,
  pageHeight = 140,
  gap = 2,
): FormulaSheetPackResult {
  const ranked = [...snippets].sort((a, b) => {
    const da = a.utilityScore / Math.max(1e-6, a.widthUnits * a.heightUnits);
    const db = b.utilityScore / Math.max(1e-6, b.widthUnits * b.heightUnits);
    return db - da || a.id.localeCompare(b.id);
  });

  const placed: PackedFormulaPlacement[] = [];
  const omittedIds: string[] = [];
  let x = 0;
  let y = 0;
  let shelfHeight = 0;
  let usedArea = 0;
  let totalUtility = 0;

  for (const s of ranked) {
    if (s.widthUnits > pageWidth || s.heightUnits > pageHeight) {
      omittedIds.push(s.id);
      continue;
    }

    if (x > 0 && x + s.widthUnits > pageWidth) {
      y += shelfHeight + gap;
      x = 0;
      shelfHeight = 0;
    }

    if (y + s.heightUnits <= pageHeight) {
      placed.push({
        id: s.id,
        label: s.label,
        x,
        y,
        widthUnits: s.widthUnits,
        heightUnits: s.heightUnits,
      });
      x += s.widthUnits + gap;
      shelfHeight = Math.max(shelfHeight, s.heightUnits);
      usedArea += s.widthUnits * s.heightUnits;
      totalUtility += s.utilityScore;
    } else {
      omittedIds.push(s.id);
    }
  }

  const pageArea = Math.max(1, pageWidth * pageHeight);
  return {
    placed,
    omittedIds,
    totalUtility: Math.round(totalUtility * 100) / 100,
    areaUtilization: Math.round((usedArea / pageArea) * 10000) / 10000,
  };
}

/**
 * Generate prioritized post-mortem recovery actions from an error taxonomy report.
 */
export function generatePostMortemActions(
  report: ErrorTaxonomyReport,
  maxActions = 5,
): readonly PostMortemAction[] {
  const actions: PostMortemAction[] = [];
  let priority = 1;

  for (const cat of report.byCategory) {
    if (actions.length >= maxActions) break;
    actions.push({
      priority: priority++,
      focus: `Category: ${cat.category} (${cat.pointsLost} pts lost)`,
      action: cat.recommendedDrill,
      estimatedMinutes: Math.min(90, Math.max(20, Math.round(cat.count * 15))),
    });
  }

  for (const topic of report.byTopic) {
    if (actions.length >= maxActions) break;
    actions.push({
      priority: priority++,
      focus: `Topic: ${topic.topic}`,
      action: `Review ${topic.count} missed problem(s) targeting ${topic.dominantCategory} errors.`,
      estimatedMinutes: Math.min(60, Math.max(15, topic.count * 12)),
    });
  }

  return actions;
}
