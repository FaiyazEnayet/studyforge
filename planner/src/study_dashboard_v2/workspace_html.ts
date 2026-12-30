/**
 * Accessible keyboard-navigable multi-panel study workspace HTML/SVG renderer.
 *
 * Produces self-contained, ARIA-annotated HTML5 panels with roving-tabindex
 * markup, skip links, focus rings, and crisp inline SVG progress gauges.
 */

export interface WorkspacePanelItem {
  readonly id: string;
  readonly title: string;
  readonly subtitle?: string;
  readonly badge?: string;
  readonly status?: "done" | "active" | "pending" | "risk";
  readonly minutes?: number;
}

export interface WorkspacePanel {
  readonly id: string;
  readonly label: string;
  readonly heading: string;
  readonly description?: string;
  readonly items: readonly WorkspacePanelItem[];
}

export interface WorkspaceRenderOptions {
  readonly title: string;
  readonly termLabel: string;
  readonly activePanelId?: string;
  readonly totalMinutesGoal?: number;
  readonly completedMinutes?: number;
  readonly darkMode?: boolean;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Render an accessible inline SVG ring gauge for completion percentage.
 */
export function renderWorkspaceRingSvg(
  percent: number,
  label: string,
  size = 96,
  stroke = 9
): string {
  const clamped = Math.max(0, Math.min(100, percent));
  const r = (size - stroke) / 2;
  const cx = size / 2;
  const circ = 2 * Math.PI * r;
  const offset = circ * (1 - clamped / 100);
  const safeLabel = escapeHtml(label);
  const display = `${Math.round(clamped)}%`;

  return [
    `<svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" role="img" aria-label="${safeLabel}: ${display}">`,
    `<title>${safeLabel}: ${display}</title>`,
    `<circle cx="${cx}" cy="${cx}" r="${r}" fill="none" stroke="#e2e8f0" stroke-width="${stroke}" />`,
    `<circle cx="${cx}" cy="${cx}" r="${r}" fill="none" stroke="#2563eb" stroke-width="${stroke}" stroke-linecap="round" stroke-dasharray="${circ.toFixed(2)}" stroke-dashoffset="${offset.toFixed(2)}" transform="rotate(-90 ${cx} ${cx})" />`,
    `<text x="${cx}" y="${cx + 5}" text-anchor="middle" font-family="system-ui, sans-serif" font-size="${Math.round(size * 0.22)}" font-weight="700" fill="currentColor">${display}</text>`,
    `</svg>`,
  ].join("");
}

/**
 * Render a horizontal stacked minutes bar SVG across panels.
 */
export function renderPanelAllocationSvg(
  panels: readonly WorkspacePanel[],
  width = 480,
  height = 24
): string {
  const palette = ["#2563eb", "#0891b2", "#16a34a", "#d97706", "#7c3aed", "#dc2626"];
  const totals = panels.map((p) =>
    p.items.reduce((s, item) => s + Math.max(0, item.minutes ?? 0), 0)
  );
  const sum = totals.reduce((s, v) => s + v, 0);
  const parts: string[] = [
    `<svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="Study time allocation across panels">`,
    `<rect x="0" y="0" width="${width}" height="${height}" rx="6" fill="#e2e8f0" />`,
  ];

  if (sum > 0) {
    let x = 0;
    for (let i = 0; i < panels.length; i++) {
      const val = totals[i] ?? 0;
      if (val <= 0) continue;
      const segW = (val / sum) * width;
      const color = palette[i % palette.length]!;
      const title = `${escapeHtml(panels[i]!.label)}: ${val} min`;
      parts.push(
        `<rect x="${x.toFixed(2)}" y="0" width="${segW.toFixed(2)}" height="${height}" fill="${color}"><title>${title}</title></rect>`
      );
      x += segW;
    }
  }
  parts.push(`</svg>`);
  return parts.join("");
}

/**
 * Render a complete, keyboard-navigable multi-panel study workspace HTML document.
 */
export function renderStudyWorkspaceHtml(
  panels: readonly WorkspacePanel[],
  options: WorkspaceRenderOptions
): string {
  const activeId = options.activePanelId ?? panels[0]?.id ?? "";
  const completed = options.completedMinutes ?? 0;
  const goal = Math.max(1, options.totalMinutesGoal ?? 1);
  const pct = Math.min(100, (completed / goal) * 100);
  const bg = options.darkMode ? "#0f172a" : "#f8fafc";
  const surface = options.darkMode ? "#1e293b" : "#ffffff";
  const text = options.darkMode ? "#f1f5f9" : "#0f172a";
  const muted = options.darkMode ? "#94a3b8" : "#475569";
  const border = options.darkMode ? "#334155" : "#cbd5e1";

  const tabsHtml = panels
    .map((p, idx) => {
      const selected = p.id === activeId || (activeId === "" && idx === 0);
      const safeId = escapeHtml(p.id);
      return `<button type="button" role="tab" id="tab-${safeId}" aria-selected="${selected}" aria-controls="panel-${safeId}" tabindex="${selected ? 0 : -1}" class="ws-tab${selected ? " is-active" : ""}">${escapeHtml(p.label)}</button>`;
    })
    .join("\n        ");

  const panelsHtml = panels
    .map((p, idx) => {
      const selected = p.id === activeId || (activeId === "" && idx === 0);
      const safeId = escapeHtml(p.id);
      const itemsHtml = p.items
        .map((it) => {
          const status = it.status ?? "pending";
          const mins = it.minutes !== undefined ? `<span class="ws-mins">${it.minutes} min</span>` : "";
          const badge = it.badge ? `<span class="ws-badge">${escapeHtml(it.badge)}</span>` : "";
          const sub = it.subtitle ? `<p class="ws-sub">${escapeHtml(it.subtitle)}</p>` : "";
          return `<li class="ws-item status-${escapeHtml(status)}"><div class="ws-item-top"><strong>${escapeHtml(it.title)}</strong>${badge}${mins}</div>${sub}</li>`;
        })
        .join("\n          ");

      return `<section role="tabpanel" id="panel-${safeId}" aria-labelledby="tab-${safeId}" tabindex="0"${selected ? "" : " hidden"} class="ws-panel">
        <h2>${escapeHtml(p.heading)}</h2>
        ${p.description ? `<p class="ws-desc">${escapeHtml(p.description)}</p>` : ""}
        <ul class="ws-list">
          ${itemsHtml}
        </ul>
      </section>`;
    })
    .join("\n      ");

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(options.title)}</title>
  <style>
    :root { --bg: ${bg}; --surface: ${surface}; --text: ${text}; --muted: ${muted}; --border: ${border}; --accent: #2563eb; }
    * { box-sizing: border-box; }
    body { margin: 0; font-family: system-ui, -apple-system, sans-serif; background: var(--bg); color: var(--text); line-height: 1.5; }
    .skip-link { position: absolute; left: -9999px; top: 0; background: var(--accent); color: #fff; padding: 8px 12px; z-index: 100; }
    .skip-link:focus { left: 8px; top: 8px; }
    .ws-shell { max-width: 960px; margin: 0 auto; padding: 24px 16px 48px; }
    .ws-header { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 16px; background: var(--surface); border: 1px solid var(--border); border-radius: 12px; padding: 20px; }
    .ws-term { margin: 0; color: var(--muted); font-size: 0.9rem; }
    .ws-tabs { display: flex; flex-wrap: wrap; gap: 8px; margin: 20px 0 12px; }
    .ws-tab { padding: 8px 14px; border-radius: 8px; border: 1px solid var(--border); background: var(--surface); color: var(--text); cursor: pointer; font-weight: 600; }
    .ws-tab.is-active { background: var(--accent); color: #fff; border-color: var(--accent); }
    .ws-tab:focus-visible, .ws-panel:focus-visible { outline: 3px solid #f59e0b; outline-offset: 2px; }
    .ws-panel { background: var(--surface); border: 1px solid var(--border); border-radius: 12px; padding: 20px; }
    .ws-desc { color: var(--muted); margin-top: 0; }
    .ws-list { list-style: none; padding: 0; margin: 12px 0 0; display: grid; gap: 10px; }
    .ws-item { border: 1px solid var(--border); border-left-width: 4px; border-radius: 8px; padding: 12px 14px; }
    .status-done { border-left-color: #16a34a; }
    .status-active { border-left-color: #2563eb; }
    .status-pending { border-left-color: #64748b; }
    .status-risk { border-left-color: #dc2626; }
    .ws-item-top { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
    .ws-badge { font-size: 0.75rem; padding: 2px 8px; border-radius: 999px; background: rgba(37, 99, 235, 0.14); color: var(--accent); }
    .ws-mins { margin-left: auto; font-size: 0.85rem; color: var(--muted); }
    .ws-sub { margin: 4px 0 0; font-size: 0.9rem; color: var(--muted); }
    .ws-alloc { margin: 12px 0 0; }
  </style>
</head>
<body>
  <a class="skip-link" href="#ws-main">Skip to workspace panels</a>
  <div class="ws-shell">
    <header class="ws-header">
      <div>
        <p class="ws-term">${escapeHtml(options.termLabel)}</p>
        <h1 style="margin:4px 0 0">${escapeHtml(options.title)}</h1>
        <div class="ws-alloc">${renderPanelAllocationSvg(panels)}</div>
      </div>
      <div>${renderWorkspaceRingSvg(pct, "Term progress")}</div>
    </header>
    <main id="ws-main">
      <div role="tablist" aria-label="Study workspace sections" class="ws-tabs">
        ${tabsHtml}
      </div>
      ${panelsHtml}
    </main>
  </div>
</body>
</html>`;
}
