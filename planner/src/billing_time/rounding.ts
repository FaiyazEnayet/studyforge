/**
 * Time rounding policies for billing and reporting: none, nearest 5 min,
 * nearest 6 min (0.1h), nearest 15 min, and ceiling 15 min.
 */

export type TimeRoundingPolicy =
  | "none"
  | "nearest_5"
  | "nearest_6"
  | "nearest_15"
  | "ceil_15";

export interface RoundingResult {
  readonly rawMinutes: number;
  readonly roundedMinutes: number;
  readonly deltaMinutes: number;
  readonly policy: TimeRoundingPolicy;
}

export function applyTimeRounding(
  rawMinutes: number,
  policy: TimeRoundingPolicy,
): RoundingResult {
  const raw = Math.max(0, rawMinutes);
  let rounded = raw;
  switch (policy) {
    case "nearest_5":
      rounded = Math.round(raw / 5) * 5;
      break;
    case "nearest_6":
      rounded = Math.round(raw / 6) * 6;
      break;
    case "nearest_15":
      rounded = Math.round(raw / 15) * 15;
      break;
    case "ceil_15":
      rounded = Math.ceil(raw / 15) * 15;
      break;
    case "none":
      rounded = raw;
      break;
  }
  return {
    rawMinutes: raw,
    roundedMinutes: rounded,
    deltaMinutes: Math.round((rounded - raw) * 100) / 100,
    policy,
  };
}
