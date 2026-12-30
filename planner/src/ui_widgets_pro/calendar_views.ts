/**
 * Accessible interactive HTML and SVG calendar week/month component builders.
 * Zero runtime dependencies; produces escaped, keyboard-navigable, ARIA-labeled markup.
 */

export interface CalendarEventView {
  readonly id: string;
  readonly title: string;
  readonly dateIso: string; // YYYY-MM-DD
  readonly startMinute: number; // 0..1439
  readonly endMinute: number; // 1..1440
  readonly category?: string;
  readonly color?: string;
  readonly completed?: boolean;
  readonly location?: string;
}

export interface WeekGridOptions {
  readonly weekStartIso: string;
  readonly startHour?: number;
  readonly endHour?: number;
  readonly pixelsPerHour?: number;
  readonly title?: string;
  readonly caption?: string;
}

export interface MonthGridOptions {
  readonly year: number;
  readonly month: number; // 1..12
  readonly title?: string;
  readonly todayIso?: string;
  readonly weekStartsOnMonday?: boolean;
}

function escapeXml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatHm(totalMinutes: number): string {
  const clamped = Math.max(0, Math.min(1440, Math.round(totalMinutes)));
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

function addDaysIso(isoDate: string, days: number): string {
  const parts = isoDate.split("-").map(Number);
  const dt = new Date(Date.UTC(parts[0]!, parts[1]! - 1, parts[2]! + days));
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const d = String(dt.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function daysInMonthUtc(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

const WEEKDAY_LABELS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

/**
 * Assigns non-overlapping horizontal lanes to events occurring on the same day.
 */
function layoutDayEvents(
  events: readonly CalendarEventView[],
): Array<{ event: CalendarEventView; lane: number; laneCount: number }> {
  const sorted = [...events].sort((a, b) =>
    a.startMinute !== b.startMinute ? a.startMinute - b.startMinute : a.endMinute - b.endMinute,
  );
  const laneEnds: number[] = [];
  const temp: Array<{ event: CalendarEventView; lane: number }> = [];

  for (const ev of sorted) {
    let assigned = -1;
    for (let i = 0; i < laneEnds.length; i++) {
      if (laneEnds[i]! <= ev.startMinute) {
        assigned = i;
        break;
      }
    }
    if (assigned === -1) {
      assigned = laneEnds.length;
      laneEnds.push(ev.endMinute);
    } else {
      laneEnds[assigned] = ev.endMinute;
    }
    temp.push({ event: ev, lane: assigned });
  }
  const laneCount = Math.max(1, laneEnds.length);
  return temp.map((t) => ({ ...t, laneCount }));
}

/**
 * Renders an accessible SVG weekly schedule grid with time-axis labels,
 * automatic overlap lane placement, and ARIA roles/titles.
 */
export function renderWeekCalendarSvg(
  events: readonly CalendarEventView[],
  options: WeekGridOptions,
): string {
  const startHour = options.startHour ?? 7;
  const endHour = options.endHour ?? 22;
  const pxPerHour = options.pixelsPerHour ?? 44;
  const labelColW = 60;
  const dayColW = 140;
  const headerH = 44;
  const width = labelColW + 7 * dayColW;
  const hours = Math.max(1, endHour - startHour);
  const height = headerH + hours * pxPerHour + 16;

  const dayDates = Array.from({ length: 7 }, (_, i) => addDaysIso(options.weekStartIso, i));
  const byDate = new Map<string, CalendarEventView[]>();
  for (const ev of events) {
    if (!byDate.has(ev.dateIso)) byDate.set(ev.dateIso, []);
    byDate.get(ev.dateIso)!.push(ev);
  }

  const lines: string[] = [];
  const titleText = escapeXml(options.title ?? `Week of ${options.weekStartIso}`);
  const descText = escapeXml(
    options.caption ?? `Weekly schedule from ${dayDates[0]} to ${dayDates[6]}`,
  );

  lines.push(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" role="img" aria-label="${titleText}" class="sf-week-svg">`,
  );
  lines.push(`<title>${titleText}</title><desc>${descText}</desc>`);
  lines.push(`<rect x="0" y="0" width="${width}" height="${height}" fill="#ffffff" />`);

  // Hour gridlines and axis labels
  for (let h = startHour; h <= endHour; h++) {
    const y = headerH + (h - startHour) * pxPerHour;
    lines.push(
      `<line x1="${labelColW}" y1="${y}" x2="${width}" y2="${y}" stroke="#e2e8f0" stroke-width="1" />`,
    );
    lines.push(
      `<text x="${labelColW - 8}" y="${y + 4}" text-anchor="end" font-family="system-ui, sans-serif" font-size="11" fill="#475569">${String(h).padStart(2, "0")}:00</text>`,
    );
  }

  // Day headers and vertical separators
  for (let d = 0; d < 7; d++) {
    const x = labelColW + d * dayColW;
    const dateIso = dayDates[d]!;
    const dayLabel = WEEKDAY_LABELS[d]!;
    lines.push(
      `<line x1="${x}" y1="0" x2="${x}" y2="${height - 16}" stroke="#e2e8f0" stroke-width="1" />`,
    );
    lines.push(
      `<text x="${x + dayColW / 2}" y="20" text-anchor="middle" font-family="system-ui, sans-serif" font-size="12" font-weight="600" fill="#0f172a">${dayLabel}</text>`,
    );
    lines.push(
      `<text x="${x + dayColW / 2}" y="35" text-anchor="middle" font-family="system-ui, sans-serif" font-size="10" fill="#64748b">${escapeXml(dateIso.slice(5))}</text>`,
    );

    const dayEvents = byDate.get(dateIso) ?? [];
    const placed = layoutDayEvents(dayEvents);
    for (const item of placed) {
      const ev = item.event;
      const startClamped = Math.max(startHour * 60, Math.min(endHour * 60, ev.startMinute));
      const endClamped = Math.max(startClamped + 15, Math.min(endHour * 60, ev.endMinute));
      const yTop = headerH + ((startClamped - startHour * 60) / 60) * pxPerHour;
      const rectH = Math.max(18, ((endClamped - startClamped) / 60) * pxPerHour - 2);
      const laneW = (dayColW - 6) / item.laneCount;
      const rx = x + 3 + item.lane * laneW;
      const rw = Math.max(16, laneW - 2);
      const fill = escapeXml(ev.color ?? (ev.completed ? "#94a3b8" : "#2563eb"));
      const ariaLabel = escapeXml(
        `${ev.title}, ${dateIso}, ${formatHm(ev.startMinute)} to ${formatHm(ev.endMinute)}${ev.location ? `, ${ev.location}` : ""}`,
      );
      lines.push(`<g role="listitem" aria-label="${ariaLabel}" data-event-id="${escapeXml(ev.id)}">`);
      lines.push(
        `<rect x="${rx.toFixed(1)}" y="${yTop.toFixed(1)}" width="${rw.toFixed(1)}" height="${rectH.toFixed(1)}" rx="4" fill="${fill}" fill-opacity="0.92" />`,
      );
      lines.push(
        `<text x="${(rx + 5).toFixed(1)}" y="${(yTop + 13).toFixed(1)}" font-family="system-ui, sans-serif" font-size="10" font-weight="600" fill="#ffffff">${escapeXml(ev.title.slice(0, 18))}</text>`,
      );
      if (rectH >= 28) {
        lines.push(
          `<text x="${(rx + 5).toFixed(1)}" y="${(yTop + 25).toFixed(1)}" font-family="system-ui, sans-serif" font-size="9" fill="#e2e8f0">${formatHm(ev.startMinute)}-${formatHm(ev.endMinute)}</text>`,
        );
      }
      lines.push(`</g>`);
    }
  }

  lines.push(`</svg>`);
  return lines.join("\n");
}

/**
 * Renders an accessible semantic HTML month calendar grid (`<table>` with ARIA attributes).
 */
export function renderMonthCalendarHtml(
  events: readonly CalendarEventView[],
  options: MonthGridOptions,
): string {
  const { year, month } = options;
  if (month < 1 || month > 12) throw new RangeError(`Month must be 1..12, got ${month}`);
  const mondayFirst = options.weekStartsOnMonday ?? true;
  const headers = mondayFirst
    ? WEEKDAY_LABELS
    : ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

  const firstDayUtc = new Date(Date.UTC(year, month - 1, 1)).getUTCDay(); // 0=Sun
  const leadingBlanks = mondayFirst ? (firstDayUtc + 6) % 7 : firstDayUtc;
  const totalDays = daysInMonthUtc(year, month);

  const byDate = new Map<string, CalendarEventView[]>();
  for (const ev of events) {
    if (!byDate.has(ev.dateIso)) byDate.set(ev.dateIso, []);
    byDate.get(ev.dateIso)!.push(ev);
  }

  const heading = escapeXml(options.title ?? `${MONTH_NAMES[month - 1]} ${year}`);
  const out: string[] = [];
  out.push(`<section class="sf-month-calendar" aria-label="${heading}">`);
  out.push(`<h2 class="sf-month-title">${heading}</h2>`);
  out.push(`<table role="grid" class="sf-month-grid">`);
  out.push(`<thead><tr>`);
  for (const h of headers) {
    out.push(`<th scope="col">${h}</th>`);
  }
  out.push(`</tr></thead><tbody>`);

  let day = 1;
  const totalCells = Math.ceil((leadingBlanks + totalDays) / 7) * 7;
  for (let cell = 0; cell < totalCells; cell++) {
    if (cell % 7 === 0) out.push(`<tr>`);
    if (cell < leadingBlanks || day > totalDays) {
      out.push(`<td class="sf-cal-empty" aria-disabled="true"></td>`);
    } else {
      const iso = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
      const isToday = options.todayIso === iso;
      const dayEvents = (byDate.get(iso) ?? []).slice().sort((a, b) => a.startMinute - b.startMinute);
      const cls = isToday ? "sf-cal-day sf-cal-today" : "sf-cal-day";
      out.push(
        `<td class="${cls}" data-date="${iso}"${isToday ? ' aria-current="date"' : ""}>`,
      );
      out.push(`<div class="sf-cal-daynum">${day}</div>`);
      if (dayEvents.length > 0) {
        out.push(`<ul class="sf-cal-events" aria-label="${dayEvents.length} events on ${iso}">`);
        for (const ev of dayEvents) {
          const styleAttr = ev.color ? ` style="border-left:3px solid ${escapeXml(ev.color)}"` : "";
          out.push(
            `<li class="sf-cal-ev${ev.completed ? " sf-done" : ""}" data-event-id="${escapeXml(ev.id)}"${styleAttr}>` +
              `<span class="sf-cal-time">${formatHm(ev.startMinute)}</span> ` +
              `<span class="sf-cal-title">${escapeXml(ev.title)}</span></li>`,
          );
        }
        out.push(`</ul>`);
      }
      out.push(`</td>`);
      day++;
    }
    if (cell % 7 === 6) out.push(`</tr>`);
  }

  out.push(`</tbody></table></section>`);
  return out.join("\n");
}
