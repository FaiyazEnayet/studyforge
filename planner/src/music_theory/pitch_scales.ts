export const NOTE_NAMES_SHARP = [
  "C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B",
] as const;

export const NOTE_NAMES_FLAT = [
  "C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B",
] as const;

export const SCALE_PATTERNS: Readonly<Record<string, readonly number[]>> = {
  major: [0, 2, 4, 5, 7, 9, 11],
  natural_minor: [0, 2, 3, 5, 7, 8, 10],
  harmonic_minor: [0, 2, 3, 5, 7, 8, 11],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  phrygian: [0, 1, 3, 5, 7, 8, 10],
  lydian: [0, 2, 4, 6, 7, 9, 11],
  mixolydian: [0, 2, 4, 5, 7, 9, 10],
  pentatonic_major: [0, 2, 4, 7, 9],
  pentatonic_minor: [0, 3, 5, 7, 10],
  blues: [0, 3, 5, 6, 7, 10],
};

export const CHORD_PATTERNS: Readonly<Record<string, readonly number[]>> = {
  major: [0, 4, 7],
  minor: [0, 3, 7],
  diminished: [0, 3, 6],
  augmented: [0, 4, 8],
  sus2: [0, 2, 7],
  sus4: [0, 5, 7],
  maj7: [0, 4, 7, 11],
  min7: [0, 3, 7, 10],
  dom7: [0, 4, 7, 10],
  dim7: [0, 3, 6, 9],
};

export const INTERVAL_NAMES: Readonly<Record<number, string>> = {
  0: "P1",
  1: "m2",
  2: "M2",
  3: "m3",
  4: "M3",
  5: "P4",
  6: "TT",
  7: "P5",
  8: "m6",
  9: "M6",
  10: "m7",
  11: "M7",
  12: "P8",
};

const NOTE_TO_PC: Readonly<Record<string, number>> = {
  C: 0, "C#": 1, Db: 1, D: 2, "D#": 3, Eb: 3, E: 4, F: 5, "F#": 6,
  Gb: 6, G: 7, "G#": 8, Ab: 8, A: 9, "A#": 10, Bb: 10, B: 11,
};

export function noteToMidi(noteWithOctave: string): number {
  const match = noteWithOctave.trim().match(/^([A-G][#b]?)(-?\d)$/);
  if (!match) {
    throw new Error(`Invalid note format: ${noteWithOctave}`);
  }
  const pc = NOTE_TO_PC[match[1]!];
  if (pc === undefined) {
    throw new Error(`Unknown pitch class: ${match[1]}`);
  }
  const octave = Number(match[2]);
  return (octave + 1) * 12 + pc;
}

export function midiToNote(midi: number, preferFlats = false): string {
  const rounded = Math.round(midi);
  const pc = ((rounded % 12) + 12) % 12;
  const octave = Math.floor(rounded / 12) - 1;
  const names = preferFlats ? NOTE_NAMES_FLAT : NOTE_NAMES_SHARP;
  return `${names[pc]!}${octave}`;
}

export function midiToFrequencyHz(midi: number, a4Hz = 440): number {
  return Math.round(a4Hz * Math.pow(2, (midi - 69) / 12) * 100) / 100;
}

export function identifyInterval(noteA: string, noteB: string): {
  semitones: number;
  label: string;
} {
  const diff = Math.abs(noteToMidi(noteB) - noteToMidi(noteA));
  const reduced = diff % 12;
  const label = diff === 12 ? "P8" : (INTERVAL_NAMES[reduced] ?? `${diff}st`);
  return { semitones: diff, label };
}

export function buildScale(
  root: string,
  mode: keyof typeof SCALE_PATTERNS,
  preferFlats = false,
): string[] {
  const pc = NOTE_TO_PC[root];
  const pattern = SCALE_PATTERNS[mode];
  if (pc === undefined || !pattern) {
    throw new Error(`Invalid root '${root}' or scale mode '${mode}'`);
  }
  const names = preferFlats ? NOTE_NAMES_FLAT : NOTE_NAMES_SHARP;
  return pattern.map((step) => names[(pc + step) % 12]!);
}

export function buildChord(
  root: string,
  quality: keyof typeof CHORD_PATTERNS,
  preferFlats = false,
): string[] {
  const pc = NOTE_TO_PC[root];
  const pattern = CHORD_PATTERNS[quality];
  if (pc === undefined || !pattern) {
    throw new Error(`Invalid root '${root}' or chord quality '${quality}'`);
  }
  const names = preferFlats ? NOTE_NAMES_FLAT : NOTE_NAMES_SHARP;
  return pattern.map((step) => names[(pc + step) % 12]!);
}

export interface KeySignatureInfo {
  readonly key: string;
  readonly accidentals: number; // positive = sharps, negative = flats
  readonly relativeMinor: string;
  readonly circleIndex: number;
}

export const CIRCLE_OF_FIFTHS: readonly KeySignatureInfo[] = [
  { key: "C", accidentals: 0, relativeMinor: "Am", circleIndex: 0 },
  { key: "G", accidentals: 1, relativeMinor: "Em", circleIndex: 1 },
  { key: "D", accidentals: 2, relativeMinor: "Bm", circleIndex: 2 },
  { key: "A", accidentals: 3, relativeMinor: "F#m", circleIndex: 3 },
  { key: "E", accidentals: 4, relativeMinor: "C#m", circleIndex: 4 },
  { key: "B", accidentals: 5, relativeMinor: "G#m", circleIndex: 5 },
  { key: "F#", accidentals: 6, relativeMinor: "D#m", circleIndex: 6 },
  { key: "Db", accidentals: -5, relativeMinor: "Bbm", circleIndex: 7 },
  { key: "Ab", accidentals: -4, relativeMinor: "Fm", circleIndex: 8 },
  { key: "Eb", accidentals: -3, relativeMinor: "Cm", circleIndex: 9 },
  { key: "Bb", accidentals: -2, relativeMinor: "Gm", circleIndex: 10 },
  { key: "F", accidentals: -1, relativeMinor: "Dm", circleIndex: 11 },
];

export function getKeySignature(majorKey: string): KeySignatureInfo | undefined {
  return CIRCLE_OF_FIFTHS.find((k) => k.key === majorKey);
}
