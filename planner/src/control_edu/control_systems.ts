export interface PidConfig {
  readonly kp: number;
  readonly ki: number;
  readonly kd: number;
  readonly dt: number;
  readonly outputMin?: number;
  readonly outputMax?: number;
  readonly integralClamp?: number;
}

export interface PidTracePoint {
  readonly t: number;
  readonly setpoint: number;
  readonly measurement: number;
  readonly controlOutput: number;
}

export function simulatePidFirstOrder(params: {
  pid: PidConfig;
  setpoint: number;
  initialValue: number;
  plantTau: number;
  plantGain?: number;
  steps: number;
}): PidTracePoint[] {
  const { pid, setpoint, initialValue, plantTau, plantGain = 1, steps } = params;
  let y = initialValue;
  let integral = 0;
  let prevError = setpoint - y;
  const trace: PidTracePoint[] = [];

  for (let step = 0; step <= steps; step += 1) {
    const error = setpoint - y;
    integral += error * pid.dt;
    if (pid.integralClamp !== undefined) {
      integral = Math.max(-pid.integralClamp, Math.min(pid.integralClamp, integral));
    }
    const derivative = (error - prevError) / Math.max(1e-9, pid.dt);
    let u = pid.kp * error + pid.ki * integral + pid.kd * derivative;
    if (pid.outputMin !== undefined) u = Math.max(pid.outputMin, u);
    if (pid.outputMax !== undefined) u = Math.min(pid.outputMax, u);

    trace.push({
      t: Math.round(step * pid.dt * 1000) / 1000,
      setpoint,
      measurement: Math.round(y * 10000) / 10000,
      controlOutput: Math.round(u * 10000) / 10000,
    });

    const dydt = (-y + plantGain * u) / Math.max(1e-6, plantTau);
    y += dydt * pid.dt;
    prevError = error;
  }
  return trace;
}

export interface StepResponseMetrics {
  readonly riseTime: number | null;
  readonly overshootPercent: number;
  readonly peakValue: number;
  readonly settlingTime: number | null;
}

export function analyzeStepResponse(
  trace: ReadonlyArray<{ readonly t: number; readonly measurement: number }>,
  target: number,
  toleranceFraction = 0.02,
): StepResponseMetrics {
  if (trace.length === 0 || target === 0) {
    return { riseTime: null, overshootPercent: 0, peakValue: 0, settlingTime: null };
  }
  let t10: number | null = null;
  let t90: number | null = null;
  let peakValue = -Infinity;
  let settlingTime: number | null = null;

  for (const pt of trace) {
    if (pt.measurement > peakValue) peakValue = pt.measurement;
    if (t10 === null && pt.measurement >= 0.1 * target) t10 = pt.t;
    if (t90 === null && pt.measurement >= 0.9 * target) t90 = pt.t;
  }

  for (let i = trace.length - 1; i >= 0; i -= 1) {
    const pt = trace[i]!;
    if (Math.abs(pt.measurement - target) > Math.abs(target) * toleranceFraction) {
      settlingTime = trace[i + 1]?.t ?? null;
      break;
    }
    if (i === 0) settlingTime = pt.t;
  }

  const overshootPercent =
    peakValue > target ? Math.round(((peakValue - target) / Math.abs(target)) * 10000) / 100 : 0;
  return {
    riseTime: t10 !== null && t90 !== null ? Math.round((t90 - t10) * 1000) / 1000 : null,
    overshootPercent,
    peakValue: Math.round(peakValue * 10000) / 10000,
    settlingTime,
  };
}

export function checkRouthStabilityQuadratic(a2: number, a1: number, a0: number): boolean {
  return a2 > 0 && a1 > 0 && a0 > 0;
}

export function checkRouthStabilityCubic(a3: number, a2: number, a1: number, a0: number): boolean {
  return a3 > 0 && a2 > 0 && a1 > 0 && a0 > 0 && a2 * a1 > a3 * a0;
}
