export const GAS_CONSTANT_L_ATM = 0.082057366;
export const GAS_CONSTANT_J_MOL_K = 8.314462618;

export interface IdealGasInput {
  readonly pressureAtm?: number;
  readonly volumeLiters?: number;
  readonly moles?: number;
  readonly temperatureK?: number;
}

export interface IdealGasResult {
  readonly pressureAtm: number;
  readonly volumeLiters: number;
  readonly moles: number;
  readonly temperatureK: number;
  readonly solvedVariable: "pressureAtm" | "volumeLiters" | "moles" | "temperatureK";
}

export function solveIdealGas(input: IdealGasInput): IdealGasResult {
  const missing: IdealGasResult["solvedVariable"][] = [];
  if (input.pressureAtm === undefined) missing.push("pressureAtm");
  if (input.volumeLiters === undefined) missing.push("volumeLiters");
  if (input.moles === undefined) missing.push("moles");
  if (input.temperatureK === undefined) missing.push("temperatureK");

  if (missing.length !== 1) {
    throw new Error(`Provide exactly 3 of 4 ideal gas variables (missing ${missing.length})`);
  }

  const solvedVariable = missing[0]!;
  let P = input.pressureAtm ?? 0;
  let V = input.volumeLiters ?? 0;
  let n = input.moles ?? 0;
  let T = input.temperatureK ?? 0;

  if (solvedVariable === "pressureAtm") {
    if (V <= 0) throw new Error("Volume must be positive");
    P = (n * GAS_CONSTANT_L_ATM * T) / V;
  } else if (solvedVariable === "volumeLiters") {
    if (P <= 0) throw new Error("Pressure must be positive");
    V = (n * GAS_CONSTANT_L_ATM * T) / P;
  } else if (solvedVariable === "moles") {
    if (T <= 0) throw new Error("Temperature in Kelvin must be positive");
    n = (P * V) / (GAS_CONSTANT_L_ATM * T);
  } else {
    if (n <= 0) throw new Error("Moles must be positive");
    T = (P * V) / (n * GAS_CONSTANT_L_ATM);
  }

  return {
    pressureAtm: Math.round(P * 10000) / 10000,
    volumeLiters: Math.round(V * 10000) / 10000,
    moles: Math.round(n * 10000) / 10000,
    temperatureK: Math.round(T * 10000) / 10000,
    solvedVariable,
  };
}

export function vanDerWaalsPressure(
  moles: number,
  volumeLiters: number,
  temperatureK: number,
  a: number,
  b: number,
): number {
  const effectiveVolume = volumeLiters - moles * b;
  if (effectiveVolume <= 0) {
    throw new Error("Volume must exceed excluded molecular volume n*b");
  }
  const pressure =
    (moles * GAS_CONSTANT_L_ATM * temperatureK) / effectiveVolume -
    (a * moles * moles) / (volumeLiters * volumeLiters);
  return Math.round(pressure * 10000) / 10000;
}

export function computeCalorimetryHeat(
  massGrams: number,
  specificHeatJPerGC: number,
  deltaTempC: number,
): number {
  return Math.round(massGrams * specificHeatJPerGC * deltaTempC * 1000) / 1000;
}

export function computeThermalEquilibriumTemp(
  bodies: ReadonlyArray<{
    readonly massGrams: number;
    readonly specificHeatJPerGC: number;
    readonly initialTempC: number;
  }>,
): number {
  let numerator = 0;
  let denominator = 0;
  for (const body of bodies) {
    const cap = body.massGrams * body.specificHeatJPerGC;
    numerator += cap * body.initialTempC;
    denominator += cap;
  }
  if (denominator <= 0) {
    throw new Error("Total heat capacity must be positive");
  }
  return Math.round((numerator / denominator) * 1000) / 1000;
}

export function computeCarnotEfficiency(coldTempK: number, hotTempK: number): number {
  if (coldTempK < 0 || hotTempK <= 0 || coldTempK > hotTempK) {
    throw new Error("Require 0 <= coldTempK <= hotTempK and hotTempK > 0");
  }
  return Math.round((1 - coldTempK / hotTempK) * 100000) / 100000;
}

export function computeIsothermalWorkJ(
  moles: number,
  temperatureK: number,
  initialVolumeL: number,
  finalVolumeL: number,
): number {
  if (initialVolumeL <= 0 || finalVolumeL <= 0) {
    throw new Error("Volumes must be positive");
  }
  const work = moles * GAS_CONSTANT_J_MOL_K * temperatureK * Math.log(finalVolumeL / initialVolumeL);
  return Math.round(work * 100) / 100;
}

export function computeIdealGasEntropyChange(
  moles: number,
  cvJPerMolK: number,
  t1K: number,
  t2K: number,
  v1L: number,
  v2L: number,
): number {
  if (t1K <= 0 || t2K <= 0 || v1L <= 0 || v2L <= 0) {
    throw new Error("Temperatures and volumes must be positive");
  }
  const deltaS =
    moles * (cvJPerMolK * Math.log(t2K / t1K) + GAS_CONSTANT_J_MOL_K * Math.log(v2L / v1L));
  return Math.round(deltaS * 1000) / 1000;
}

export function computeArrheniusRate(
  preExponential: number,
  activationEnergyJPerMol: number,
  temperatureK: number,
): number {
  if (temperatureK <= 0) {
    throw new Error("Temperature in Kelvin must be positive");
  }
  return preExponential * Math.exp(-activationEnergyJPerMol / (GAS_CONSTANT_J_MOL_K * temperatureK));
}
