/**
 * Image-occlusion coordinate region manager: normalized bounding boxes,
 * hit-testing, overlap detection, progressive reveal ordering, and SVG masks.
 */

export interface OcclusionRegion {
  readonly id: string;
  readonly label: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly group?: string;
}

export interface OcclusionValidationIssue {
  readonly regionId: string;
  readonly message: string;
}

export interface OcclusionOverlapPair {
  readonly regionA: string;
  readonly regionB: string;
  readonly overlapArea: number;
}

function escapeXml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * Clamp a region into normalized [0, 1] image coordinates.
 */
export function normalizeOcclusionRegion(region: OcclusionRegion): OcclusionRegion {
  const x = Math.max(0, Math.min(1, region.x));
  const y = Math.max(0, Math.min(1, region.y));
  const width = Math.max(0, Math.min(1 - x, region.width));
  const height = Math.max(0, Math.min(1 - y, region.height));
  return { ...region, x, y, width, height };
}

/**
 * Validate regions for positive area, bounds compliance, and unique IDs.
 */
export function validateOcclusionRegions(
  regions: readonly OcclusionRegion[],
): readonly OcclusionValidationIssue[] {
  const issues: OcclusionValidationIssue[] = [];
  const seen = new Set<string>();

  for (const r of regions) {
    if (seen.has(r.id)) {
      issues.push({ regionId: r.id, message: `Duplicate region id: ${r.id}` });
    }
    seen.add(r.id);

    if (r.x < 0 || r.y < 0 || r.x > 1 || r.y > 1) {
      issues.push({ regionId: r.id, message: "Origin must lie within [0, 1]" });
    }
    if (r.width <= 0 || r.height <= 0) {
      issues.push({ regionId: r.id, message: "Width and height must be positive" });
    }
    if (r.x + r.width > 1.0001 || r.y + r.height > 1.0001) {
      issues.push({ regionId: r.id, message: "Region exceeds unit image bounds" });
    }
  }
  return issues;
}

/**
 * Return true if normalized point (px, py) lies inside the region.
 */
export function hitTestOcclusionRegion(
  region: OcclusionRegion,
  px: number,
  py: number,
): boolean {
  return (
    px >= region.x &&
    px <= region.x + region.width &&
    py >= region.y &&
    py <= region.y + region.height
  );
}

/**
 * Detect overlapping pairs of occlusion regions and compute intersection area.
 */
export function findOcclusionOverlaps(
  regions: readonly OcclusionRegion[],
  minArea = 1e-6,
): readonly OcclusionOverlapPair[] {
  const overlaps: OcclusionOverlapPair[] = [];
  for (let i = 0; i < regions.length; i++) {
    const a = regions[i]!;
    for (let j = i + 1; j < regions.length; j++) {
      const b = regions[j]!;
      const ix = Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x));
      const iy = Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));
      const area = ix * iy;
      if (area > minArea) {
        overlaps.push({
          regionA: a.id,
          regionB: b.id,
          overlapArea: Math.round(area * 1_000_000) / 1_000_000,
        });
      }
    }
  }
  return overlaps;
}

/**
 * Order occlusion regions for progressive reveal drills.
 */
export function orderOcclusionReveal(
  regions: readonly OcclusionRegion[],
  mode: "top_to_bottom" | "left_to_right" | "largest_first" = "top_to_bottom",
): readonly OcclusionRegion[] {
  const copy = [...regions];
  if (mode === "top_to_bottom") {
    return copy.sort((a, b) => a.y - b.y || a.x - b.x);
  }
  if (mode === "left_to_right") {
    return copy.sort((a, b) => a.x - b.x || a.y - b.y);
  }
  return copy.sort((a, b) => b.width * b.height - a.width * a.height);
}

/**
 * Generate an SVG mask overlay highlighting the active target region and
 * concealing all other occluded boxes.
 */
export function renderOcclusionOverlaySvg(
  regions: readonly OcclusionRegion[],
  activeRegionId: string,
  options?: { readonly width?: number; readonly height?: number },
): string {
  const w = Math.max(100, options?.width ?? 640);
  const h = Math.max(100, options?.height ?? 400);

  const rects = regions.map((r) => {
    const n = normalizeOcclusionRegion(r);
    const rx = (n.x * w).toFixed(1);
    const ry = (n.y * h).toFixed(1);
    const rw = (n.width * w).toFixed(1);
    const rh = (n.height * h).toFixed(1);
    const isActive = n.id === activeRegionId;
    const fill = isActive ? "#e11d48" : "#f59e0b";
    const fillOpacity = isActive ? "0.85" : "0.65";
    const label = isActive ? "?" : escapeXml(n.label);
    return `<g data-region-id="${escapeXml(n.id)}"><rect x="${rx}" y="${ry}" width="${rw}" height="${rh}" rx="4" fill="${fill}" fill-opacity="${fillOpacity}" stroke="#1f2937" stroke-width="1.5"/><text x="${((n.x + n.width / 2) * w).toFixed(1)}" y="${((n.y + n.height / 2) * h + 4).toFixed(1)}" font-size="12" font-family="sans-serif" text-anchor="middle" fill="#111827">${label}</text></g>`;
  });

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${rects.join("")}</svg>`;
}
