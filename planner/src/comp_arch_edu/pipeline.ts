/**
 * 5-stage classic RISC pipeline simulator (IF, ID, EX, MEM, WB):
 * - RAW data hazard detection with optional EX/MEM forwarding
 * - Load-use stall insertion
 * - Control hazard penalties with configurable branch predictors
 *   (always-not-taken, 1-bit bimodal, 2-bit saturating counter)
 * - Cycle-by-cycle stage matrix and CPI/speedup metrics
 */

export type PipeOp = "ALU" | "LOAD" | "STORE" | "BRANCH" | "NOP";

export interface PipeInstruction {
  readonly id: number;
  readonly op: PipeOp;
  readonly dst?: string;
  readonly src1?: string;
  readonly src2?: string;
  readonly branchTaken?: boolean;
  readonly label?: string;
}

export type BranchPredictorKind = "not-taken" | "one-bit" | "two-bit";

export interface PipelineOptions {
  readonly forwarding?: boolean;
  readonly branchPredictor?: BranchPredictorKind;
  readonly maxCycles?: number;
}

export interface PipelineStageSnapshot {
  readonly cycle: number;
  readonly ifInstr: number | null;
  readonly idInstr: number | null;
  readonly exInstr: number | null;
  readonly memInstr: number | null;
  readonly wbInstr: number | null;
  readonly stall: boolean;
  readonly flush: boolean;
  readonly event: string;
}

export interface PipelineSimResult {
  readonly totalCycles: number;
  readonly completedInstructions: number;
  readonly stallCycles: number;
  readonly flushCycles: number;
  readonly dataHazards: number;
  readonly branchMispredictions: number;
  readonly cpi: number;
  readonly speedupVsUnpipelined: number;
  readonly timeline: readonly PipelineStageSnapshot[];
  readonly branchAccuracy: number;
}

/**
 * Predicts branch direction and updates predictor state table.
 */
class BranchPredictor {
  private readonly table = new Map<number, number>();

  constructor(private readonly kind: BranchPredictorKind) {}

  predict(pc: number): boolean {
    if (this.kind === "not-taken") return false;
    const state = this.table.get(pc) ?? (this.kind === "two-bit" ? 1 : 0);
    if (this.kind === "one-bit") return state === 1;
    return state >= 2;
  }

  update(pc: number, taken: boolean): void {
    if (this.kind === "not-taken") return;
    if (this.kind === "one-bit") {
      this.table.set(pc, taken ? 1 : 0);
      return;
    }
    const state = this.table.get(pc) ?? 1;
    const next = taken ? Math.min(3, state + 1) : Math.max(0, state - 1);
    this.table.set(pc, next);
  }
}

function usesReg(instr: PipeInstruction, reg: string): boolean {
  if (!reg || reg === "x0" || reg === "zero") return false;
  return instr.src1 === reg || instr.src2 === reg;
}

function writesReg(instr: PipeInstruction): string | null {
  if (instr.op === "STORE" || instr.op === "BRANCH" || instr.op === "NOP") return null;
  if (!instr.dst || instr.dst === "x0" || instr.dst === "zero") return null;
  return instr.dst;
}

/**
 * Simulates a sequence of instructions through a classic 5-stage pipeline.
 */
