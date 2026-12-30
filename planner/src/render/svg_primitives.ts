/**
 * XML-safe SVG primitive builders with zero DOM dependency.
 */

/**
 * Escape text safely for XML/HTML attribute values and element bodies.
 */
export function escapeXml(value: string): string {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

/**
 * Format a numeric SVG coordinate avoiding NaN, Infinity, or excess precision.
 */
export function fmtCoord(value: number): string {
  if (!Number.isFinite(value)) return "0";
  return value.toFixed(1).replace(/\.0$/, "");
}

/**
 * Truncate text cleanly with ASCII ellipsis to keep SVG labels inside boxes.
 */
export function truncateLabel(text: string, maxChars: number): string {
  if (maxChars <= 3) return text.slice(0, Math.max(0, maxChars));
  if (text.length <= maxChars) return text;
  return `${text.slice(0, maxChars - 3)}...`;
}

/**
 * Render an `<svg>` wrapper element with responsive viewBox and ARIA labels.
 */
export function svgDocument(
  width: number,
  height: number,
  title: string,
  body: string,
  bgColor?: string,
): string {
  const styleAttr = bgColor ? ` style="background:${escapeXml(bgColor)}"` : "";
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${fmtCoord(width)} ${fmtCoord(height)}" width="${fmtCoord(width)}" height="${fmtCoord(height)}" role="img" aria-label="${escapeXml(title)}"${styleAttr}>`,
    `<title>${escapeXml(title)}</title>`,
    body,
    "</svg>",
  ].join("\n");
}

export function svgRect(
  x: number,
  y: number,
  width: number,
  height: number,
  attrs: Record<string, string | number>,
  title?: string,
): string {
  const attrList = Object.entries(attrs)
    .map(([k, v]) => `${k}="${escapeXml(String(v))}"`)
    .join(" ");
  const inner = title ? `<title>${escapeXml(title)}</title>` : "";
  return `<rect x="${fmtCoord(x)}" y="${fmtCoord(y)}" width="${fmtCoord(Math.max(0, width))}" height="${fmtCoord(Math.max(0, height))}" ${attrList}>${inner}</rect>`;
}

export function svgLine(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  attrs: Record<string, string | number>,
): string {
  const attrList = Object.entries(attrs)
    .map(([k, v]) => `${k}="${escapeXml(String(v))}"`)
    .join(" ");
  return `<line x1="${fmtCoord(x1)}" y1="${fmtCoord(y1)}" x2="${fmtCoord(x2)}" y2="${fmtCoord(y2)}" ${attrList} />`;
}

export function svgText(
  x: number,
  y: number,
  content: string,
  attrs: Record<string, string | number> = {},
): string {
  const attrList = Object.entries(attrs)
    .map(([k, v]) => `${k}="${escapeXml(String(v))}"`)
    .join(" ");
  return `<text x="${fmtCoord(x)}" y="${fmtCoord(y)}" ${attrList}>${escapeXml(content)}</text>`;
}

export function svgPolyline(
  points: readonly { x: number; y: number }[],
  attrs: Record<string, string | number>,
): string {
  const pts = points.map((p) => `${fmtCoord(p.x)},${fmtCoord(p.y)}`).join(" ");
  const attrList = Object.entries(attrs)
    .map(([k, v]) => `${k}="${escapeXml(String(v))}"`)
    .join(" ");
  return `<polyline points="${pts}" ${attrList} />`;
}

export function svgCircle(
  cx: number,
  cy: number,
  r: number,
  attrs: Record<string, string | number>,
  title?: string,
): string {
  const attrList = Object.entries(attrs)
    .map(([k, v]) => `${k}="${escapeXml(String(v))}"`)
    .join(" ");
  const inner = title ? `<title>${escapeXml(title)}</title>` : "";
  return `<circle cx="${fmtCoord(cx)}" cy="${fmtCoord(cy)}" r="${fmtCoord(r)}" ${attrList}>${inner}</circle>`;
}
