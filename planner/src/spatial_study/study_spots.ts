/**
 * Study-spot finder and scorer balancing noise level, power outlets,
 * Wi-Fi quality, seating availability, and walking distance.
 */

export interface StudySpot {
  readonly id: string;
  readonly name: string;
  readonly building: string;
  readonly noiseLevel: "silent" | "quiet" | "moderate" | "lively";
  readonly hasOutlets: boolean;
  readonly wifiScore: number; // 1..5
  readonly seatsAvailable: number;
  readonly walkMinutes: number;
  readonly openUntilMinute: number;
}

export interface StudySpotPreferences {
  readonly desiredNoise: StudySpot["noiseLevel"];
  readonly requireOutlets: boolean;
  readonly minSeats?: number;
  readonly maxWalkMinutes?: number;
  readonly stayUntilMinute?: number;
}

const NOISE_RANK: Readonly<Record<StudySpot["noiseLevel"], number>> = {
  silent: 0,
  quiet: 1,
  moderate: 2,
  lively: 3,
};

export function rankStudySpots(
  spots: readonly StudySpot[],
  prefs: StudySpotPreferences,
): readonly { readonly spot: StudySpot; readonly score: number }[] {
  const minSeats = prefs.minSeats ?? 1;
  return spots
    .filter((s) => {
      if (prefs.requireOutlets && !s.hasOutlets) return false;
      if (s.seatsAvailable < minSeats) return false;
      if (prefs.maxWalkMinutes !== undefined && s.walkMinutes > prefs.maxWalkMinutes) return false;
      if (prefs.stayUntilMinute !== undefined && s.openUntilMinute < prefs.stayUntilMinute) return false;
      return true;
    })
    .map((spot) => {
      const noiseDiff = Math.abs(NOISE_RANK[spot.noiseLevel] - NOISE_RANK[prefs.desiredNoise]);
      const noiseScore = Math.max(0, 35 - noiseDiff * 12);
      const wifiScore = Math.min(25, spot.wifiScore * 5);
      const walkScore = Math.max(0, 20 - spot.walkMinutes * 1.5);
      const outletScore = spot.hasOutlets ? 10 : 0;
      const seatScore = Math.min(10, spot.seatsAvailable * 1.5);
      return {
        spot,
        score: Math.round((noiseScore + wifiScore + walkScore + outletScore + seatScore) * 100) / 100,
      };
    })
    .sort((a, b) => b.score - a.score || a.spot.walkMinutes - b.spot.walkMinutes);
}
