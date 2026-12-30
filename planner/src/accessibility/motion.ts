/**
 * Reduced-motion animation controller providing duration clamping and
 * instant CSS transition fallbacks when reduced motion is requested.
 */

export interface MotionPolicy {
  readonly reducedMotion: boolean;
  readonly maxDurationMs: number;
  readonly allowParallax: boolean;
  readonly allowAutoplay: boolean;
}

export function buildMotionPolicy(prefersReducedMotion: boolean): MotionPolicy {
  if (prefersReducedMotion) {
    return {
      reducedMotion: true,
      maxDurationMs: 0,
      allowParallax: false,
      allowAutoplay: false,
    };
  }
  return {
    reducedMotion: false,
    maxDurationMs: 320,
    allowParallax: true,
    allowAutoplay: true,
  };
}

export function resolveTransitionDurationMs(
  requestedMs: number,
  policy: MotionPolicy,
): number {
  if (policy.reducedMotion) return 0;
  return Math.max(0, Math.min(policy.maxDurationMs, requestedMs));
}

export function buildTransitionCss(
  property: string,
  requestedMs: number,
  policy: MotionPolicy,
  easing = "ease-out",
): string {
  const dur = resolveTransitionDurationMs(requestedMs, policy);
  if (dur === 0) return "none";
  return `${property} ${dur}ms ${easing}`;
}
