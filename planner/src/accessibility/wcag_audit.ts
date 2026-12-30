/**
 * WCAG 2.2 accessibility auditor: contrast ratios (AA/AAA normal/large/UI),
 * focus-order tab-index checks, and missing-label linting.
 */

export interface ContrastAuditResult {
  readonly ratio: number;
  readonly aaNormal: boolean; // >= 4.5
  readonly aaaNormal: boolean; // >= 7.0
  readonly aaLarge: boolean; // >= 3.0
  readonly aaUiComponent: boolean; // >= 3.0
}

export interface FocusableNode {
  readonly id: string;
  readonly role: string;
  readonly tabIndex: number;
  readonly accessibleName: string;
  readonly orderIndex: number;
}

export interface AccessibilityIssue {
  readonly nodeId: string;
  readonly code: "POSITIVE_TABINDEX" | "MISSING_LABEL" | "NON_MONOTONIC_FOCUS" | "LOW_CONTRAST";
  readonly severity: "error" | "warning";
  readonly message: string;
}

function parseHexRgb(hex: string): [number, number, number] {
  const clean = hex.replace(/^#/, "");
  const full =
    clean.length === 3
      ? clean
          .split("")
          .map((c) => c + c)
          .join("")
      : clean;
  if (!/^[0-9a-fA-F]{6}$/.test(full)) {
    throw new Error(`Invalid hex color: ${hex}`);
  }
  return [
    parseInt(full.slice(0, 2), 16),
    parseInt(full.slice(2, 4), 16),
    parseInt(full.slice(4, 6), 16),
  ];
}

function channelLuminance(c255: number): number {
  const s = c255 / 255;
  return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

/**
 * Compute WCAG relative luminance in [0, 1] for a hex color.
 */
export function computeRelativeLuminance(hex: string): number {
  const [r, g, b] = parseHexRgb(hex);
  return (
    0.2126 * channelLuminance(r) +
    0.7152 * channelLuminance(g) +
    0.0722 * channelLuminance(b)
  );
}

/**
 * Audit contrast compliance between foreground and background hex colors.
 */
export function auditWcagContrast(fgHex: string, bgHex: string): ContrastAuditResult {
  const l1 = computeRelativeLuminance(fgHex);
  const l2 = computeRelativeLuminance(bgHex);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  const ratio = Math.round(((lighter + 0.05) / (darker + 0.05)) * 100) / 100;

  return {
    ratio,
    aaNormal: ratio >= 4.5,
    aaaNormal: ratio >= 7.0,
    aaLarge: ratio >= 3.0,
    aaUiComponent: ratio >= 3.0,
  };
}

/**
 * Audit a sequence of focusable UI nodes for WCAG 2.2 keyboard navigation issues.
 */
export function auditFocusOrder(nodes: readonly FocusableNode[]): readonly AccessibilityIssue[] {
  const issues: AccessibilityIssue[] = [];
  let prevOrder = -1;

  for (const node of nodes) {
    if (node.tabIndex > 0) {
      issues.push({
        nodeId: node.id,
        code: "POSITIVE_TABINDEX",
        severity: "warning",
        message: `Positive tabIndex (${node.tabIndex}) disrupts natural DOM focus order`,
      });
    }
    if (node.tabIndex >= 0 && !node.accessibleName.trim()) {
      issues.push({
        nodeId: node.id,
        code: "MISSING_LABEL",
        severity: "error",
        message: `Focusable ${node.role} '${node.id}' lacks an accessible name`,
      });
    }
    if (node.orderIndex < prevOrder) {
      issues.push({
        nodeId: node.id,
        code: "NON_MONOTONIC_FOCUS",
        severity: "warning",
        message: `Focus order jumped backward at '${node.id}' (${node.orderIndex} < ${prevOrder})`,
      });
    }
    prevOrder = node.orderIndex;
  }
  return issues;
}