export function simulatePipeline5Stage(
  program: readonly PipeInstruction[],
  options: PipelineOptions = {},
): PipelineSimResult {
  const forwarding = options.forwarding ?? true;
  const predictorKind = options.branchPredictor ?? "two-bit";
  const maxCycles = options.maxCycles ?? Math.max(50, program.length * 10);
  const predictor = new BranchPredictor(predictorKind);

  let pc = 0;
  let ifReg: PipeInstruction | null = null;
  let idReg: PipeInstruction | null = null;
  let exReg: PipeInstruction | null = null;
  let memReg: PipeInstruction | null = null;
  let wbReg: PipeInstruction | null = null;

  let cycle = 0;
  let completed = 0;
  let stallCycles = 0;
  let flushCycles = 0;
  let dataHazards = 0;
  let branchesSeen = 0;
  let branchMispredictions = 0;
  const timeline: PipelineStageSnapshot[] = [];

  while (cycle < maxCycles) {
    if (pc >= program.length && !ifReg && !idReg && !exReg && !memReg && !wbReg) {
      break;
    }
    cycle++;

    // Retire instruction currently in WB at end of previous cycle
    const nextWb = memReg;
    const nextMem = exReg;
    let nextEx: PipeInstruction | null = null;
    let nextId: PipeInstruction | null = null;
    let nextIf: PipeInstruction | null = null;
    let stall = false;
    let flush = false;
    const events: string[] = [];

    if (wbReg && wbReg.op !== "NOP") {
      completed++;
    }

    // Check data hazards for instruction in ID stage against EX and MEM stages
    if (idReg && idReg.op !== "NOP") {
      const exDst = exReg ? writesReg(exReg) : null;
      const memDst = memReg ? writesReg(memReg) : null;
      const rawWithEx = exDst !== null && usesReg(idReg, exDst);
      const rawWithMem = memDst !== null && usesReg(idReg, memDst);

      if (forwarding) {
        // Only load-use hazard requires a 1-cycle stall with full forwarding
        if (exReg && exReg.op === "LOAD" && rawWithEx) {
          stall = true;
          dataHazards++;
          events.push(`load-use stall on ${exDst}`);
        }
      } else {
        if (rawWithEx || rawWithMem) {
          stall = true;
          dataHazards++;
          events.push(`RAW stall on ${rawWithEx ? exDst : memDst}`);
        }
      }
    }

    // Resolve branch in EX stage
    if (exReg && exReg.op === "BRANCH") {
      branchesSeen++;
      const actual = exReg.branchTaken ?? false;
      const pred = predictor.predict(exReg.id);
      predictor.update(exReg.id, actual);
      if (actual !== pred) {
        branchMispredictions++;
        flush = true;
        flushCycles++;
        events.push("branch mispredict flush");
      }
    }

    if (flush) {
      nextEx = null;
      nextId = null;
      nextIf = pc < program.length ? program[pc++]! : null;
    } else if (stall) {
      stallCycles++;
      nextEx = null; // bubble
      nextId = idReg;
      nextIf = ifReg;
    } else {
      nextEx = idReg;
      nextId = ifReg;
      nextIf = pc < program.length ? program[pc++]! : null;
    }

    timeline.push({
      cycle,
      ifInstr: nextIf?.id ?? null,
      idInstr: nextId?.id ?? null,
      exInstr: nextEx?.id ?? null,
      memInstr: nextMem?.id ?? null,
      wbInstr: nextWb?.id ?? null,
      stall,
      flush,
      event: events.join("; "),
    });

    ifReg = nextIf;
    idReg = nextId;
    exReg = nextEx;
    memReg = nextMem;
    wbReg = nextWb;
  }

  // Include last instruction sitting in WB if loop exited before counting
  const realTotal = program.filter((p) => p.op !== "NOP").length;
  const effectiveCompleted = Math.max(completed, Math.min(realTotal, completed));
  const denom = Math.max(1, effectiveCompleted);
  const cpi = cycle / denom;
  const unpipelinedCycles = denom * 5;
  const speedupVsUnpipelined = cycle > 0 ? unpipelinedCycles / cycle : 0;
  const branchAccuracy =
    branchesSeen > 0 ? (branchesSeen - branchMispredictions) / branchesSeen : 1;

  return {
    totalCycles: cycle,
    completedInstructions: effectiveCompleted,
    stallCycles,
    flushCycles,
    dataHazards,
    branchMispredictions,
    cpi,
    speedupVsUnpipelined,
    timeline,
    branchAccuracy,
  };
}

/**
 * Computes classic Amdahl's law speedup for fraction `parallelFraction` with speedup `s`.
 */
export function amdahlsSpeedup(parallelFraction: number, enhancementSpeedup: number): number {
  if (parallelFraction < 0 || parallelFraction > 1 || enhancementSpeedup <= 0) {
    throw new RangeError("parallelFraction must be in [0,1] and enhancementSpeedup > 0.");
  }
  return 1 / (1 - parallelFraction + parallelFraction / enhancementSpeedup);
}
