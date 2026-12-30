import { SeededRng } from "../core/prng.js";
import { INTERVAL_NAMES, NOTE_NAMES_SHARP, midiToNote } from "./pitch_scales.js";

export interface BeatGridSlot {
  readonly bar: number;
  readonly beat: number;
  readonly subdivision: number;
  readonly accent: "downbeat" | "strong" | "weak" | "sub";
  readonly timeSeconds: number;
}

export function buildRhythmGrid(params: {
  bpm: number;
  beatsPerBar: number;
  bars: number;
  subdivisionsPerBeat?: number;
}): BeatGridSlot[] {
  const { bpm, beatsPerBar, bars, subdivisionsPerBeat = 1 } = params;
  if (bpm <= 0 || beatsPerBar <= 0 || bars <= 0 || subdivisionsPerBeat <= 0) {
    throw new Error("All rhythm grid parameters must be positive");
  }
  const beatSeconds = 60 / bpm;
  const subSeconds = beatSeconds / subdivisionsPerBeat;
  const slots: BeatGridSlot[] = [];
  let slotIdx = 0;

  for (let bar = 1; bar <= bars; bar += 1) {
    for (let beat = 1; beat <= beatsPerBar; beat += 1) {
      for (let sub = 1; sub <= subdivisionsPerBeat; sub += 1) {
        let accent: BeatGridSlot["accent"] = "sub";
        if (sub === 1) {
          if (beat === 1) accent = "downbeat";
          else if (beatsPerBar === 4 && beat === 3) accent = "strong";
          else if (beatsPerBar === 6 && beat === 4) accent = "strong";
          else accent = "weak";
        }
        slots.push({
          bar,
          beat,
          subdivision: sub,
          accent,
          timeSeconds: Math.round(slotIdx * subSeconds * 1000) / 1000,
        });
        slotIdx += 1;
      }
    }
  }
  return slots;
}

export function computeMeasureDurationSeconds(bpm: number, beatsPerBar: number, beatUnit = 4): number {
  if (bpm <= 0 || beatsPerBar <= 0 || beatUnit <= 0) {
    throw new Error("Invalid tempo or time signature");
  }
  const quarterPerBeat = 4 / beatUnit;
  return Math.round(((beatsPerBar * quarterPerBeat * 60) / bpm) * 1000) / 1000;
}

export interface EarTrainingQuestion {
  readonly id: string;
  readonly promptNotes: readonly [string, string];
  readonly answerLabel: string;
  readonly choices: readonly string[];
  readonly semitones: number;
}

export function generateIntervalQuiz(
  count = 5,
  seed = 123,
): EarTrainingQuestion[] {
  const rng = new SeededRng(seed);
  const allLabels = Object.values(INTERVAL_NAMES);
  const questions: EarTrainingQuestion[] = [];

  for (let i = 0; i < count; i += 1) {
    const baseMidi = rng.nextInt(55, 67);
    const semitones = rng.nextInt(1, 12);
    const answerLabel = INTERVAL_NAMES[semitones] ?? "P5";
    const choiceSet = new Set<string>([answerLabel]);
    while (choiceSet.size < 4) {
      const candidate = allLabels[rng.nextInt(0, allLabels.length - 1)]!;
      choiceSet.add(candidate);
    }
    const choices = Array.from(choiceSet);
    for (let j = choices.length - 1; j > 0; j -= 1) {
      const k = rng.nextInt(0, j);
      const tmp = choices[j]!;
      choices[j] = choices[k]!;
      choices[k] = tmp;
    }
    questions.push({
      id: `q${i + 1}`,
      promptNotes: [midiToNote(baseMidi), midiToNote(baseMidi + semitones)],
      answerLabel,
      choices,
      semitones,
    });
  }
  return questions;
}

export function transposePitchClass(note: string, semitones: number): string {
  const idx = NOTE_NAMES_SHARP.indexOf(note as (typeof NOTE_NAMES_SHARP)[number]);
  if (idx === -1) {
    throw new Error(`Expected sharp pitch class name, received: ${note}`);
  }
  return NOTE_NAMES_SHARP[((idx + semitones) % 12 + 12) % 12]!;
}
