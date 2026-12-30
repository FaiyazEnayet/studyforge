export interface BulletAnalysis {
  bullet: string;
  wordCount: number;
  startsWithStrongVerb: boolean;
  hasMetric: boolean;
  hasOutcomeConnector: boolean;
  passivePenalty: boolean;
  score: number;
  suggestions: string[];
}

export interface ResumeAuditSummary {
  bulletCount: number;
  avgScore: number;
  quantifiedRatio: number;
  strongVerbRatio: number;
  results: BulletAnalysis[];
}

const STRONG_VERBS = new Set([
  "accelerated", "architected", "automated", "built", "consolidated", "cut",
  "decreased", "delivered", "deployed", "designed", "developed", "drove",
  "eliminated", "engineered", "expanded", "generated", "implemented", "improved",
  "increased", "launched", "led", "migrated", "modeled", "optimized", "orchestrated",
  "owned", "piloted", "published", "reduced", "refactored", "resolved", "scaled",
  "shipped", "simplified", "spearheaded", "standardized", "streamlined", "trained",
  "validated", "verified",
]);

const WEAK_OPENERS = new Set([
  "helped", "assisted", "worked", "responsible", "tasked", "participated", "tried",
  "did", "made", "got", "used", "learned",
]);

const METRIC_REGEX = /(?:\$?\d+(?:[.,]\d+)?%|\$?\d+(?:[.,]\d+)?\s*(?:k|m|b|x|ms|s|min|hr|hrs|hours?|days?|weeks?|users?|requests?|queries|rows|models?|papers?|tests?|bugs?|tickets?)\b|\b\d{1,3}(?:,\d{3})+\b)/i;

const OUTCOME_REGEX = /\b(?:resulting in|reducing|increasing|saving|improving|cutting|boosting|enabling|achieving|yielding|lowering|lifting|speeding up|so that|which led to)\b/i;

const PASSIVE_OPENER_REGEX = /\b(?:was|were|is|are|been)\s+\w+(?:ed|en)\b/i;

export function analyzeResumeBullet(rawBullet: string): BulletAnalysis {
  const bullet = rawBullet.replace(/^[-*\u2022]\s*/, "").trim();
  const words = bullet.split(/\s+/).filter((w) => w.length > 0);
  const firstWord = (words[0] ?? "").toLowerCase().replace(/[^a-z]/g, "");
  const startsWithStrongVerb = STRONG_VERBS.has(firstWord);
  const hasMetric = METRIC_REGEX.test(bullet);
  const hasOutcomeConnector = OUTCOME_REGEX.test(bullet);
  const passivePenalty = PASSIVE_OPENER_REGEX.test(bullet);

  const suggestions: string[] = [];
  let score = 0;

  if (startsWithStrongVerb) {
    score += 30;
  } else if (WEAK_OPENERS.has(firstWord)) {
    score += 5;
    suggestions.push(`Replace weak opener "${firstWord}" with a concrete action verb.`);
  } else {
    score += 15;
    suggestions.push("Open with a past-tense strong action verb describing ownership.");
  }

  if (hasMetric) {
    score += 35;
  } else {
    suggestions.push("Add a concrete number, percentage, latency, or scale metric.");
  }

  if (hasOutcomeConnector) {
    score += 20;
  } else {
    suggestions.push("Connect the action to a measurable outcome or impact.");
  }

  if (words.length >= 10 && words.length <= 28) {
    score += 15;
  } else if (words.length < 10) {
    score += 5;
    suggestions.push("Expand with the method or technical constraint solved.");
  } else {
    score += 7;
    suggestions.push("Tighten to 28 words or fewer for quick scanning.");
  }

  if (passivePenalty) {
    score = Math.max(0, score - 12);
    suggestions.push("Rewrite passive wording into direct active voice.");
  }

  return {
    bullet,
    wordCount: words.length,
    startsWithStrongVerb,
    hasMetric,
    hasOutcomeConnector,
    passivePenalty,
    score: Math.min(100, score),
    suggestions,
  };
}

export function auditResumeBullets(bullets: ReadonlyArray<string>): ResumeAuditSummary {
  const results = bullets.map(analyzeResumeBullet);
  const bulletCount = results.length;
  if (bulletCount === 0) {
    return {
      bulletCount: 0,
      avgScore: 0,
      quantifiedRatio: 0,
      strongVerbRatio: 0,
      results,
    };
  }

  const avgScore = Math.round(results.reduce((acc, r) => acc + r.score, 0) / bulletCount);
  const quantifiedRatio =
    Math.round((results.filter((r) => r.hasMetric).length / bulletCount) * 1000) / 1000;
  const strongVerbRatio =
    Math.round(
      (results.filter((r) => r.startsWithStrongVerb).length / bulletCount) * 1000,
    ) / 1000;

  return {
    bulletCount,
    avgScore,
    quantifiedRatio,
    strongVerbRatio,
    results,
  };
}
