export interface SubtitleCue {
  index: number;
  startMs: number;
  endMs: number;
  text: string;
  speaker?: string;
}

function pad2(n: number): string {
  return String(Math.floor(n)).padStart(2, "0");
}

function pad3(n: number): string {
  return String(Math.floor(n)).padStart(3, "0");
}

export function formatTimestampMs(ms: number, decimalSep: "," | "." = "."): string {
  const safe = Math.max(0, Math.round(ms));
  const hours = Math.floor(safe / 3_600_000);
  const minutes = Math.floor((safe % 3_600_000) / 60_000);
  const seconds = Math.floor((safe % 60_000) / 1000);
  const millis = safe % 1000;
  return `${pad2(hours)}:${pad2(minutes)}:${pad2(seconds)}${decimalSep}${pad3(millis)}`;
}

export function parseTimestampMs(raw: string): number {
  const trimmed = raw.trim().replace(",", ".");
  const parts = trimmed.split(":");
  if (parts.length === 2) {
    const minutes = Number(parts[0]);
    const seconds = Number(parts[1]);
    return Math.round((minutes * 60 + seconds) * 1000);
  }
  if (parts.length === 3) {
    const hours = Number(parts[0]);
    const minutes = Number(parts[1]);
    const seconds = Number(parts[2]);
    return Math.round((hours * 3600 + minutes * 60 + seconds) * 1000);
  }
  throw new Error(`Invalid timestamp format: ${raw}`);
}

export function parseSrt(srt: string): SubtitleCue[] {
  const blocks = srt.replace(/\r\n/g, "\n").trim().split(/\n\s*\n/);
  const cues: SubtitleCue[] = [];
  for (const block of blocks) {
    const lines = block.split("\n").map((l) => l.trim()).filter((l) => l.length > 0);
    if (lines.length < 2) {
      continue;
    }
    const firstLine = lines[0] ?? "";
    const timeLineIdx = firstLine.includes("-->") ? 0 : 1;
    const timeLine = lines[timeLineIdx] ?? "";
    if (!timeLine.includes("-->")) {
      continue;
    }
    const parts = timeLine.split("-->").map((s) => s.trim());
    const startRaw = parts[0] ?? "";
    const endRaw = parts[1] ?? "";
    const index = timeLineIdx === 1 ? Number(firstLine) || cues.length + 1 : cues.length + 1;
    const text = lines.slice(timeLineIdx + 1).join(" ").trim();
    cues.push({
      index,
      startMs: parseTimestampMs(startRaw),
      endMs: parseTimestampMs(endRaw),
      text,
    });
  }
  return cues;
}

export function serializeSrt(cues: ReadonlyArray<SubtitleCue>): string {
  return cues
    .map((cue, idx) => {
      const start = formatTimestampMs(cue.startMs, ",");
      const end = formatTimestampMs(cue.endMs, ",");
      const body = cue.speaker ? `${cue.speaker}: ${cue.text}` : cue.text;
      return `${idx + 1}\n${start} --> ${end}\n${body}`;
    })
    .join("\n\n");
}

export function parseWebVtt(vtt: string): SubtitleCue[] {
  const cleaned = vtt.replace(/\r\n/g, "\n").replace(/^WEBVTT[^\n]*\n+/, "").trim();
  if (!cleaned) {
    return [];
  }
  const blocks = cleaned.split(/\n\s*\n/);
  const cues: SubtitleCue[] = [];
  for (const block of blocks) {
    const lines = block.split("\n").map((l) => l.trim()).filter((l) => l.length > 0);
    const firstLine = lines[0] ?? "";
    if (lines.length < 2 || firstLine.startsWith("NOTE")) {
      continue;
    }
    const timeLineIdx = firstLine.includes("-->") ? 0 : 1;
    const timeLine = lines[timeLineIdx] ?? "";
    if (!timeLine.includes("-->")) {
      continue;
    }
    const parts = timeLine.split("-->").map((s) => s.trim());
    const startRaw = parts[0] ?? "";
    const restRaw = parts[1] ?? "";
    const endRaw = restRaw.split(/\s+/)[0] ?? "";
    const bodyRaw = lines.slice(timeLineIdx + 1).join(" ").trim();
    const voiceMatch = bodyRaw.match(/^<v\s+([^>]+)>(.*)$/);
    const speaker = voiceMatch?.[1]?.trim();
    const text = voiceMatch?.[2] ? voiceMatch[2].replace(/<\/v>/g, "").trim() : bodyRaw;
    cues.push({
      index: cues.length + 1,
      startMs: parseTimestampMs(startRaw),
      endMs: parseTimestampMs(endRaw),
      text,
      speaker,
    });
  }
  return cues;
}

export function serializeWebVtt(cues: ReadonlyArray<SubtitleCue>): string {
  const body = cues
    .map((cue) => {
      const start = formatTimestampMs(cue.startMs, ".");
      const end = formatTimestampMs(cue.endMs, ".");
      const text = cue.speaker ? `<v ${cue.speaker}>${cue.text}` : cue.text;
      return `${start} --> ${end}\n${text}`;
    })
    .join("\n\n");
  return `WEBVTT\n\n${body}`;
}
