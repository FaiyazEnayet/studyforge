/**
 * RFC 5545 TEXT escaping and unescaping helpers.
 *
 * Matches `studyforge.icalendar.escape_text` byte-for-byte: strips C0 control
 * characters other than tab, then escapes backslash, semicolon, comma, CRLF,
 * CR, and LF.
 */

// eslint-disable-next-line no-control-regex
const CONTROLS_RE = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g;

/**
 * Escape a string for an RFC 5545 TEXT property value.
 */
export function escapeText(value: string): string {
  let text = String(value).replace(CONTROLS_RE, "");
  text = text.replaceAll("\\", "\\\\");
  text = text.replaceAll(";", "\\;").replaceAll(",", "\\,");
  text = text.replaceAll("\r\n", "\\n").replaceAll("\r", "\\n");
  return text.replaceAll("\n", "\\n");
}

/**
 * Unescape an RFC 5545 TEXT property value back to plain Unicode text.
 */
export function unescapeText(value: string): string {
  let out = "";
  for (let i = 0; i < value.length; i += 1) {
    const ch = value[i];
    if (ch === "\\" && i + 1 < value.length) {
      const next = value[i + 1];
      if (next === "n" || next === "N") {
        out += "\n";
        i += 1;
        continue;
      }
      if (next === "\\" || next === ";" || next === ",") {
        out += next;
        i += 1;
        continue;
      }
    }
    out += ch ?? "";
  }
  return out;
}

/**
 * Split a comma-separated RFC 5545 property list while honoring backslash escapes.
 */
export function splitEscapedList(value: string): string[] {
  const parts: string[] = [];
  let current = "";
  let escaped = false;
  for (let i = 0; i < value.length; i += 1) {
    const ch = value[i] ?? "";
    if (escaped) {
      current += ch;
      escaped = false;
      continue;
    }
    if (ch === "\\") {
      current += ch;
      escaped = true;
      continue;
    }
    if (ch === ",") {
      parts.push(unescapeText(current));
      current = "";
      continue;
    }
    current += ch;
  }
  if (current.length > 0 || parts.length > 0) {
    parts.push(unescapeText(current));
  }
  return parts;
}
