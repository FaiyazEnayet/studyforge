/**
 * UTF-8-safe RFC 5545 75-octet line folding and unfolding.
 *
 * Matches `studyforge.icalendar.fold_line` byte-for-byte: never splits a
 * multi-byte UTF-8 sequence across physical lines, and prefixes continuation
 * lines with a single ASCII space.
 */

import { decodeUtf8, encodeUtf8 } from "../core/crypto.js";

export const MAX_LINE_OCTETS = 75;

/**
 * Fold one logical RFC 5545 content line into physical lines <= 75 UTF-8 octets.
 */
export function foldLine(line: string, maxOctets = MAX_LINE_OCTETS): string[] {
  const raw = encodeUtf8(line);
  if (raw.length <= maxOctets) {
    return [line];
  }

  const parts: string[] = [];
  let offset = 0;
  let budget = maxOctets;

  while (offset < raw.length) {
    let cut = Math.min(budget, raw.length - offset);
    let chunk = "";
    let found = false;

    while (cut > 0) {
      try {
        chunk = decodeUtf8(raw.subarray(offset, offset + cut), true);
        found = true;
        break;
      } catch {
        cut -= 1;
      }
    }

    if (!found) {
      throw new Error(`cannot fold line within ${maxOctets} octets`);
    }

    parts.push(parts.length === 0 ? chunk : ` ${chunk}`);
    offset += cut;
    budget = maxOctets - 1;
  }

  return parts;
}

/**
 * Unfold RFC 5545 physical lines separated by CRLF/LF + single space or tab.
 */
export function unfoldLines(icsText: string): string[] {
  const normalized = icsText.replaceAll("\r\n", "\n").replaceAll("\r", "\n");
  const rawLines = normalized.split("\n");
  const logical: string[] = [];

  for (const line of rawLines) {
    if (line.length === 0) {
      continue;
    }
    if ((line.startsWith(" ") || line.startsWith("\t")) && logical.length > 0) {
      const prevIdx = logical.length - 1;
      logical[prevIdx] = `${logical[prevIdx] ?? ""}${line.slice(1)}`;
    } else {
      logical.push(line);
    }
  }

  return logical;
}

/**
 * Return true if every physical line in an `.ics` payload fits within 75 octets.
 */
export function allLinesWithinOctetLimit(
  icsText: string,
  maxOctets = MAX_LINE_OCTETS,
): boolean {
  const lines = icsText.split(/\r\n|\r|\n/);
  for (const line of lines) {
    if (encodeUtf8(line).length > maxOctets) {
      return false;
    }
  }
  return true;
}
