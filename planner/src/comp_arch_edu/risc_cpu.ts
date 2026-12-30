/**
 * RV32I-subset assembler, disassembler, and cycle-stepped interpreter:
 * Supported instructions:
 * - R-type: ADD, SUB, AND, OR, XOR, SLT, SLL, SRL
 * - I-type: ADDI, ANDI, ORI, XORI, SLTI, LW
 * - S-type: SW
 * - B-type: BEQ, BNE, BLT, BGE
 * - U/J-type: LUI, JAL, JALR
 * - Pseudo: NOP, LI, MV
 */

export type RiscOpcode =
  | "ADD" | "SUB" | "AND" | "OR" | "XOR" | "SLT" | "SLL" | "SRL"
  | "ADDI" | "ANDI" | "ORI" | "XORI" | "SLTI"
  | "LW" | "SW"
  | "BEQ" | "BNE" | "BLT" | "BGE"
  | "LUI" | "JAL" | "JALR"
  | "NOP" | "HALT";

export interface RiscInstruction {
  readonly op: RiscOpcode;
  readonly rd?: number;
  readonly rs1?: number;
  readonly rs2?: number;
  readonly imm?: number;
  readonly sourceLine: number;
}

export interface RiscCpuState {
  readonly registers: readonly number[];
  readonly pc: number;
  readonly cycles: number;
  readonly halted: boolean;
  readonly memoryBytes: number;
}

const REG_ALIASES: Record<string, number> = {
  zero: 0, ra: 1, sp: 2, gp: 3, tp: 4,
  t0: 5, t1: 6, t2: 7,
  s0: 8, fp: 8, s1: 9,
  a0: 10, a1: 11, a2: 12, a3: 13, a4: 14, a5: 15, a6: 16, a7: 17,
  s2: 18, s3: 19, s4: 20, s5: 21, s6: 22, s7: 23, s8: 24, s9: 25, s10: 26, s11: 27,
  t3: 28, t4: 29, t5: 30, t6: 31,
};

function parseReg(token: string): number {
  const clean = token.trim().toLowerCase();
  if (clean.startsWith("x")) {
    const n = Number(clean.slice(1));
    if (Number.isInteger(n) && n >= 0 && n <= 31) return n;
  }
  const alias = REG_ALIASES[clean];
  if (alias !== undefined) return alias;
  throw new Error(`Invalid register: "${token}"`);
}

function parseImm(token: string): number {
  const clean = token.trim();
  const n = clean.startsWith("0x") || clean.startsWith("-0x")
    ? parseInt(clean, 16)
    : Number(clean);
  if (!Number.isFinite(n)) throw new Error(`Invalid immediate: "${token}"`);
  return Math.trunc(n);
}

function parseMemOperand(token: string): { imm: number; rs1: number } {
  const match = token.trim().match(/^(-?(?:0x[0-9a-fA-F]+|\d+))\(([^)]+)\)$/);
  if (!match) throw new Error(`Invalid memory operand: "${token}"`);
  return { imm: parseImm(match[1]!), rs1: parseReg(match[2]!) };
}

/**
 * Two-pass assembler turning RV32I-subset assembly text into structured instructions.
 */
