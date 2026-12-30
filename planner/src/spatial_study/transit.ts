/**
 * Campus transit timetable matcher finding the earliest feasible departure
 * arriving before a target class or study-block start minute.
 */

export interface TransitDeparture {
  readonly line: string;
  readonly departureMinute: number;
  readonly arrivalMinute: number;
  readonly stopName: string;
}

export function matchTransitDepartures(
  departures: readonly TransitDeparture[],
  readyAtMinute: number,
  arriveByMinute: number,
  bufferMinutes = 3,
): readonly TransitDeparture[] {
  const minDep = readyAtMinute + Math.max(0, bufferMinutes);
  return departures
    .filter((d) => d.departureMinute >= minDep && d.arrivalMinute <= arriveByMinute)
    .sort((a, b) => b.departureMinute - a.departureMinute || a.arrivalMinute - b.arrivalMinute);
}
