/**
 * ELF-like static linker simulator: section merging, global/weak symbol
 * resolution, R_X86_64_PC32 / R_X86_64_64 relocation patching, and link maps.
 */

export type SymbolBinding = "LOCAL" | "GLOBAL" | "WEAK";

export interface ElfSymbol {
  readonly name: string;
  readonly section: ".text" | ".data" | ".bss" | "UND";
  readonly offset: number;
  readonly size: number;
  readonly binding: SymbolBinding;
}

export interface ElfRelocation {
  readonly section: ".text" | ".data";
  readonly offset: number;
  readonly symbolName: string;
  readonly kind: "ABS32" | "PC32";
  readonly addend: number;
}

export interface ObjectFile {
  readonly name: string;
  readonly text: readonly number[];
  readonly data: readonly number[];
  readonly bssSize: number;
  readonly symbols: readonly ElfSymbol[];
  readonly relocations: readonly ElfRelocation[];
}

export interface LinkedSectionLayout {
  readonly textBase: number;
  readonly textSize: number;
  readonly dataBase: number;
  readonly dataSize: number;
  readonly bssBase: number;
  readonly bssSize: number;
}

export interface LinkResult {
  readonly ok: boolean;
  readonly errors: readonly string[];
  readonly layout: LinkedSectionLayout;
  readonly symbolTable: Readonly<Record<string, number>>;
  readonly imageText: readonly number[];
  readonly imageData: readonly number[];
  readonly entryAddress?: number;
  readonly relocationsApplied: number;
}

function alignUp(value: number, alignment: number): number {
  const rem = value % alignment;
  return rem === 0 ? value : value + (alignment - rem);
}

/**
 * Link multiple relocatable object files into a flat virtual address image.
 */
export function linkObjectFiles(
  objects: readonly ObjectFile[],
  options: { baseAddress?: number; entrySymbol?: string; pageAlign?: number } = {}
): LinkResult {
  const baseAddress = options.baseAddress ?? 0x400000;
  const entrySymbol = options.entrySymbol ?? "_start";
  const pageAlign = options.pageAlign ?? 0x1000;
  const errors: string[] = [];

  // Pass 1: assign per-object section offsets within merged output sections.
  let textCursor = 0;
  let dataCursor = 0;
  let bssCursor = 0;
  const objOffsets = new Map<string, { text: number; data: number; bss: number }>();

  const mergedText: number[] = [];
  const mergedData: number[] = [];

  for (const obj of objects) {
    objOffsets.set(obj.name, { text: textCursor, data: dataCursor, bss: bssCursor });
    mergedText.push(...obj.text);
    mergedData.push(...obj.data);
    textCursor += obj.text.length;
    dataCursor += obj.data.length;
    bssCursor += obj.bssSize;
  }

  const textBase = baseAddress;
  const dataBase = alignUp(textBase + textCursor, pageAlign);
  const bssBase = alignUp(dataBase + dataCursor, pageAlign);

  const layout: LinkedSectionLayout = {
    textBase,
    textSize: textCursor,
    dataBase,
    dataSize: dataCursor,
    bssBase,
    bssSize: bssCursor,
  };

  // Pass 2: resolve global and weak symbols across all object files.
  const globalSymbols = new Map<string, { address: number; binding: SymbolBinding; obj: string }>();
  const undefinedRefs = new Set<string>();

  const sectionAddr = (objName: string, section: ".text" | ".data" | ".bss", offset: number): number => {
    const off = objOffsets.get(objName)!;
    if (section === ".text") return textBase + off.text + offset;
    if (section === ".data") return dataBase + off.data + offset;
    return bssBase + off.bss + offset;
  };

  for (const obj of objects) {
    for (const sym of obj.symbols) {
      if (sym.binding === "LOCAL") continue;
      if (sym.section === "UND") {
        undefinedRefs.add(sym.name);
        continue;
      }
      const addr = sectionAddr(obj.name, sym.section, sym.offset);
      const prev = globalSymbols.get(sym.name);
      if (!prev) {
        globalSymbols.set(sym.name, { address: addr, binding: sym.binding, obj: obj.name });
      } else if (prev.binding === "GLOBAL" && sym.binding === "GLOBAL") {
        errors.push(`Multiple definition of global symbol '${sym.name}' (${prev.obj}, ${obj.name})`);
      } else if (prev.binding === "WEAK" && sym.binding === "GLOBAL") {
        globalSymbols.set(sym.name, { address: addr, binding: "GLOBAL", obj: obj.name });
      }
    }
  }

  for (const undef of undefinedRefs) {
    if (!globalSymbols.has(undef)) {
      errors.push(`Undefined reference to symbol '${undef}'`);
    }
  }

  // Pass 3: apply relocations (little-endian 32-bit patching in integer word/byte image).
  let relocationsApplied = 0;
  for (const obj of objects) {
    const off = objOffsets.get(obj.name)!;
    for (const rel of obj.relocations) {
      const target = globalSymbols.get(rel.symbolName);
      if (!target) {
        errors.push(`Unresolved relocation for '${rel.symbolName}' in ${obj.name}`);
        continue;
      }

      const placeAddr =
        rel.section === ".text"
          ? textBase + off.text + rel.offset
          : dataBase + off.data + rel.offset;
      const patchedValue =
        rel.kind === "ABS32"
          ? (target.address + rel.addend) | 0
          : (target.address + rel.addend - placeAddr) | 0;

      const arr = rel.section === ".text" ? mergedText : mergedData;
      const baseIdx = (rel.section === ".text" ? off.text : off.data) + rel.offset;
      if (baseIdx >= 0 && baseIdx < arr.length) {
        arr[baseIdx] = patchedValue;
        relocationsApplied++;
      } else {
        errors.push(`Relocation offset out of range in ${obj.name} (${rel.section}+${rel.offset})`);
      }
    }
  }

  const symbolTable: Record<string, number> = {};
  for (const [name, info] of globalSymbols.entries()) {
    symbolTable[name] = info.address;
  }

  return {
    ok: errors.length === 0,
    errors,
    layout,
    symbolTable,
    imageText: mergedText,
    imageData: mergedData,
    entryAddress: symbolTable[entrySymbol],
    relocationsApplied,
  };
}