export function assembleRiscV(source: string): RiscInstruction[] {
  const rawLines = source.split(/\r?\n/);
  const labels = new Map<string, number>();
  const cleaned: Array<{ text: string; lineNo: number }> = [];

  for (let i = 0; i < rawLines.length; i++) {
    let line = rawLines[i]!.split("#")[0]!.split("//")[0]!.trim();
    if (!line) continue;
    const labelMatch = line.match(/^([A-Za-z_][A-Za-z0-9_]*):\s*(.*)$/);
    if (labelMatch) {
      labels.set(labelMatch[1]!, cleaned.length * 4);
      line = labelMatch[2]!.trim();
      if (!line) continue;
    }
    cleaned.push({ text: line, lineNo: i + 1 });
  }

  const instructions: RiscInstruction[] = [];
  for (let idx = 0; idx < cleaned.length; idx++) {
    const { text, lineNo } = cleaned[idx]!;
    const pc = idx * 4;
    const parts = text.replace(/,/g, " ").trim().split(/\s+/);
    const opRaw = parts[0]!.toUpperCase();
    const args = parts.slice(1);

    const resolveTarget = (tok: string): number => {
      if (labels.has(tok)) return labels.get(tok)! - pc;
      return parseImm(tok);
    };

    switch (opRaw) {
      case "NOP":
        instructions.push({ op: "NOP", sourceLine: lineNo });
        break;
      case "HALT":
      case "EBREAK":
        instructions.push({ op: "HALT", sourceLine: lineNo });
        break;
      case "MV":
        instructions.push({ op: "ADDI", rd: parseReg(args[0]!), rs1: parseReg(args[1]!), imm: 0, sourceLine: lineNo });
        break;
      case "LI":
        instructions.push({ op: "ADDI", rd: parseReg(args[0]!), rs1: 0, imm: parseImm(args[1]!), sourceLine: lineNo });
        break;
      case "ADD": case "SUB": case "AND": case "OR": case "XOR": case "SLT": case "SLL": case "SRL":
        instructions.push({
          op: opRaw,
          rd: parseReg(args[0]!),
          rs1: parseReg(args[1]!),
          rs2: parseReg(args[2]!),
          sourceLine: lineNo,
        });
        break;
      case "ADDI": case "ANDI": case "ORI": case "XORI": case "SLTI":
        instructions.push({
          op: opRaw,
          rd: parseReg(args[0]!),
          rs1: parseReg(args[1]!),
          imm: parseImm(args[2]!),
          sourceLine: lineNo,
        });
        break;
      case "LW": {
        const mem = parseMemOperand(args[1]!);
        instructions.push({ op: "LW", rd: parseReg(args[0]!), rs1: mem.rs1, imm: mem.imm, sourceLine: lineNo });
        break;
      }
      case "SW": {
        const mem = parseMemOperand(args[1]!);
        instructions.push({ op: "SW", rs2: parseReg(args[0]!), rs1: mem.rs1, imm: mem.imm, sourceLine: lineNo });
        break;
      }
      case "BEQ": case "BNE": case "BLT": case "BGE":
        instructions.push({
          op: opRaw,
          rs1: parseReg(args[0]!),
          rs2: parseReg(args[1]!),
          imm: resolveTarget(args[2]!),
          sourceLine: lineNo,
        });
        break;
      case "LUI":
        instructions.push({ op: "LUI", rd: parseReg(args[0]!), imm: parseImm(args[1]!), sourceLine: lineNo });
        break;
      case "JAL":
        if (args.length === 1) {
          instructions.push({ op: "JAL", rd: 1, imm: resolveTarget(args[0]!), sourceLine: lineNo });
        } else {
          instructions.push({ op: "JAL", rd: parseReg(args[0]!), imm: resolveTarget(args[1]!), sourceLine: lineNo });
        }
        break;
      case "JALR":
        instructions.push({
          op: "JALR",
          rd: parseReg(args[0]!),
          rs1: parseReg(args[1]!),
          imm: args[2] !== undefined ? parseImm(args[2]) : 0,
          sourceLine: lineNo,
        });
        break;
      default:
        throw new Error(`Unsupported opcode "${opRaw}" on line ${lineNo}`);
    }
  }

  return instructions;
}

/**
 * Disassembles a single instruction back to canonical assembly text.
 */
export function disassembleRiscV(instr: RiscInstruction): string {
  switch (instr.op) {
    case "NOP": return "NOP";
    case "HALT": return "HALT";
    case "ADD": case "SUB": case "AND": case "OR": case "XOR": case "SLT": case "SLL": case "SRL":
      return `${instr.op} x${instr.rd}, x${instr.rs1}, x${instr.rs2}`;
    case "ADDI": case "ANDI": case "ORI": case "XORI": case "SLTI":
      return `${instr.op} x${instr.rd}, x${instr.rs1}, ${instr.imm}`;
    case "LW":
      return `LW x${instr.rd}, ${instr.imm}(x${instr.rs1})`;
    case "SW":
      return `SW x${instr.rs2}, ${instr.imm}(x${instr.rs1})`;
    case "BEQ": case "BNE": case "BLT": case "BGE":
      return `${instr.op} x${instr.rs1}, x${instr.rs2}, ${instr.imm}`;
    case "LUI":
      return `LUI x${instr.rd}, ${instr.imm}`;
    case "JAL":
      return `JAL x${instr.rd}, ${instr.imm}`;
    case "JALR":
      return `JALR x${instr.rd}, x${instr.rs1}, ${instr.imm}`;
  }
}

