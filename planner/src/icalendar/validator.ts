/**
 * Strict RFC 5545 compliance validator for generated or imported `.ics` payloads.
 */

import { utf8ByteLength } from "../core/crypto.js";
import { MAX_LINE_OCTETS } from "./fold.js";
import { parseICalendar } from "./import.js";

export interface ICalendarValidationFinding {
  readonly severity: "error" | "warning";
  readonly code: string;
  readonly message: string;
}

export interface ICalendarValidationResult {
  readonly valid: boolean;
  readonly eventCount: number;
  readonly findings: readonly ICalendarValidationFinding[];
}

/**
 * Validate an `.ics` document string against RFC 5545 structural rules.
 */
export function validateICalendarText(icsText: string): ICalendarValidationResult {
  const findings: ICalendarValidationFinding[] = [];

  if (!icsText.includes("\r\n")) {
    findings.push({
      severity: "warning",
      code: "CRLF_ENDINGS",
      message: "RFC 5545 expects CRLF line endings.",
    });
  }

  const physicalLines = icsText.split(/\r\n|\n/);
  for (let i = 0; i < physicalLines.length; i += 1) {
    const line = physicalLines[i] ?? "";
    const octets = utf8ByteLength(line);
    if (octets > MAX_LINE_OCTETS) {
      findings.push({
        severity: "error",
        code: "LINE_TOO_LONG",
        message: `Physical line ${i + 1} is ${octets} octets (limit ${MAX_LINE_OCTETS}).`,
      });
    }
  }

  const parsed = parseICalendar(icsText);

  for (const warn of parsed.warnings) {
    findings.push({ severity: "warning", code: "PARSE_WARNING", message: warn });
  }

  if (parsed.version !== "2.0") {
    findings.push({
      severity: "error",
      code: "MISSING_VERSION",
      message: `Expected VERSION:2.0, got ${parsed.version || "(missing)"}.`,
    });
  }

  if (!parsed.prodId) {
    findings.push({
      severity: "error",
      code: "MISSING_PRODID",
      message: "Missing required PRODID property.",
    });
  }

  const seenUids = new Set<string>();
  for (let i = 0; i < parsed.events.length; i += 1) {
    const ev = parsed.events[i]!;
    if (!ev.uid) {
      findings.push({
        severity: "error",
        code: "MISSING_UID",
        message: `Event ${i + 1} is missing required UID.`,
      });
    } else if (seenUids.has(ev.uid)) {
      findings.push({
        severity: "error",
        code: "DUPLICATE_UID",
        message: `Duplicate UID detected: ${ev.uid}.`,
      });
    } else {
      seenUids.add(ev.uid);
    }

    if (!ev.dtstart) {
      findings.push({
        severity: "error",
        code: "MISSING_DTSTART",
        message: `Event ${ev.uid || i + 1} is missing DTSTART.`,
      });
    }
    if (!ev.dtend) {
      findings.push({
        severity: "warning",
        code: "MISSING_DTEND",
        message: `Event ${ev.uid || i + 1} is missing DTEND.`,
      });
    }
    if (!ev.dtstamp) {
      findings.push({
        severity: "error",
        code: "MISSING_DTSTAMP",
        message: `Event ${ev.uid || i + 1} is missing DTSTAMP.`,
      });
    }
  }

  const hasErrors = findings.some((f) => f.severity === "error");
  return {
    valid: !hasErrors,
    eventCount: parsed.events.length,
    findings,
  };
}
