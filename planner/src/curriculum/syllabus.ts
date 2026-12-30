/**
 * Structured course syllabus parser extracting grading weights, milestone
 * dates, weekly reading assignments, and weight-sum validation.
 */

export interface GradingWeight {
  readonly category: string;
  readonly weightPercent: number;
}

export interface SyllabusMilestone {
  readonly label: string;
  readonly dateIso: string;
  readonly kind: "exam" | "homework" | "project" | "quiz" | "other";
}

export interface ParsedSyllabus {
  readonly title: string;
  readonly gradingWeights: readonly GradingWeight[];
  readonly totalWeightPercent: number;
  readonly weightsBalanced: boolean;
  readonly milestones: readonly SyllabusMilestone[];
  readonly readings: readonly string[];
}

function classifyMilestoneKind(label: string): SyllabusMilestone["kind"] {
  const lower = label.toLowerCase();
  if (lower.includes("exam") || lower.includes("midterm") || lower.includes("final")) return "exam";
  if (lower.includes("quiz")) return "quiz";
  if (lower.includes("project") || lower.includes("paper") || lower.includes("presentation")) return "project";
  if (lower.includes("hw") || lower.includes("homework") || lower.includes("problem set") || lower.includes("lab")) return "homework";
  return "other";
}

/**
 * Parse a plain-text or Markdown syllabus into structured weights, dates, and
 * readings.
 */
export function parseSyllabusText(text: string): ParsedSyllabus {
  const lines = text.split(/\r?\n/);
  let title = "Untitled Course";
  const gradingWeights: GradingWeight[] = [];
  const milestones: SyllabusMilestone[] = [];
  const readings: string[] = [];

  const weightRe = /^[-*]?\s*([A-Za-z][A-Za-z0-9 &/'-]{1,40})\s*:\s*(\d{1,3}(?:\.\d+)?)\s*%/;
  const dateRe = /([A-Za-z][A-Za-z0-9 &/'-]{2,60})\s*(?:-|:|on|due)\s*(\d{4}-\d{2}-\d{2})/i;
  const readingRe = /^(?:reading|chapter|ch\.?)\s*:\s*(.+)$/i;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    if (title === "Untitled Course" && line.startsWith("# ")) {
      title = line.slice(2).trim();
      continue;
    }

    const rm = readingRe.exec(line);
    if (rm) {
      readings.push(rm[1]!.trim());
      continue;
    }

    const wm = weightRe.exec(line);
    if (wm) {
      const pct = Number(wm[2]);
      if (Number.isFinite(pct) && pct > 0 && pct <= 100) {
        gradingWeights.push({ category: wm[1]!.trim(), weightPercent: pct });
      }
      continue;
    }

    const dm = dateRe.exec(line);
    if (dm) {
      const label = dm[1]!.trim().replace(/^[-*]\s*/, "");
      const dateIso = dm[2]!;
      milestones.push({
        label,
        dateIso,
        kind: classifyMilestoneKind(label),
      });
    }
  }

  const totalWeightPercent =
    Math.round(gradingWeights.reduce((sum, w) => sum + w.weightPercent, 0) * 100) / 100;

  return {
    title,
    gradingWeights,
    totalWeightPercent,
    weightsBalanced: gradingWeights.length === 0 ? false : Math.abs(totalWeightPercent - 100) < 0.01,
    milestones: milestones.sort((a, b) => a.dateIso.localeCompare(b.dateIso)),
    readings,
  };
}