/**
 * Cycle-stepped RV32I-subset interpreter with 32-bit signed/unsigned semantics
 * and byte-addressed little-endian memory.
 */
export class RiscVCpu {
  private readonly regs = new Int32Array(32);
  private readonly mem: DataView;
  private pc = 0;
  private cycles = 0;
  private halted = false;

  constructor(
    private readonly program: readonly RiscInstruction[],
    memorySizeBytes = 4096,
  ) {
    const buffer = new ArrayBuffer(memorySizeBytes);
    this.mem = new DataView(buffer);
    this.regs[2] = memorySizeBytes - 4; // sp
  }

  getRegister(index: number): number {
    return this.regs[index] ?? 0;
  }

  setRegister(index: number, value: number): void {
    if (index > 0 && index < 32) this.regs[index] = value | 0;
  }

  loadWord(byteAddr: number): number {
    return this.mem.getInt32(byteAddr, true);
  }

  storeWord(byteAddr: number, value: number): void {
    this.mem.setInt32(byteAddr, value | 0, true);
  }

  step(): boolean {
    if (this.halted) return false;
    const idx = this.pc >>> 2;
    if (idx < 0 || idx >= this.program.length) {
      this.halted = true;
      return false;
    }
    const ins = this.program[idx]!;
    this.cycles++;
    let nextPc = this.pc + 4;

    const r1 = ins.rs1 !== undefined ? this.regs[ins.rs1]! : 0;
    const r2 = ins.rs2 !== undefined ? this.regs[ins.rs2]! : 0;
    const imm = ins.imm ?? 0;

    switch (ins.op) {
      case "NOP": break;
      case "HALT":
        this.halted = true;
        return false;
      case "ADD": this.setRegister(ins.rd!, (r1 + r2) | 0); break;
      case "SUB": this.setRegister(ins.rd!, (r1 - r2) | 0); break;
      case "AND": this.setRegister(ins.rd!, r1 & r2); break;
      case "OR": this.setRegister(ins.rd!, r1 | r2); break;
      case "XOR": this.setRegister(ins.rd!, r1 ^ r2); break;
      case "SLT": this.setRegister(ins.rd!, r1 < r2 ? 1 : 0); break;
      case "SLL": this.setRegister(ins.rd!, r1 << (r2 & 31)); break;
      case "SRL": this.setRegister(ins.rd!, r1 >>> (r2 & 31)); break;
      case "ADDI": this.setRegister(ins.rd!, (r1 + imm) | 0); break;
      case "ANDI": this.setRegister(ins.rd!, r1 & imm); break;
      case "ORI": this.setRegister(ins.rd!, r1 | imm); break;
      case "XORI": this.setRegister(ins.rd!, r1 ^ imm); break;
      case "SLTI": this.setRegister(ins.rd!, r1 < imm ? 1 : 0); break;
      case "LW": this.setRegister(ins.rd!, this.loadWord(r1 + imm)); break;
      case "SW": this.storeWord(r1 + imm, r2); break;
      case "BEQ": if (r1 === r2) nextPc = this.pc + imm; break;
      case "BNE": if (r1 !== r2) nextPc = this.pc + imm; break;
      case "BLT": if (r1 < r2) nextPc = this.pc + imm; break;
      case "BGE": if (r1 >= r2) nextPc = this.pc + imm; break;
      case "LUI": this.setRegister(ins.rd!, (imm << 12) | 0); break;
      case "JAL":
        this.setRegister(ins.rd!, this.pc + 4);
        nextPc = this.pc + imm;
        break;
      case "JALR":
        this.setRegister(ins.rd!, this.pc + 4);
        nextPc = (r1 + imm) & ~1;
        break;
    }

    this.regs[0] = 0;
    this.pc = nextPc;
    return true;
  }

  run(maxSteps = 10_000): RiscCpuState {
    let steps = 0;
    while (!this.halted && steps < maxSteps) {
      this.step();
      steps++;
    }
    return this.getState();
  }

  getState(): RiscCpuState {
    return {
      registers: Array.from(this.regs),
      pc: this.pc,
      cycles: this.cycles,
      halted: this.halted,
      memoryBytes: this.mem.byteLength,
    };
  }
}
